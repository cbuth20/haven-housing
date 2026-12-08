import { Handler } from '@netlify/functions'
import { supabaseAdmin } from './utils/supabase-client'
import { requireAuth } from './utils/auth-middleware'
import { PartnerInviteSchema } from './utils/validation'
import {
  getMembership,
  inviterName,
  inviteToCompany,
  PartnerInviteResult,
} from './utils/partner-invite'
import { errorResponse, json, preflight } from './utils/http'

/** Invites processed at the same time within one request. */
const CONCURRENCY = 5

/**
 * Invites people to a partner company's portal.
 *
 * - Haven admins can invite to any company, as member or admin.
 * - Company admins can invite members to their own company only. The company
 *   comes from their membership, never from the request.
 */
const handler: Handler = requireAuth(async (event) => {
  if (event.httpMethod === 'OPTIONS') return preflight('POST')
  if (event.httpMethod !== 'POST') return json(405, { message: 'Method not allowed' })

  try {
    const input = PartnerInviteSchema.parse(JSON.parse(event.body || '{}'))

    let companyId: string

    if (event.userRole === 'admin') {
      if (!input.company_id) return json(400, { message: 'company_id is required' })
      companyId = input.company_id
    } else {
      const membership = await getMembership(event.userId)
      if (!membership || membership.role !== 'admin' || !membership.company_is_active) {
        return json(403, { message: 'Forbidden - Company admin access required' })
      }
      if (input.members.some((m) => m.role === 'admin')) {
        return json(403, { message: 'Only Haven staff can add company admins' })
      }
      companyId = membership.company_id
    }

    const { data: company } = await supabaseAdmin
      .from('partner_companies')
      .select('id, name')
      .eq('id', companyId)
      .maybeSingle()

    if (!company) return json(404, { message: 'Company not found' })

    const context = {
      companyName: company.name as string,
      invitedBy: await inviterName(event.userId, event.userRole),
      byHavenStaff: event.userRole === 'admin',
    }

    // The same address twice in one batch would race to create the account.
    const seen = new Set<string>()
    const members = input.members.filter((m) => {
      if (seen.has(m.email)) return false
      seen.add(m.email)
      return true
    })

    const results: PartnerInviteResult[] = []
    for (let i = 0; i < members.length; i += CONCURRENCY) {
      const batch = members.slice(i, i + CONCURRENCY)
      results.push(...(await Promise.all(batch.map((m) => inviteToCompany(companyId, m, context)))))
    }

    return json(200, { results })
  } catch (error) {
    return errorResponse(error, 'Error inviting partner members')
  }
})

export { handler }
