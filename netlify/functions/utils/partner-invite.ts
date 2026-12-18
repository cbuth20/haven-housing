import { createHash, randomBytes, randomUUID } from 'crypto'
import { supabaseAdmin } from './supabase-client'
import { getAppUrl } from './email-service'
import {
  buildPartnerInvitationEmail,
  buildPartnerJoinEmail,
  INVITE_LINK_DAYS,
  sendPartnerEmail,
} from './partner-emails'

export type PartnerRole = 'member' | 'admin'

export interface PartnerInviteInput {
  email: string
  full_name: string
  role: PartnerRole
}

export interface PartnerInviteResult {
  email: string
  /**
   * invited        - new account created and invitation emailed
   * link_sent      - the person already had an account; they were emailed a
   *                  link and join once they follow it
   * skipped        - nothing changed (see message)
   * failed         - an error occurred; nothing was left half-created
   */
  status: 'invited' | 'link_sent' | 'skipped' | 'failed'
  message?: string
}

export interface CallerMembership {
  company_id: string
  role: PartnerRole
  company_is_active: boolean
}

/** The caller's partner membership, or null when they have none. */
export async function getMembership(userId: string): Promise<CallerMembership | null> {
  const { data } = await supabaseAdmin
    .from('partner_members')
    .select('company_id, role, partner_companies(is_active)')
    .eq('user_id', userId)
    .maybeSingle()

  if (!data) return null

  // PostgREST returns a to-one embed as an object, but the generated type is loose.
  const company = data.partner_companies as unknown as { is_active: boolean } | null
  return {
    company_id: data.company_id,
    role: data.role as PartnerRole,
    company_is_active: company?.is_active ?? false,
  }
}

/**
 * The profile row is created by the on_auth_user_created trigger; wait for it.
 * A blank name is stored as null, replacing the email prefix the trigger
 * falls back to, so the person types their real name when they set up.
 */
async function waitForProfile(userId: string, fullName: string): Promise<boolean> {
  for (let attempt = 0; attempt < 5; attempt++) {
    if (attempt > 0) {
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
    const { data } = await supabaseAdmin
      .from('user_profiles')
      .update({ full_name: fullName || null })
      .eq('id', userId)
      .select('id')
      .maybeSingle()
    if (data) return true
  }
  return false
}

/** Who an invitation is from, for the email. */
export interface InviteContext {
  companyName: string
  /** The company admin's name; null when Haven staff send it. */
  invitedBy: string | null
  /**
   * True when Haven staff send the invitation. Only staff may attach an
   * account that already exists, and only staff are told why an address was
   * skipped: a company admin could otherwise pull in any website account and
   * learn which addresses have one, are staff, or belong to another partner.
   */
  byHavenStaff: boolean
}

/** What a company admin sees for any address that already has an account. */
const EXISTING_ACCOUNT_FOR_COMPANY_ADMIN =
  'Already has an account. Ask Haven Housing Solutions to add them.'

/**
 * The account for a sign-in email, by the address people actually sign in
 * with (auth.users), never user_profiles.email.
 */
export async function findAccountByEmail(
  email: string
): Promise<{ id: string; role: string; full_name: string | null } | null> {
  const { data: id, error } = await supabaseAdmin.rpc('auth_user_id_by_email', { lookup_email: email })
  if (error) throw new Error(`Looking up account: ${error.message}`)
  if (!id) return null
  const { data: profile } = await supabaseAdmin
    .from('user_profiles')
    .select('id, role, full_name')
    .eq('id', id as string)
    .maybeSingle()
  // An auth account without a profile still counts as existing.
  return profile ?? { id: id as string, role: 'client', full_name: null }
}

/**
 * The inviter's name for the email: a company admin's name or email, or null
 * for Haven staff, whose invitations come from Haven Housing Solutions.
 */
export async function inviterName(userId: string, userRole: string): Promise<string | null> {
  if (userRole === 'admin') return null
  const { data } = await supabaseAdmin
    .from('user_profiles')
    .select('full_name, email')
    .eq('id', userId)
    .maybeSingle()
  return data?.full_name?.trim() || data?.email || null
}

/** When a new emailed invitation link stops working. */
function inviteLinkExpiry(): Date {
  return new Date(Date.now() + INVITE_LINK_DAYS * 24 * 60 * 60 * 1000)
}

/** SHA-256 of an emailed link's secret, as stored in partner_invites and partner_setup_links. */
export function hashJoinToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

/**
 * Emails a new person a link to set up their account, good for
 * INVITE_LINK_DAYS. The link is ours (/setup?token=…), not a Supabase sign-in
 * link, which expires within the hour: following it asks partner-setup-link
 * for a fresh sign-in link at that moment. Used for the first invitation and
 * for resending it; a new link replaces the old one.
 */
export async function sendPartnerInvitation(
  userId: string,
  email: string,
  fullName: string | null,
  role: PartnerRole,
  context: Pick<InviteContext, 'companyName' | 'invitedBy'>
): Promise<'sent' | 'no_link' | 'email_off' | 'email_failed'> {
  // Kept so a resend whose email doesn't go out leaves the earlier, still
  // valid link working rather than replacing it with one nobody received.
  const { data: previous } = await supabaseAdmin
    .from('partner_setup_links')
    .select('user_id, token_hash, expires_at, created_at')
    .eq('user_id', userId)
    .maybeSingle()

  const token = randomBytes(32).toString('base64url')
  const { error } = await supabaseAdmin.from('partner_setup_links').upsert(
    {
      user_id: userId,
      token_hash: hashJoinToken(token),
      expires_at: inviteLinkExpiry().toISOString(),
      created_at: new Date().toISOString(),
    },
    { onConflict: 'user_id' }
  )
  if (error) {
    console.error('Failed to save partner setup link:', error)
    return 'no_link'
  }

  const setupLink = `${getAppUrl()}/setup?token=${token}`
  const message = buildPartnerInvitationEmail(
    { to: email, fullName, role, companyName: context.companyName, invitedBy: context.invitedBy },
    setupLink
  )
  const result = await sendPartnerEmail(email, message)
  if (result.success) return 'sent'

  const restore = previous
    ? supabaseAdmin.from('partner_setup_links').upsert(previous, { onConflict: 'user_id' })
    : supabaseAdmin.from('partner_setup_links').delete().eq('user_id', userId)
  const { error: restoreError } = await restore
  if (restoreError) console.error('Failed to restore the earlier setup link:', restoreError)
  return result.notConfigured ? 'email_off' : 'email_failed'
}

/** Shown when this site has no email service set up. */
export const EMAIL_OFF = "email isn't set up on this site"

/**
 * Invites an existing account by emailing it a join link. Anyone can register
 * on the website with an address they don't own, so the account is not given
 * access now: whoever follows the link proves they read that inbox, chooses
 * the password, and every other session is signed out (partner-invite-accept).
 * Inviting again replaces the waiting invitation with a fresh link.
 */
async function sendJoinLink(
  email: string,
  account: { id: string; full_name: string | null },
  role: PartnerRole,
  companyId: string,
  context: InviteContext
): Promise<PartnerInviteResult> {
  const token = randomBytes(32).toString('base64url')
  const expiresAt = inviteLinkExpiry()

  const { error } = await supabaseAdmin.from('partner_invites').upsert(
    {
      user_id: account.id,
      company_id: companyId,
      role,
      token_hash: hashJoinToken(token),
      expires_at: expiresAt.toISOString(),
      created_at: new Date().toISOString(),
    },
    { onConflict: 'user_id' }
  )
  if (error) {
    console.error('Failed to save partner invite:', error)
    return { email, status: 'failed', message: 'Could not create the invitation' }
  }

  const joinLink = `${getAppUrl()}/join?token=${token}`
  const message = buildPartnerJoinEmail(
    { to: email, fullName: account.full_name, role, companyName: context.companyName, invitedBy: context.invitedBy },
    joinLink
  )
  const sent = await sendPartnerEmail(email, message)
  if (sent.success) {
    return {
      email,
      status: 'link_sent',
      message: `Already has an account, so we emailed a link to join. They're added once they follow it (within ${INVITE_LINK_DAYS} days)`,
    }
  }

  // Nobody can follow a link that never went out.
  await supabaseAdmin.from('partner_invites').delete().eq('user_id', account.id)
  return {
    email,
    status: 'failed',
    message: sent.notConfigured
      ? `Already has an account, but ${EMAIL_OFF}, so the link to join couldn't be sent`
      : 'Already has an account, but the email with the link to join failed to send',
  }
}

/**
 * Gives one person access to a partner company's portal.
 *
 * New email addresses get an account plus an emailed link to set it up.
 * Existing accounts can be invited only by Haven staff, and join only by
 * following an emailed link (see sendJoinLink).
 */
export async function inviteToCompany(
  companyId: string,
  input: PartnerInviteInput,
  context: InviteContext
): Promise<PartnerInviteResult> {
  const email = input.email.trim().toLowerCase()
  const fullName = input.full_name.trim()

  try {
    const existing = await findAccountByEmail(email)

    if (existing) {
      const { data: membership } = await supabaseAdmin
        .from('partner_members')
        .select('company_id')
        .eq('user_id', existing.id)
        .maybeSingle()

      // Their own team is already visible to them, so this tells them nothing new.
      if (membership?.company_id === companyId) {
        return { email, status: 'skipped', message: 'Already on this team' }
      }

      if (!context.byHavenStaff) {
        return { email, status: 'skipped', message: EXISTING_ACCOUNT_FOR_COMPANY_ADMIN }
      }

      if (existing.role === 'admin') {
        return { email, status: 'skipped', message: 'This is a Haven staff account' }
      }

      if (membership) {
        return { email, status: 'skipped', message: 'Already has portal access with another company' }
      }

      return await sendJoinLink(email, existing, input.role, companyId, context)
    }

    // New person: create the account with a throwaway password. They set their
    // own on the onboarding page after following the emailed link.
    const { data: authUser, error: authError } = await supabaseAdmin.auth.admin.createUser({
      email,
      password: randomUUID(),
      email_confirm: true,
      user_metadata: fullName ? { full_name: fullName } : {},
    })

    if (authError || !authUser.user) {
      console.error('Failed to create partner user:', authError)
      return { email, status: 'failed', message: 'Could not create the account' }
    }

    const userId = authUser.user.id

    const rollback = async () => {
      await supabaseAdmin.auth.admin.deleteUser(userId)
    }

    if (!(await waitForProfile(userId, fullName))) {
      await rollback()
      return { email, status: 'failed', message: 'Could not create the account' }
    }

    const { error: memberError } = await supabaseAdmin
      .from('partner_members')
      .insert({ user_id: userId, company_id: companyId, role: input.role })

    if (memberError) {
      console.error('Failed to create partner membership:', memberError)
      await rollback()
      return { email, status: 'failed', message: 'Could not add this person' }
    }

    const sent = await sendPartnerInvitation(userId, email, fullName, input.role, context)

    if (sent === 'no_link') {
      await rollback()
      return { email, status: 'failed', message: 'Could not create the invitation link' }
    }

    if (sent === 'email_off') {
      return {
        email,
        status: 'invited',
        message: `Account created, but ${EMAIL_OFF}, so no invitation was sent`,
      }
    }

    if (sent === 'email_failed') {
      return {
        email,
        status: 'invited',
        message: 'Account created, but the invitation email failed to send',
      }
    }

    return { email, status: 'invited' }
  } catch (error) {
    console.error('Partner invite error:', error)
    return { email, status: 'failed', message: 'Unexpected error' }
  }
}
