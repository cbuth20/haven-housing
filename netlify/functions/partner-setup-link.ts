import { Handler } from '@netlify/functions'
import { z } from 'zod'
import { supabaseAdmin } from './utils/supabase-client'
import { getMembership, hashJoinToken } from './utils/partner-invite'
import { errorResponse, json, preflight } from './utils/http'

const RequestSchema = z.object({ token: z.string().min(1).max(200) })

const LINK_GONE =
  'This invitation link is no longer valid. If you were sent a newer invitation, use the link in the most recent email. Otherwise, ask whoever invited you to send a new one.'

/**
 * Where a new person's emailed invitation (/setup?token=…) is checked. The
 * link lasts INVITE_LINK_DAYS, far longer than a Supabase sign-in link, so
 * the sign-in link is made here, at the moment it is followed, and the
 * browser uses it straight away (through /auth/callback, then account setup).
 *
 * The link keeps working until the account is set up, the person leaves the
 * team, or a newer invitation replaces it. No sign-in is needed: the secret
 * in the link proves the person reads that inbox.
 */
const handler: Handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return preflight('POST')
  if (event.httpMethod !== 'POST') return json(405, { message: 'Method not allowed' })

  try {
    const { token } = RequestSchema.parse(JSON.parse(event.body || '{}'))

    const { data: link } = await supabaseAdmin
      .from('partner_setup_links')
      .select('user_id, expires_at')
      .eq('token_hash', hashJoinToken(token))
      .maybeSingle()
    if (!link || new Date(link.expires_at).getTime() <= Date.now()) return json(410, { message: LINK_GONE })

    const { data: profile } = await supabaseAdmin
      .from('user_profiles')
      .select('is_onboarded')
      .eq('id', link.user_id)
      .maybeSingle()
    if (profile?.is_onboarded) {
      await supabaseAdmin.from('partner_setup_links').delete().eq('user_id', link.user_id)
      return json(409, { message: 'Your account is already set up. Sign in with your email and password.' })
    }

    // Removed from the team, or the company's access was turned off.
    const membership = await getMembership(link.user_id)
    if (!membership?.company_is_active) return json(410, { message: LINK_GONE })

    const { data: authUser } = await supabaseAdmin.auth.admin.getUserById(link.user_id)
    const email = authUser.user?.email
    if (!email) return json(410, { message: LINK_GONE })

    const { data: signIn, error } = await supabaseAdmin.auth.admin.generateLink({ type: 'magiclink', email })
    if (error || !signIn?.properties?.hashed_token) {
      console.error('Setup link: failed to make a sign-in link:', error)
      return json(500, { message: 'Something went wrong. Please try the link again.' })
    }

    return json(200, { token_hash: signIn.properties.hashed_token })
  } catch (error) {
    return errorResponse(error, 'Partner setup link error')
  }
}

export { handler }
