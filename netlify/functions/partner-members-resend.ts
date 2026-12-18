import { Handler } from '@netlify/functions'
import { supabaseAdmin } from './utils/supabase-client'
import { requireAuth } from './utils/auth-middleware'
import { PartnerMemberResendSchema } from './utils/validation'
import {
  getMembership,
  inviterName,
  sendPartnerInvitation,
  EMAIL_OFF,
  type PartnerRole,
} from './utils/partner-invite'
import { errorResponse, json, preflight } from './utils/http'

/**
 * Emails a new setup link to someone who was invited but has not set up their
 * account yet. The new link replaces the old one, which stops working.
 *
 * - Haven admins can resend to anyone on any team.
 * - Company admins can resend to anyone on their own team.
 */
const handler: Handler = requireAuth(async (event) => {
  if (event.httpMethod === 'OPTIONS') return preflight('POST')
  if (event.httpMethod !== 'POST') return json(405, { message: 'Method not allowed' })

  try {
    const { user_id: targetId } = PartnerMemberResendSchema.parse(JSON.parse(event.body || '{}'))

    const { data: target } = await supabaseAdmin
      .from('partner_members')
      .select('company_id, role, user_profiles(email, full_name, is_onboarded), partner_companies(name)')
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
    }

    // PostgREST returns a to-one embed as an object, but the generated type is loose.
    const profile = target?.user_profiles as unknown as {
      email: string
      full_name: string | null
      is_onboarded: boolean
    } | null

    if (!target || !profile) return json(404, { message: 'Team member not found' })
    if (profile.is_onboarded) {
      return json(400, { message: 'This person has already set up their account' })
    }

    const company = target.partner_companies as unknown as { name: string } | null
    const sent = await sendPartnerInvitation(targetId, profile.email, profile.full_name, target.role as PartnerRole, {
      companyName: company?.name ?? 'your company',
      invitedBy: await inviterName(event.userId, event.userRole),
    })
    if (sent === 'no_link') return json(500, { message: 'Could not create the invitation link' })
    if (sent === 'email_off') {
      return json(503, { message: `Nothing was sent: ${EMAIL_OFF}` })
    }
    if (sent === 'email_failed') return json(502, { message: 'The invitation email failed to send' })

    return json(200, { message: `Invitation sent again to ${profile.email}` })
  } catch (error) {
    return errorResponse(error, 'Error resending partner invitation')
  }
})

export { handler }
