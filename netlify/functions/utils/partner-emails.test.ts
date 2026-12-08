import { describe, it, expect } from 'vitest'
import { buildPartnerAccessAddedEmail, buildPartnerInvitationEmail } from './partner-emails'

const LINK = 'https://example.test/auth/callback?token_hash=abc&type=magiclink'

const details = {
  to: 'jane@acme.test',
  fullName: 'Jane Doe',
  companyName: 'Acme Restoration',
  role: 'member' as const,
  invitedBy: 'Avery Admin',
}

describe('buildPartnerInvitationEmail', () => {
  it('names the company and the company admin who invited them', () => {
    const email = buildPartnerInvitationEmail(details, LINK)
    expect(email.subject).toBe('Avery Admin invited you to the Acme Restoration referral portal')
    expect(email.text).toContain('Hello Jane Doe,')
    expect(email.text).toContain(
      'Avery Admin invited you to join Acme Restoration on the Haven Housing Solutions referral portal.'
    )
    expect(email.text).toContain('ask Avery Admin or Haven Housing Solutions to send a new invitation')
    expect(email.text).toContain(`Set up your account: ${LINK}`)
    expect(email.html).toContain('Set up your account')
  })

  it('comes from Haven when staff sent it', () => {
    const email = buildPartnerInvitationEmail({ ...details, invitedBy: null }, LINK)
    expect(email.subject).toBe("You're invited to the Acme Restoration referral portal")
    expect(email.text).toContain('Haven Housing Solutions invited you to join Acme Restoration')
    expect(email.text).toContain('ask Haven Housing Solutions to send a new invitation')
  })

  it('greets without a name when there is none', () => {
    expect(buildPartnerInvitationEmail({ ...details, fullName: null }, LINK).text).toMatch(/^Hello,\n/)
    expect(buildPartnerInvitationEmail({ ...details, fullName: '  ' }, LINK).html).toContain('Hello,')
  })

  it('tells admins about referral fees and the team, and members not', () => {
    const admin = buildPartnerInvitationEmail({ ...details, role: 'admin' }, LINK).text
    const member = buildPartnerInvitationEmail(details, LINK).text
    expect(admin).toContain('see your referral fees, and manage your team')
    expect(member).not.toContain('referral fees')
  })

  it('never says rebate', () => {
    for (const role of ['member', 'admin'] as const) {
      const email = buildPartnerInvitationEmail({ ...details, role }, LINK)
      expect(`${email.subject} ${email.text} ${email.html}`.toLowerCase()).not.toContain('rebate')
    }
  })

  it('escapes names in the HTML', () => {
    const email = buildPartnerInvitationEmail(
      { ...details, fullName: '<b>x</b>', companyName: 'A & B <Co>' },
      LINK
    )
    expect(email.html).toContain('&lt;b&gt;x&lt;/b&gt;')
    expect(email.html).toContain('A &amp; B &lt;Co&gt;')
    expect(email.html).not.toContain('<b>x</b>')
  })
})

describe('buildPartnerAccessAddedEmail', () => {
  it('tells an existing account to sign in with its current password', () => {
    const email = buildPartnerAccessAddedEmail(details)
    expect(email.subject).toBe('You now have access to the Acme Restoration referral portal')
    expect(email.text).toContain('Avery Admin added you to Acme Restoration')
    expect(email.text).toContain('Sign in with jane@acme.test and the password you already use')
    expect(email.text).toContain('/login')
    expect(email.text.toLowerCase()).not.toContain('rebate')
  })
})

describe('buildPasswordResetEmail', () => {
  it('links to the reset page and says what to do if not requested', async () => {
    const { buildPasswordResetEmail } = await import('./email-service')
    const email = buildPasswordResetEmail('Jane Doe', 'https://example.test/auth/callback?token_hash=x&type=recovery')
    expect(email.subject).toBe('Reset your Haven Housing Solutions password')
    expect(email.text).toContain('Hello Jane Doe,')
    expect(email.text).toContain('Choose a new password: https://example.test/auth/callback?token_hash=x&type=recovery')
    expect(email.text).toContain("If you didn't ask to reset your password")
    expect(email.html).toContain('token_hash=x&amp;type=recovery')
    expect(buildPasswordResetEmail(null, 'https://x.test').text).toMatch(/^Hello,\n/)
  })
})
