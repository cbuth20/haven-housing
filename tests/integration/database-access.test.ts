/**
 * What each kind of user can read and change straight from the browser
 * (anon key + their sign-in), which is everything the database rules allow.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { admin, browser, makeCompany, makeReferral, makeUser, type TestUser } from './helpers'

const REFERRAL_COLUMNS = 'id, company_id, submitted_by, status, source'

let acme: { id: string }
let other: { id: string }
let staff: TestUser
let client: TestUser
let acmeAdmin: TestUser
let acmeMember: TestUser
let acmeMember2: TestUser
let otherAdmin: TestUser
let ownReferral: { id: string }
let colleagueReferral: { id: string }
let otherReferral: { id: string }

beforeAll(async () => {
  acme = await makeCompany()
  other = await makeCompany()
  staff = await makeUser({ staff: true })
  client = await makeUser()
  acmeAdmin = await makeUser({ company: acme.id, partnerRole: 'admin' })
  acmeMember = await makeUser({ company: acme.id })
  acmeMember2 = await makeUser({ company: acme.id })
  otherAdmin = await makeUser({ company: other.id, partnerRole: 'admin' })
  ownReferral = await makeReferral({ company_id: acme.id, submitted_by: acmeMember.id })
  colleagueReferral = await makeReferral({ company_id: acme.id, submitted_by: acmeMember2.id })
  otherReferral = await makeReferral({ company_id: other.id, submitted_by: otherAdmin.id })
  const fee = await admin.from('referral_fee_payments').insert({
    company_id: acme.id,
    salesforce_id: `a0pTEST${acme.id.slice(0, 8)}`,
    amount: 100,
    payment_date: '2026-12-01',
  })
  if (fee.error) throw new Error(fee.error.message)
})

const ids = (rows: { id: string }[] | null) => (rows ?? []).map((r) => r.id)

describe('signed-out visitors', () => {
  it.each(['partner_companies', 'partner_members', 'referrals', 'referral_fee_payments', 'referral_fee_lines', 'partner_invites', 'partner_contact_lease'])(
    'cannot read %s',
    async (table) => {
      const { data, error } = await browser().from(table).select('*').limit(1)
      // Either refused outright or nothing visible.
      expect(error ? [] : data).toEqual([])
    }
  )

  it('cannot call the server-only database functions', async () => {
    const anon = browser()
    for (const [fn, args] of [
      ['auth_user_id_by_email', { lookup_email: staff.email }],
      ['revoke_user_sessions', { target: staff.id }],
      ['claim_partner_contact_lease', { holder: staff.id, seconds: 5 }],
    ] as const) {
      const { error } = await anon.rpc(fn, args)
      expect(error, fn).not.toBeNull()
    }
  })
})

describe('partner member', () => {
  it('sees only their own referrals', async () => {
    const { data } = await browser(acmeMember.token).from('referrals').select(REFERRAL_COLUMNS)
    expect(ids(data)).toEqual([ownReferral.id])
  })

  it('sees their own company but no other', async () => {
    const { data } = await browser(acmeMember.token).from('partner_companies').select('id')
    expect(ids(data)).toEqual([acme.id])
  })

  it('cannot see referral fees', async () => {
    const { data } = await browser(acmeMember.token).from('referral_fee_payments').select('id')
    expect(data).toEqual([])
  })

  it('cannot read the Salesforce error column', async () => {
    const { error } = await browser(acmeMember.token).from('referrals').select('salesforce_sync_error')
    expect(error).not.toBeNull()
  })

  it('cannot write referrals directly', async () => {
    const db = browser(acmeMember.token)
    const insert = await db.from('referrals').insert({ company_id: acme.id, insured_last_name: 'X' })
    expect(insert.error).not.toBeNull()
    await db.from('referrals').update({ status: 'Placed' }).eq('id', ownReferral.id)
    const { data } = await admin.from('referrals').select('status').eq('id', ownReferral.id).single()
    expect(data!.status).toBe('Received')
  })

  it('cannot give themselves admin rights or change their profile', async () => {
    const db = browser(acmeMember.token)
    await db.from('partner_members').update({ role: 'admin' }).eq('user_id', acmeMember.id)
    await db.from('user_profiles').update({ role: 'admin', email: 'x@example.test' }).eq('id', acmeMember.id)
    const { data: m } = await admin.from('partner_members').select('role').eq('user_id', acmeMember.id).single()
    const { data: p } = await admin.from('user_profiles').select('role, email').eq('id', acmeMember.id).single()
    expect(m!.role).toBe('member')
    expect(p).toEqual({ role: 'client', email: acmeMember.email })
  })
})

describe('partner admin', () => {
  it('sees every referral of their company and none of another', async () => {
    const { data } = await browser(acmeAdmin.token).from('referrals').select(REFERRAL_COLUMNS)
    expect(ids(data).sort()).toEqual([ownReferral.id, colleagueReferral.id].sort())
  })

  it('sees their company fees', async () => {
    const { data } = await browser(acmeAdmin.token).from('referral_fee_payments').select('company_id')
    expect(data).toEqual([{ company_id: acme.id }])
  })

  it('sees their team profiles but not other people', async () => {
    const { data } = await browser(acmeAdmin.token).from('user_profiles').select('id')
    const seen = ids(data)
    expect(seen).toEqual(expect.arrayContaining([acmeAdmin.id, acmeMember.id, acmeMember2.id]))
    expect(seen).not.toContain(otherAdmin.id)
    expect(seen).not.toContain(client.id)
  })

  it('loses access when the company is turned off', async () => {
    const off = await makeCompany()
    const offAdmin = await makeUser({ company: off.id, partnerRole: 'admin' })
    await makeReferral({ company_id: off.id, submitted_by: offAdmin.id })
    await admin.from('partner_companies').update({ is_active: false }).eq('id', off.id)
    const { data } = await browser(offAdmin.token).from('referrals').select(REFERRAL_COLUMNS)
    expect(data).toEqual([])
  })
})

describe('website account with no company', () => {
  it('sees no partner data', async () => {
    const db = browser(client.token)
    for (const table of ['partner_companies', 'partner_members', 'referrals', 'referral_fee_payments']) {
      const { data } = await db.from(table).select(table === 'partner_members' ? 'user_id' : 'id')
      expect(data, table).toEqual([])
    }
  })

  it('cannot create or delete profiles', async () => {
    const db = browser(client.token)
    const insert = await db.from('user_profiles').insert({ id: crypto.randomUUID(), email: 'x@example.test', role: 'admin' })
    expect(insert.error).not.toBeNull()
    await db.from('user_profiles').delete().eq('id', client.id)
    const { data } = await admin.from('user_profiles').select('id').eq('id', client.id)
    expect(data).toHaveLength(1)
  })
})

describe('Haven staff', () => {
  it('see every company and referral', async () => {
    const db = browser(staff.token)
    const { data: companies } = await db.from('partner_companies').select('id')
    const { data: referrals } = await db.from('referrals').select(REFERRAL_COLUMNS)
    expect(ids(companies)).toEqual(expect.arrayContaining([acme.id, other.id]))
    expect(ids(referrals)).toEqual(expect.arrayContaining([ownReferral.id, otherReferral.id]))
  })
})

describe('signed-out sessions', () => {
  it('lose partner access as soon as the session is gone', async () => {
    const before = await browser(acmeAdmin.token).from('referrals').select('id')
    expect(before.data!.length).toBeGreaterThan(0)
    await admin.rpc('revoke_user_sessions', { target: acmeAdmin.id })
    const after = await browser(acmeAdmin.token).from('referrals').select('id')
    expect(after.data).toEqual([])
  })
})
