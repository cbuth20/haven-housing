import { Handler } from '@netlify/functions'
import { supabaseAdmin } from './utils/supabase-client'
import { requireAuth } from './utils/auth-middleware'
import { PartnerMemberRemoveSchema } from './utils/validation'
import { getMembership } from './utils/partner-invite'
import { errorResponse, json, preflight } from './utils/http'

/**
 * Removes a person's portal access. Their login and the referrals they
 * submitted are kept; only the company membership is deleted.
 *
 * - Haven admins can remove anyone.
 * - Company admins can remove members of their own company, but not other
 *   admins and not themselves.
 */
const handler: Handler = requireAuth(async (event) => {
  if (event.httpMethod === 'OPTIONS') return preflight('POST')
  if (event.httpMethod !== 'POST') return json(405, { message: 'Method not allowed' })

  try {
    const { user_id: targetId } = PartnerMemberRemoveSchema.parse(JSON.parse(event.body || '{}'))

    const { data: target } = await supabaseAdmin
      .from('partner_members')
      .select('user_id, company_id, role')
      .eq('user_id', targetId)
      .maybeSingle()

    if (event.userRole !== 'admin') {
      const membership = await getMembership(event.userId)
      if (!membership || membership.role !== 'admin' || !membership.company_is_active) {
        return json(403, { message: 'Forbidden - Company admin access required' })
      }
      // Same answer for "not found" and "another company's member", so one
      // company cannot probe for another's users.
      if (!target || target.company_id !== membership.company_id) {
        return json(404, { message: 'Team member not found' })
      }
      if (target.user_id === event.userId) {
        return json(400, { message: 'You cannot remove yourself' })
      }
      if (target.role === 'admin') {
        return json(403, { message: 'Only Haven staff can remove company admins' })
      }
    } else if (!target) {
      return json(404, { message: 'Team member not found' })
    }

    const { error } = await supabaseAdmin.from('partner_members').delete().eq('user_id', targetId)
    // An invitation they hadn't used yet goes too.
    if (!error) await supabaseAdmin.from('partner_setup_links').delete().eq('user_id', targetId)

    if (error) {
      console.error('Failed to remove partner member:', error)
      return json(500, { message: 'Failed to remove team member' })
    }

    return json(200, { message: 'Team member removed' })
  } catch (error) {
    return errorResponse(error, 'Error removing partner member')
  }
})

export { handler }
