import { Handler } from '@netlify/functions'
import { z } from 'zod'
import { supabaseAdmin } from './utils/supabase-client'
import { getMembership, hashJoinToken } from './utils/partner-invite'
import { errorResponse, json, preflight } from './utils/http'
import { passwordProblem } from '../../lib/password-rules'

const PreviewSchema = z.object({ action: z.literal('preview'), token: z.string().min(1).max(200) })
const AcceptSchema = z.object({
  action: z.literal('accept'),
  token: z.string().min(1).max(200),
  password: z.string().max(200),
  full_name: z.string().max(120),
})
const RequestSchema = z.discriminatedUnion('action', [PreviewSchema, AcceptSchema])

const LINK_GONE = 'This link has expired or was already used. Ask Haven Housing Solutions to invite you again.'

interface OpenInvite {
  id: string
  user_id: string
  company_id: string
  role: 'member' | 'admin'
  email: string
  full_name: string | null
  company_name: string
}

/** The waiting invitation for a join link's secret, or null if there is none or it has expired. */
async function findInvite(token: string): Promise<OpenInvite | null> {
  const { data: invite } = await supabaseAdmin
    .from('partner_invites')
    .select('id, user_id, company_id, role, expires_at, partner_companies(name, is_active)')
    .eq('token_hash', hashJoinToken(token))
    .maybeSingle()
  if (!invite || new Date(invite.expires_at).getTime() <= Date.now()) return null

  const company = invite.partner_companies as unknown as { name: string; is_active: boolean } | null
  if (!company?.is_active) return null

  const { data: authUser } = await supabaseAdmin.auth.admin.getUserById(invite.user_id)
  if (!authUser.user?.email) return null
  const { data: profile } = await supabaseAdmin
    .from('user_profiles')
    .select('full_name')
    .eq('id', invite.user_id)
    .maybeSingle()

  return {
    id: invite.id,
    user_id: invite.user_id,
    company_id: invite.company_id,
    role: invite.role as OpenInvite['role'],
    email: authUser.user.email,
    full_name: profile?.full_name ?? null,
    company_name: company.name,
  }
}

/**
 * An existing account joins a partner company through the emailed link
 * (/join?token=…). No sign-in is needed: the secret in the link proves the
 * person reads that inbox.
 *
 * Accepting sets the password they choose and signs the account out
 * everywhere else, so if someone else registered the address on the website,
 * they lose the account before it gets portal access. The browser then signs
 * in with the new password.
 */
const handler: Handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return preflight('POST')
  if (event.httpMethod !== 'POST') return json(405, { message: 'Method not allowed' })

  try {
    const body = RequestSchema.parse(JSON.parse(event.body || '{}'))
    const invite = await findInvite(body.token)
    if (!invite) return json(410, { message: LINK_GONE })

    if (body.action === 'preview') {
      return json(200, {
        email: invite.email,
        full_name: invite.full_name,
        company_name: invite.company_name,
        role: invite.role,
      })
    }

    const name = body.full_name.trim()
    if (!name) return json(400, { message: 'Enter your full name' })
    const problem = passwordProblem(body.password)
    if (problem) return json(400, { message: problem })

    // Joined another company since the invitation went out.
    if (await getMembership(invite.user_id)) {
      await supabaseAdmin.from('partner_invites').delete().eq('id', invite.id)
      return json(409, { message: 'This account already has portal access with a company.' })
    }

    // Use up the invitation first, so the link works only once even if two
    // requests arrive together.
    const { data: used } = await supabaseAdmin
      .from('partner_invites')
      .delete()
      .eq('id', invite.id)
      .select('id')
    if (!used?.length) return json(410, { message: LINK_GONE })

    const { error: passwordError } = await supabaseAdmin.auth.admin.updateUserById(invite.user_id, {
      password: body.password,
      email_confirm: true,
    })
    if (passwordError) {
      console.error('Join: failed to set password:', passwordError)
      return json(500, { message: 'Could not set your password. Ask Haven Housing Solutions to invite you again.' })
    }

    const { error: revokeError } = await supabaseAdmin.rpc('revoke_user_sessions', { target: invite.user_id })
    if (revokeError) {
      console.error('Join: failed to sign out other sessions:', revokeError)
      return json(500, { message: 'Something went wrong. Ask Haven Housing Solutions to invite you again.' })
    }

    const { error: profileError } = await supabaseAdmin
      .from('user_profiles')
      .update({ full_name: name, is_onboarded: true })
      .eq('id', invite.user_id)
    if (profileError) console.error('Join: failed to update profile:', profileError)

    const { error: memberError } = await supabaseAdmin
      .from('partner_members')
      .insert({ user_id: invite.user_id, company_id: invite.company_id, role: invite.role })
    if (memberError) {
      console.error('Join: failed to add member:', memberError)
      return json(500, { message: 'Something went wrong. Ask Haven Housing Solutions to invite you again.' })
    }

    return json(200, { email: invite.email })
  } catch (error) {
    return errorResponse(error, 'Partner invite accept error')
  }
}

export { handler }
