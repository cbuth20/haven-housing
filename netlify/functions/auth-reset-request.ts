import { Handler } from '@netlify/functions'
import { supabaseAdmin } from './utils/supabase-client'
import { getAppUrl, sendPasswordResetEmail } from './utils/email-service'
import { isBotSubmission } from './utils/honeypot'
import { findAccountByEmail } from './utils/partner-invite'
import { PasswordResetRequestSchema } from './utils/validation'
import { errorResponse, json, preflight } from './utils/http'

/** One reset email per address per this many seconds. */
const RESEND_AFTER_SECONDS = 60

/**
 * Every answer takes at least this long, whether or not the address has an
 * account, so timing doesn't reveal it either. Sending the email usually takes
 * well under this.
 */
const MIN_RESPONSE_MS = 1500

/**
 * The same answer whether or not the address has an account, was throttled,
 * or failed to send, so the form cannot be used to find out who has one.
 */
async function generic(startedAt: number) {
  const wait = MIN_RESPONSE_MS - (Date.now() - startedAt)
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
  return json(200, { message: 'If that email has an account, we sent a link to reset the password.' })
}

/** Checks a Cloudflare Turnstile token when TURNSTILE_SECRET_KEY is set. */
async function captchaPasses(token: string | undefined, ip: string | undefined): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY
  if (!secret) return true
  if (!token) return false

  const form = new URLSearchParams({ secret, response: token })
  if (ip) form.set('remoteip', ip)
  try {
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: form,
    })
    const result = (await response.json()) as { success?: boolean }
    return result.success === true
  } catch (error) {
    console.error('Turnstile check failed:', error)
    return false
  }
}

/**
 * Someone who forgot their password asks for a reset link. The link opens
 * /auth/callback, which signs them in and sends them to /reset-password to
 * choose a new one. The sign-in is a normal session: like any emailed link,
 * it proves they control the inbox.
 */
const handler: Handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return preflight('POST')
  if (event.httpMethod !== 'POST') return json(405, { message: 'Method not allowed' })

  const startedAt = Date.now()
  try {
    const body = JSON.parse(event.body || '{}')
    if (isBotSubmission(body)) return generic(startedAt)

    const { email, captchaToken } = PasswordResetRequestSchema.parse(body)

    const ip = event.headers['x-nf-client-connection-ip'] || event.headers['client-ip']
    if (!(await captchaPasses(captchaToken, ip))) {
      return json(400, { message: 'Please complete the verification and try again.' })
    }

    // By sign-in email (auth.users), not user_profiles.email.
    const profile = await findAccountByEmail(email)
    if (!profile) return generic(startedAt)

    // Our own record of the last reset email, kept in app_metadata (server-only).
    // Not Supabase's recovery_sent_at: making any sign-in link, such as a
    // partner invitation, sets that too, which would silently drop a reset
    // asked for just after an invite.
    const { data: authUser } = await supabaseAdmin.auth.admin.getUserById(profile.id)
    const appMetadata = authUser.user?.app_metadata ?? {}
    const lastSent = appMetadata.password_reset_sent_at as string | undefined
    if (lastSent && Date.now() - new Date(lastSent).getTime() < RESEND_AFTER_SECONDS * 1000) {
      return generic(startedAt)
    }

    const { data: linkData, error: linkError } = await supabaseAdmin.auth.admin.generateLink({
      type: 'recovery',
      email,
    })
    if (linkError || !linkData?.properties?.hashed_token) {
      console.error('Failed to generate password reset link:', linkError)
      return generic(startedAt)
    }

    const resetLink = `${getAppUrl()}/auth/callback?token_hash=${linkData.properties.hashed_token}&type=recovery`
    await sendPasswordResetEmail(email, profile.full_name, resetLink)
    await supabaseAdmin.auth.admin.updateUserById(profile.id, {
      app_metadata: { ...appMetadata, password_reset_sent_at: new Date().toISOString() },
    })
    return generic(startedAt)
  } catch (error) {
    return errorResponse(error, 'Error requesting password reset')
  }
}

export { handler }
