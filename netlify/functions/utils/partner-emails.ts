import {
  emailLayout,
  escapeHtml,
  getAppUrl,
  getFromEmail,
  getPostmarkClient,
} from './email-service'

/**
 * Emails sent to partner company users. Partners see "referral", never
 * "rebate" (see the partner portal wording rule).
 */

export interface PartnerEmailDetails {
  to: string
  /** Null or blank when the person was invited by email address only. */
  fullName: string | null
  companyName: string
  role: 'member' | 'admin'
  /** The company admin who sent the invite; null when Haven staff sent it. */
  invitedBy: string | null
}

export interface BuiltEmail {
  subject: string
  html: string
  text: string
}

const P = 'margin: 0 0 20px 0; font-size: 16px; line-height: 24px; color: #374151;'
const SMALL = 'margin: 0 0 8px 0; font-size: 14px; line-height: 20px; color: #6b7280;'

function button(href: string, label: string): string {
  return `
      <table width="100%" cellpadding="0" cellspacing="0" style="margin: 28px 0;">
        <tr>
          <td align="center">
            <a href="${escapeHtml(href)}" style="display: inline-block; padding: 14px 32px; background-color: #063665; color: #ffffff; text-decoration: none; border-radius: 6px; font-size: 16px; font-weight: 600;">
              ${label}
            </a>
          </td>
        </tr>
      </table>`
}

function greeting(fullName: string | null): { html: string; text: string } {
  const name = fullName?.trim()
  return name
    ? { html: `Hello <strong>${escapeHtml(name)}</strong>,`, text: `Hello ${name},` }
    : { html: 'Hello,', text: 'Hello,' }
}

/** What the person can do in the portal, by role. */
function whatYouCanDo(role: PartnerEmailDetails['role'], companyName: string): string {
  return role === 'admin'
    ? `In the portal you can refer insureds who need temporary housing, follow every ${companyName} referral, see your referral fees, and manage your team.`
    : 'In the portal you can refer insureds who need temporary housing and follow the status of each referral you send.'
}

/** "Avery Admin invited you to join Acme on the Haven Housing Solutions referral portal", or from Haven itself. */
function opening(verb: string, invitedBy: string | null, companyName: string): string {
  const name = invitedBy?.trim()
  return name
    ? `${name} ${verb} ${companyName} on the Haven Housing Solutions referral portal.`
    : `Haven Housing Solutions ${verb} ${companyName} on our referral portal.`
}

const SIGN_OFF_HTML = `
      <p style="margin: 0; font-size: 16px; line-height: 24px; color: #374151;">
        Thank you,<br>
        <strong>Haven Housing Solutions</strong>
      </p>`
const SIGN_OFF_TEXT = 'Thank you,\nHaven Housing Solutions'

/** Days an emailed invitation link stays open, for new and existing accounts alike. */
export const INVITE_LINK_DAYS = 7

/** A new account: the link takes them to account setup. */
export function buildPartnerInvitationEmail(
  details: PartnerEmailDetails,
  setupLink: string
): BuiltEmail {
  const { fullName, companyName, role, invitedBy, to } = details
  const hello = greeting(fullName)
  const loginUrl = `${getAppUrl()}/login`
  // Who to ask for a new link. A company admin can resend it from their Team page.
  const askFor = invitedBy?.trim() ? `${invitedBy.trim()} or Haven Housing Solutions` : 'Haven Housing Solutions'

  const intro = opening('invited you to join', invitedBy, companyName)
  const canDo = whatYouCanDo(role, companyName)
  const after = `After you set up your account, sign in any time at ${loginUrl} with ${to}.`
  const expiry = `The button expires in ${INVITE_LINK_DAYS} days. If it no longer works, ask ${askFor} to send a new invitation.`
  const ignore = "If you weren't expecting this, you can ignore this email."

  const html = emailLayout(`
      <p style="${P}">${hello.html}</p>
      <p style="${P}">${escapeHtml(intro)}</p>
      <p style="${P}">${escapeHtml(canDo)}</p>
      ${button(setupLink, 'Set up your account')}
      <p style="${P}">${escapeHtml(after)}</p>
      <p style="${SMALL}">${escapeHtml(expiry)}</p>
      <p style="${SMALL}">${escapeHtml(ignore)}</p>
      ${SIGN_OFF_HTML}
    `)

  const text = [
    hello.text,
    intro,
    canDo,
    `Set up your account: ${setupLink}`,
    after,
    expiry,
    ignore,
    SIGN_OFF_TEXT,
  ].join('\n\n')

  const subject = invitedBy?.trim()
    ? `${invitedBy.trim()} invited you to the ${companyName} referral portal`
    : `You're invited to the ${companyName} referral portal`

  return { subject, html, text }
}

/**
 * An existing website account invited to a company. They join by following
 * the link and choosing a password, which proves the inbox is theirs.
 */
export function buildPartnerJoinEmail(details: PartnerEmailDetails, joinLink: string): BuiltEmail {
  const { fullName, companyName, role, invitedBy, to } = details
  const hello = greeting(fullName)

  const intro = opening('invited you to join', invitedBy, companyName)
  const canDo = whatYouCanDo(role, companyName)
  const how = `You already have an account with ${to}. To join, follow the button and choose a password. You can keep your current one by typing it again.`
  const expiry = `The button expires in ${INVITE_LINK_DAYS} days. If it no longer works, ask Haven Housing Solutions to invite you again.`
  const ignore = "If you weren't expecting this, you can ignore this email."

  const html = emailLayout(`
      <p style="${P}">${hello.html}</p>
      <p style="${P}">${escapeHtml(intro)}</p>
      <p style="${P}">${escapeHtml(canDo)}</p>
      <p style="${P}">${escapeHtml(how)}</p>
      ${button(joinLink, `Join ${escapeHtml(companyName)}`)}
      <p style="${SMALL}">${escapeHtml(expiry)}</p>
      <p style="${SMALL}">${escapeHtml(ignore)}</p>
      ${SIGN_OFF_HTML}
    `)

  const text = [hello.text, intro, canDo, how, `Join: ${joinLink}`, expiry, ignore, SIGN_OFF_TEXT].join(
    '\n\n'
  )

  return { subject: `You're invited to the ${companyName} referral portal`, html, text }
}

/**
 * Sends a built email. Without a Postmark key (a local preview, or a missing
 * setting) nothing is sent, and the result says so rather than claiming
 * success, so the person inviting isn't told an email went out.
 */
export async function sendPartnerEmail(
  to: string,
  email: BuiltEmail
): Promise<{ success: boolean; notConfigured?: boolean; error?: string }> {
  const pmClient = getPostmarkClient()
  if (!pmClient) return { success: false, notConfigured: true, error: 'Email is not set up' }

  try {
    await pmClient.sendEmail({
      From: `Haven Housing Solutions <${getFromEmail()}>`,
      To: to,
      Subject: email.subject,
      HtmlBody: email.html,
      TextBody: email.text,
      MessageStream: 'outbound',
    })
    console.log('Partner email sent:', { to, subject: email.subject })
    return { success: true }
  } catch (error) {
    console.error('Error sending partner email:', error)
    return { success: false, error: error instanceof Error ? error.message : 'Unknown error' }
  }
}
