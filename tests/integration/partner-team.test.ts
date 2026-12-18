/**
 * Inviting people to a partner company, setting up an account from the
 * emailed link, joining with an existing account, and managing the team.
 */
import { describe, expect, it } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { handler as invite } from '../../netlify/functions/partner-members-invite'
import { handler as accept } from '../../netlify/functions/partner-invite-accept'
import { handler as remove } from '../../netlify/functions/partner-members-remove'
import { handler as resend } from '../../netlify/functions/partner-members-resend'
import { handler as onboard } from '../../netlify/functions/users-onboard'
import { handler as setupLink } from '../../netlify/functions/partner-setup-link'
import { handler as changeRole } from '../../netlify/functions/partner-members-role'
import { handler as staffResend } from '../../netlify/functions/users-resend-invite'
import { admin, browser, call, emailsTo, linkIn, makeCompany, makeUser, signIn, tag, testPassword } from './helpers'

/** Follows an emailed sign-in link the way /auth/callback does; returns the session token. */
async function followMagicLink(link: string): Promise<string> {
  const tokenHash = new URL(link).searchParams.get('token_hash')!
  const client = createClient(process.env.SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data, error } = await client.auth.verifyOtp({ token_hash: tokenHash, type: 'magiclink' })
  if (error || !data.session) throw new Error(`Link didn't sign in: ${error?.message}`)
  return data.session.access_token
}

const joinToken = (link: string) => new URL(link).searchParams.get('token')!

/** Follows an emailed invitation (/setup?token=…) the way the /setup page does; returns the session token. */
async function followSetupLink(link: string): Promise<string> {
  const res = await call(setupLink, { body: { token: joinToken(link) } })
  if (res.status !== 200) throw new Error(`Setup link refused: ${res.status} ${res.body?.message}`)
  return followMagicLink(`http://x.test/auth/callback?token_hash=${res.body.token_hash}&type=magiclink`)
}

/** Invites a new address as Haven staff and returns its emailed setup link. */
async function inviteNew(companyId: string, staffToken: string): Promise<{ email: string; link: string }> {
  const email = `new-${tag()}@example.test`
  await call(invite, { token: staffToken, body: { company_id: companyId, members: [{ email, full_name: 'Nell New' }] } })
  return { email, link: linkIn(emailsTo(email).at(-1)!, '/setup?token=') }
}

describe('inviting a new address', () => {
  it('creates the account, emails a setup link, and setup works once', async () => {
    const company = await makeCompany()
    const staff = await makeUser({ staff: true })
    const email = `new-${tag()}@example.test`

    const res = await call(invite, {
      token: staff.token,
      body: { company_id: company.id, members: [{ email, full_name: 'Nina New', role: 'member' }] },
    })
    expect(res.status).toBe(200)
    expect(res.body.results).toEqual([{ email, status: 'invited' }])

    const [message] = emailsTo(email)
    expect(message.Subject).toContain(company.name)
    expect(message.TextBody).toContain('expires in 7 days')
    const link = linkIn(message, '/setup?token=')
    // Works more than once until the account is set up (a fresh sign-in link each time).
    await followSetupLink(link)
    const session = await followSetupLink(link)

    const password = testPassword()
    expect((await call(onboard, { token: session, body: { full_name: 'Nina New', password } })).status).toBe(200)
    // Setup happens once: a signed-in session can't use it to change the password later.
    const token = await signIn(email, password)
    const again = await call(onboard, { token, body: { full_name: 'Nina New', password: testPassword() } })
    expect(again.status).toBe(409)
    await signIn(email, password)

    const { data } = await browser(token).from('partner_companies').select('id')
    expect(data).toEqual([{ id: company.id }])

    // Once set up, the invitation is done.
    const used = await call(setupLink, { body: { token: joinToken(link) } })
    expect(used.status).toBe(410)
  })

  it('a setup link stops working when it expires, is replaced, or the person is removed', async () => {
    const company = await makeCompany()
    const staff = await makeUser({ staff: true })

    const expired = await inviteNew(company.id, staff.token)
    const { data: lapsed } = await admin.from('user_profiles').select('id').eq('email', expired.email).single()
    await admin
      .from('partner_setup_links')
      .update({ expires_at: new Date(Date.now() - 1000).toISOString() })
      .eq('user_id', lapsed!.id)
    expect((await call(setupLink, { body: { token: joinToken(expired.link) } })).status).toBe(410)

    const replaced = await inviteNew(company.id, staff.token)
    const { data: person } = await admin.from('user_profiles').select('id').eq('email', replaced.email).single()
    expect((await call(resend, { token: staff.token, body: { user_id: person!.id } })).status).toBe(200)
    const newer = linkIn(emailsTo(replaced.email).at(-1)!, '/setup?token=')
    expect((await call(setupLink, { body: { token: joinToken(replaced.link) } })).status).toBe(410)
    expect((await call(setupLink, { body: { token: joinToken(newer) } })).status).toBe(200)

    expect((await call(remove, { token: staff.token, body: { user_id: person!.id } })).status).toBe(200)
    expect((await call(setupLink, { body: { token: joinToken(newer) } })).status).toBe(410)
    expect((await admin.from('partner_setup_links').select('user_id').eq('user_id', person!.id)).data).toEqual([])

    expect((await call(setupLink, { body: { token: 'not-a-real-token' } })).status).toBe(410)
  })

  it('a setup link stops working when the company is turned off or the membership goes another way', async () => {
    const staff = await makeUser({ staff: true })

    const offCompany = await makeCompany()
    const off = await inviteNew(offCompany.id, staff.token)
    await admin.from('partner_companies').update({ is_active: false }).eq('id', offCompany.id)
    expect((await call(setupLink, { body: { token: joinToken(off.link) } })).status).toBe(410)

    const company = await makeCompany()
    const gone = await inviteNew(company.id, staff.token)
    const { data: person } = await admin.from('user_profiles').select('id').eq('email', gone.email).single()
    await admin.from('partner_members').delete().eq('user_id', person!.id)
    expect((await call(setupLink, { body: { token: joinToken(gone.link) } })).status).toBe(410)
    // The membership check refused it: the link itself was still there.
    expect((await admin.from('partner_setup_links').select('user_id').eq('user_id', person!.id)).data).toHaveLength(1)
  })

  it('tells someone already set up to sign in, and retires the link', async () => {
    const company = await makeCompany()
    const staff = await makeUser({ staff: true })
    const { email, link } = await inviteNew(company.id, staff.token)
    const { data: person } = await admin.from('user_profiles').select('id').eq('email', email).single()
    // Set up some other way (for example a password reset), so the link is still stored.
    await admin.from('user_profiles').update({ is_onboarded: true }).eq('id', person!.id)
    const res = await call(setupLink, { body: { token: joinToken(link) } })
    expect(res.status).toBe(409)
    expect(res.body.message).toContain('Sign in')
    expect((await admin.from('partner_setup_links').select('user_id').eq('user_id', person!.id)).data).toEqual([])
  })

  it('a resend whose email fails keeps the earlier link working', async () => {
    const company = await makeCompany()
    const staff = await makeUser({ staff: true })
    const { email, link } = await inviteNew(company.id, staff.token)
    const { data: person } = await admin.from('user_profiles').select('id').eq('email', email).single()
    // With no outbox and no Postmark key, nothing can be sent.
    const outbox = process.env.EMAIL_OUTBOX_DIR
    const postmark = process.env.POSTMARK_API_KEY
    delete process.env.EMAIL_OUTBOX_DIR
    delete process.env.POSTMARK_API_KEY
    try {
      const res = await call(resend, { token: staff.token, body: { user_id: person!.id } })
      expect(res.status).toBe(503)
    } finally {
      process.env.EMAIL_OUTBOX_DIR = outbox
      if (postmark !== undefined) process.env.POSTMARK_API_KEY = postmark
    }
    expect((await call(setupLink, { body: { token: joinToken(link) } })).status).toBe(200)
  })

  it('lets a company admin invite to their own company only', async () => {
    const company = await makeCompany()
    const elsewhere = await makeCompany()
    const companyAdmin = await makeUser({ company: company.id, partnerRole: 'admin' })
    const email = `mine-${tag()}@example.test`

    // Only Haven staff add company admins.
    const asAdmin = await call(invite, { token: companyAdmin.token, body: { members: [{ email, role: 'admin' }] } })
    expect(asAdmin.status).toBe(403)

    // company_id is ignored for company admins.
    const res = await call(invite, {
      token: companyAdmin.token,
      body: { company_id: elsewhere.id, members: [{ email, role: 'member' }] },
    })
    expect(res.body.results[0].status).toBe('invited')
    const { data } = await admin
      .from('partner_members')
      .select('company_id, role, user_profiles!inner(email)')
      .eq('user_profiles.email', email)
      .single()
    expect(data).toMatchObject({ company_id: company.id, role: 'member' })
  })

  it('refuses a partner member', async () => {
    const company = await makeCompany()
    const member = await makeUser({ company: company.id })
    const res = await call(invite, { token: member.token, body: { members: [{ email: `x-${tag()}@example.test` }] } })
    expect(res.status).toBe(403)
  })
})

describe('inviting an address that already has an account', () => {
  it('a company admin is told to ask Haven, and nothing changes', async () => {
    const company = await makeCompany()
    const companyAdmin = await makeUser({ company: company.id, partnerRole: 'admin' })
    const existing = await makeUser()
    const res = await call(invite, { token: companyAdmin.token, body: { members: [{ email: existing.email }] } })
    expect(res.body.results[0]).toMatchObject({ status: 'skipped' })
    expect(emailsTo(existing.email)).toHaveLength(0)
  })

  it('staff send a join link; whoever registered the address loses it when the owner joins', async () => {
    const company = await makeCompany()
    const staff = await makeUser({ staff: true })
    // Someone registered the address and is signed in.
    const impostor = await makeUser({ name: 'Impostor' })

    const res = await call(invite, {
      token: staff.token,
      body: { company_id: company.id, members: [{ email: impostor.email, full_name: 'Real Owner' }] },
    })
    expect(res.body.results[0].status).toBe('link_sent')
    // Not a member until the link is followed.
    const before = await admin.from('partner_members').select('user_id').eq('user_id', impostor.id)
    expect(before.data).toEqual([])

    const link = linkIn(emailsTo(impostor.email).at(-1)!, '/join?token=')
    const preview = await call(accept, { body: { action: 'preview', token: joinToken(link) } })
    expect(preview.body).toMatchObject({ email: impostor.email, company_name: company.name })

    const ownerPassword = testPassword()
    const joined = await call(accept, {
      body: { action: 'accept', token: joinToken(link), password: ownerPassword, full_name: 'Real Owner' },
    })
    expect(joined.status).toBe(200)

    // The impostor's session and password no longer work.
    const { data: leaked } = await browser(impostor.token).from('partner_companies').select('id')
    expect(leaked).toEqual([])
    await expect(signIn(impostor.email, impostor.password)).rejects.toThrow()

    // The owner is in.
    const ownerToken = await signIn(impostor.email, ownerPassword)
    const { data } = await browser(ownerToken).from('partner_companies').select('id')
    expect(data).toEqual([{ id: company.id }])

    // The link works once.
    const reuse = await call(accept, { body: { action: 'preview', token: joinToken(link) } })
    expect(reuse.status).toBe(410)
  })

  it('an expired link does nothing', async () => {
    const company = await makeCompany()
    const staff = await makeUser({ staff: true })
    const existing = await makeUser()
    await call(invite, { token: staff.token, body: { company_id: company.id, members: [{ email: existing.email }] } })
    await admin.from('partner_invites').update({ expires_at: new Date(Date.now() - 1000).toISOString() }).eq('user_id', existing.id)

    const link = linkIn(emailsTo(existing.email).at(-1)!, '/join?token=')
    const res = await call(accept, {
      body: { action: 'accept', token: joinToken(link), password: testPassword(), full_name: 'X' },
    })
    expect(res.status).toBe(410)
    expect((await admin.from('partner_members').select('user_id').eq('user_id', existing.id)).data).toEqual([])
  })

  it('inviting again replaces the old link', async () => {
    const company = await makeCompany()
    const staff = await makeUser({ staff: true })
    const existing = await makeUser()
    const body = { company_id: company.id, members: [{ email: existing.email }] }
    await call(invite, { token: staff.token, body })
    await call(invite, { token: staff.token, body })
    const [first, second] = emailsTo(existing.email).map((m) => joinToken(linkIn(m, '/join?token=')))
    expect((await call(accept, { body: { action: 'preview', token: first } })).status).toBe(410)
    expect((await call(accept, { body: { action: 'preview', token: second } })).status).toBe(200)
  })

  it('a bad password is refused without using up the link', async () => {
    const company = await makeCompany()
    const staff = await makeUser({ staff: true })
    const existing = await makeUser()
    await call(invite, { token: staff.token, body: { company_id: company.id, members: [{ email: existing.email }] } })
    const token = joinToken(linkIn(emailsTo(existing.email).at(-1)!, '/join?token='))
    const weak = await call(accept, { body: { action: 'accept', token, password: 'short', full_name: 'X' } })
    expect(weak.status).toBe(400)
    expect((await call(accept, { body: { action: 'preview', token } })).status).toBe(200)
  })

  it('staff accounts and people in another company are skipped', async () => {
    const company = await makeCompany()
    const other = await makeCompany()
    const staff = await makeUser({ staff: true })
    const otherStaff = await makeUser({ staff: true })
    const taken = await makeUser({ company: other.id })
    const res = await call(invite, {
      token: staff.token,
      body: { company_id: company.id, members: [{ email: otherStaff.email }, { email: taken.email }] },
    })
    expect(res.body.results.map((r: { status: string }) => r.status)).toEqual(['skipped', 'skipped'])
  })
})

describe('managing the team', () => {
  it('company admins remove members but not admins or themselves; staff can remove admins', async () => {
    const company = await makeCompany()
    const staff = await makeUser({ staff: true })
    const companyAdmin = await makeUser({ company: company.id, partnerRole: 'admin' })
    const otherAdmin = await makeUser({ company: company.id, partnerRole: 'admin' })
    const member = await makeUser({ company: company.id })
    const outsider = await makeUser({ company: (await makeCompany()).id })

    expect((await call(remove, { token: companyAdmin.token, body: { user_id: companyAdmin.id } })).status).toBe(400)
    expect((await call(remove, { token: companyAdmin.token, body: { user_id: otherAdmin.id } })).status).toBe(403)
    expect((await call(remove, { token: companyAdmin.token, body: { user_id: outsider.id } })).status).toBe(404)
    expect((await call(remove, { token: member.token, body: { user_id: companyAdmin.id } })).status).toBe(403)
    expect((await call(remove, { token: companyAdmin.token, body: { user_id: member.id } })).status).toBe(200)
    expect((await call(remove, { token: staff.token, body: { user_id: otherAdmin.id } })).status).toBe(200)

    const { data } = await admin.from('partner_members').select('user_id').eq('company_id', company.id)
    expect(data).toEqual([{ user_id: companyAdmin.id }])
  })

  it('resends a setup link only to people who have not set up yet', async () => {
    const company = await makeCompany()
    const companyAdmin = await makeUser({ company: company.id, partnerRole: 'admin' })
    const setUp = await makeUser({ company: company.id })
    const pending = await makeUser({ company: company.id, onboarded: false })

    expect((await call(resend, { token: companyAdmin.token, body: { user_id: setUp.id } })).status).toBe(400)
    const res = await call(resend, { token: companyAdmin.token, body: { user_id: pending.id } })
    expect(res.status).toBe(200)
    // The resent link is a 7-day setup link, and it signs them in.
    await followSetupLink(linkIn(emailsTo(pending.email).at(-1)!, '/setup?token='))
  })

  it('the staff Users page resend sends a setup link only to people not yet set up', async () => {
    const company = await makeCompany()
    const staff = await makeUser({ staff: true })
    const { email } = await inviteNew(company.id, staff.token)
    const { data: person } = await admin.from('user_profiles').select('id').eq('email', email).single()

    // Not set up: a fresh 7-day setup link.
    expect((await call(staffResend, { token: staff.token, body: { userId: person!.id } })).status).toBe(200)
    expect(linkIn(emailsTo(email).at(-1)!, '/setup?token=')).toBeTruthy()

    // Set up: a sign-in link, as before.
    await admin.from('user_profiles').update({ is_onboarded: true }).eq('id', person!.id)
    expect((await call(staffResend, { token: staff.token, body: { userId: person!.id } })).status).toBe(200)
    expect(linkIn(emailsTo(email).at(-1)!, '/auth/callback')).toBeTruthy()

    // Not set up, company turned off: refused rather than sending a dead link.
    await admin.from('user_profiles').update({ is_onboarded: false }).eq('id', person!.id)
    await admin.from('partner_companies').update({ is_active: false }).eq('id', company.id)
    expect((await call(staffResend, { token: staff.token, body: { userId: person!.id } })).status).toBe(400)
  })

  it('company admins can make a member an admin, but only staff change an admin back', async () => {
    const company = await makeCompany()
    const staff = await makeUser({ staff: true })
    const companyAdmin = await makeUser({ company: company.id, partnerRole: 'admin' })
    const partner = await makeUser({ company: company.id, name: 'Paula Partner' })
    const member = await makeUser({ company: company.id })
    const outsider = await makeUser({ company: (await makeCompany()).id })
    const roleOf = async (id: string) =>
      (await admin.from('partner_members').select('role').eq('user_id', id).single()).data!.role

    const promote = await call(changeRole, { token: companyAdmin.token, body: { user_id: partner.id, role: 'admin' } })
    expect(promote.status).toBe(200)
    expect(promote.body.message).toBe('Paula Partner is now an admin')
    expect(await roleOf(partner.id)).toBe('admin')

    // The new admin sees the whole team at once.
    const { data: team } = await browser(partner.token).from('partner_members').select('user_id').eq('company_id', company.id)
    expect(team).toHaveLength(3)

    expect((await call(changeRole, { token: companyAdmin.token, body: { user_id: partner.id, role: 'member' } })).status).toBe(403)
    expect((await call(changeRole, { token: companyAdmin.token, body: { user_id: companyAdmin.id, role: 'member' } })).status).toBe(400)
    expect((await call(changeRole, { token: companyAdmin.token, body: { user_id: outsider.id, role: 'admin' } })).status).toBe(404)
    expect((await call(changeRole, { token: member.token, body: { user_id: member.id, role: 'admin' } })).status).toBe(403)
    expect((await call(changeRole, { token: companyAdmin.token, body: { user_id: member.id, role: 'owner' } })).status).toBe(400)

    expect((await call(changeRole, { token: staff.token, body: { user_id: partner.id, role: 'member' } })).status).toBe(200)
    expect(await roleOf(partner.id)).toBe('member')
    expect(await roleOf(outsider.id)).toBe('member')
    expect(await roleOf(member.id)).toBe('member')

    // Staff: someone not on any team.
    const loner = await makeUser()
    expect((await call(changeRole, { token: staff.token, body: { user_id: loner.id, role: 'admin' } })).status).toBe(404)

    // A company whose access is off can't change roles.
    await admin.from('partner_companies').update({ is_active: false }).eq('id', company.id)
    expect((await call(changeRole, { token: companyAdmin.token, body: { user_id: member.id, role: 'admin' } })).status).toBe(403)
    expect(await roleOf(member.id)).toBe('member')
  })
})
