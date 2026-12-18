import { Handler } from '@netlify/functions'
import { supabaseAdmin } from './utils/supabase-client'
import { requireAuth } from './utils/auth-middleware'
import { PartnerMemberRoleSchema } from './utils/validation'
import { getMembership } from './utils/partner-invite'
import { errorResponse, json, preflight } from './utils/http'

/**
 * Changes someone's role on their team, without removing and re-inviting
 * them.
 *
 * - Haven admins can make anyone an admin or a member.
 * - Company admins can make a member of their own company an admin (a
 *   business partner or co-owner, say). They can't change an admin back to a
 *   member, matching the rule that only Haven staff remove company admins,
 *   and they can't change their own role.
 *
 * The member's Salesforce Contact (Partner_Portal_Role__c) follows on the
 * next partner sync.
 */
const handler: Handler = requireAuth(async (event) => {
  if (event.httpMethod === 'OPTIONS') return preflight('POST')
  if (event.httpMethod !== 'POST') return json(405, { message: 'Method not allowed' })

  try {
    const { user_id: targetId, role } = PartnerMemberRoleSchema.parse(JSON.parse(event.body || '{}'))

    const { data: target } = await supabaseAdmin
      .from('partner_members')
      .select('user_id, company_id, role, user_profiles(email, full_name)')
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
        return json(400, { message: 'You cannot change your own role' })
      }
      if (role !== 'admin') {
        return json(403, { message: "Only Haven staff can change an admin's role" })
      }
    } else if (!target) {
      return json(404, { message: 'Team member not found' })
    }

    const profile = target.user_profiles as unknown as { email: string; full_name: string | null } | null
    const who = profile?.full_name?.trim() || profile?.email || 'This person'
    const label = role === 'admin' ? 'an admin' : 'a member'

    if (target.role === role) {
      return json(200, { message: `${who} is already ${label}` })
    }

    const { error } = await supabaseAdmin.from('partner_members').update({ role }).eq('user_id', targetId)
    if (error) {
      console.error('Failed to change partner member role:', error)
      return json(500, { message: 'Failed to change the role' })
    }

    return json(200, { message: `${who} is now ${label}` })
  } catch (error) {
    return errorResponse(error, 'Error changing partner member role')
  }
})

export { handler }
