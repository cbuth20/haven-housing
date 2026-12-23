/**
 * Referral submission and the Salesforce sync, against the in-memory org.
 * Each test links its company to a fresh fake Account id, so the other
 * companies in the database never match its records.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { randomBytes } from 'crypto'
import { handler as createReferral } from '../../netlify/functions/partner-referrals-create'
import { handler as updateCompany } from '../../netlify/functions/partner-companies-update'
import { runPartnerSync } from '../../netlify/functions/utils/partner-sync'
import { admin, browser, call, makeCompany, makeReferral, makeUser, type TestUser } from './helpers'
import { installFakeSalesforce, type FakeSalesforce } from './fake-salesforce'

let org: FakeSalesforce
beforeEach(() => {
  org = installFakeSalesforce()
})
afterEach(() => org.restore())

/** A made-up Account id, unique in its first 15 characters. */
/** A made-up record id for this run (rows from earlier runs stay in the database). */
function recordId(prefix: string): string {
  return `${prefix}${randomBytes(6).toString('hex').toUpperCase()}AAA`
}

function accountId(): string {
  return `001${randomBytes(6).toString('hex').toUpperCase()}AAA`
}

async function linkedCompany() {
  const account = accountId()
  const company = await makeCompany({ salesforceAccountId: account })
  const companyAdmin = await makeUser({ company: company.id, partnerRole: 'admin', name: 'Ada Admin' })
  const member = await makeUser({ company: company.id, name: 'Max Member' })
  return { account, company, companyAdmin, member }
}

async function referralRow(id: string) {
  const { data } = await admin.from('referrals').select('*').eq('id', id).single()
  return data!
}

describe('submitting a referral', () => {
  it('saves it, sends it to Salesforce with the submitter, and links their Contact', async () => {
    const { account, company, member } = await linkedCompany()
    const res = await call(createReferral, {
      token: member.token,
      body: { insured_first_name: 'Ivy', insured_last_name: 'Insured', claim_number: 'CLM-1' },
    })
    expect(res.status).toBe(201)
    expect(res.body.synced).toBe(true)

    const row = await referralRow(res.body.referral.id)
    expect(row.salesforce_sync_error).toBeNull()
    expect(row).toMatchObject({ company_id: company.id, submitted_by: member.id, submitted_by_name: 'Max Member', source: 'portal' })
    expect(row.salesforce_referral_id).toBeTruthy()

    const [sent] = org.all('Referral__c')
    expect(sent).toMatchObject({ Portal_Referral_Id__c: row.id, Partner__c: account, Insured_Last_Name__c: 'Insured' })
    const [contact] = org.all('Contact')
    expect(contact).toMatchObject({ AccountId: account, Email: member.email, Partner_Portal_Role__c: 'Member' })
    expect(sent.Submitted_By__c).toBe(contact.Id)
  })

  it('still sends the referral when Salesforce refuses the Contact', async () => {
    const { member } = await linkedCompany()
    org.failNext('upsertByExternalId', 'INVALID_CROSS_REFERENCE_KEY: Submitted_By__c')
    const res = await call(createReferral, { token: member.token, body: { insured_last_name: 'Retry' } })
    expect(res.status).toBe(201)
    const [sent] = org.all('Referral__c')
    expect(sent.Insured_Last_Name__c).toBe('Retry')
    expect(sent.Submitted_By__c ?? null).toBeNull()
  })

  it('refuses an empty referral', async () => {
    const { member } = await linkedCompany()
    const res = await call(createReferral, { token: member.token, body: {} })
    expect(res.status).toBe(400)
  })

  it('saves without sending when the company is not linked to Salesforce yet', async () => {
    const company = await makeCompany()
    const member = await makeUser({ company: company.id })
    const res = await call(createReferral, { token: member.token, body: { insured_last_name: 'Later' } })
    expect(res.status).toBe(201)
    expect(res.body.synced).toBe(false)
    expect(org.all('Referral__c')).toHaveLength(0)
  })
})

describe('the partner sync', () => {
  it("copies each partner's referral fee program, visible to staff and the company's admins only", async () => {
    const { account, company, companyAdmin, member } = await linkedCompany()
    const other = await linkedCompany()
    const staff = await makeUser({ staff: true })
    org.add('Account', { Id: account, Rebate_Type__c: 'Recurring', Rebate_Amount__c: 300 })
    org.add('Account', { Id: other.account, Rebate_Type__c: 'One-Time', Rebate_Amount__c: 200 })

    const result = await runPartnerSync(25_000)
    expect(result.errors).toEqual([])
    const { data: stored } = await admin.from('partner_fee_programs').select('fee_type, amount').eq('company_id', company.id).single()
    expect(stored).toEqual({ fee_type: 'Recurring', amount: 300 })

    const read = async (token: string) =>
      (await browser(token).from('partner_fee_programs').select('company_id, fee_type').in('company_id', [company.id, other.company.id])).data
    expect(await read(companyAdmin.token)).toEqual([{ company_id: company.id, fee_type: 'Recurring' }])
    expect(await read(member.token)).toEqual([])
    expect(await read(staff.token)).toHaveLength(2)

    // Changed in Salesforce: the portal follows. Unlinked: the copy goes.
    org.find('Account', account)!.Rebate_Type__c = 'One-Time'
    await admin.from('partner_companies').update({ salesforce_account_id: null }).eq('id', other.company.id)
    await runPartnerSync(25_000)
    expect((await read(staff.token))).toEqual([{ company_id: company.id, fee_type: 'One-Time' }])

    // Linked to a different account: the old account's program isn't shown against it.
    const relink = await call(updateCompany, { token: staff.token, body: { id: company.id, salesforce_account_id: accountId() } })
    expect(relink.status).toBe(200)
    expect(await read(staff.token)).toEqual([])
  })

  it('updates statuses, but only from records on the referral’s own partner', async () => {
    const { account, company, member } = await linkedCompany()
    const oursId = recordId('a0t')
    const theirsId = recordId('a0t')
    const ours = await makeReferral({ company_id: company.id, submitted_by: member.id, salesforce_referral_id: oursId, salesforce_synced_at: new Date().toISOString() })
    const hijack = await makeReferral({ company_id: company.id, submitted_by: member.id, salesforce_referral_id: theirsId, salesforce_synced_at: new Date().toISOString() })
    org.add('Referral__c', { Id: oursId, Portal_Referral_Id__c: ours.id, Status__c: 'Placed', Partner__c: account })
    org.add('Referral__c', { Id: theirsId, Portal_Referral_Id__c: hijack.id, Status__c: 'Closed', Partner__c: accountId() })

    const result = await runPartnerSync(25_000)
    expect(result.configured).toBe(true)
    expect((await referralRow(ours.id)).status).toBe('Placed')
    expect((await referralRow(hijack.id)).status).toBe('Received')
  })

  it('imports phoned-in referrals and shows each only to the right people', async () => {
    const { account, company, companyAdmin, member } = await linkedCompany()
    const colleague = await makeUser({ company: company.id })
    org.add('Referral__c', {
      Portal_Referral_Id__c: null, Status__c: 'Received', Partner__c: account,
      Submitted_By__c: null, Submitted_By__r: { Email: member.email },
      Insured_First_Name__c: 'Phoned', Insured_Last_Name__c: 'ByMember', CreatedDate: '2026-12-12T15:00:00.000+0000',
    })
    org.add('Referral__c', {
      Portal_Referral_Id__c: null, Status__c: 'Received', Partner__c: account,
      Submitted_By__c: null, Submitted_By__r: { Email: 'staffer@havenhousingsolutions.com' },
      Insured_First_Name__c: 'Phoned', Insured_Last_Name__c: 'ByStaff', CreatedDate: '2026-12-12T16:00:00.000+0000',
    })

    const result = await runPartnerSync(25_000)
    expect(result.errors).toEqual([])

    const { data: rows } = await admin.from('referrals').select('insured_last_name, source, submitted_by, submitted_by_name').eq('company_id', company.id).order('insured_last_name')
    expect(rows).toEqual([
      { insured_last_name: 'ByMember', source: 'phone', submitted_by: member.id, submitted_by_name: expect.any(String) },
      { insured_last_name: 'ByStaff', source: 'phone', submitted_by: null, submitted_by_name: null },
    ])

    const seenBy = async (user: TestUser) =>
      ((await browser(user.token).from('referrals').select('insured_last_name').eq('company_id', company.id)).data ?? [])
        .map((r) => r.insured_last_name).sort()
    expect(await seenBy(companyAdmin)).toEqual(['ByMember', 'ByStaff'])
    expect(await seenBy(member)).toEqual(['ByMember'])
    expect(await seenBy(colleague)).toEqual([])
  })

  it('never lets a phoned-in record take over a portal referral', async () => {
    const { account, company, member } = await linkedCompany()
    const clashId = recordId('a0t')
    const portal = await makeReferral({ company_id: company.id, submitted_by: member.id, salesforce_referral_id: clashId, salesforce_synced_at: new Date().toISOString(), insured_last_name: 'Portal' })
    // Someone cleared the Portal Referral Id in Salesforce.
    org.add('Referral__c', { Id: clashId, Portal_Referral_Id__c: null, Status__c: 'Placed', Partner__c: account, Insured_Last_Name__c: 'Changed' })

    const result = await runPartnerSync(25_000)
    expect(result.errors.join(' ')).toContain(clashId)
    expect(await referralRow(portal.id)).toMatchObject({ source: 'portal', insured_last_name: 'Portal' })
  })

  it('links members to Contacts: reuses one with their email, creates the rest, keeps roles in step', async () => {
    const { account, companyAdmin, member } = await linkedCompany()
    const existing = org.add('Contact', { AccountId: account, Email: member.email.toUpperCase(), Partner_Portal_Role__c: null })

    await runPartnerSync(25_000)

    const { data } = await admin.from('partner_members').select('user_id, salesforce_contact_id').in('user_id', [member.id, companyAdmin.id])
    const contactOf = new Map(data!.map((r) => [r.user_id, r.salesforce_contact_id]))
    expect(contactOf.get(member.id)).toBe(existing.Id)
    expect(org.find('Contact', existing.Id)!.Partner_Portal_Role__c).toBe('Member')
    const created = org.find('Contact', contactOf.get(companyAdmin.id)!)!
    expect(created).toMatchObject({ AccountId: account, Email: companyAdmin.email, Partner_Portal_Role__c: 'Admin' })

    // A second run changes nothing.
    const before = org.all('Contact').length
    await runPartnerSync(25_000)
    expect(org.all('Contact')).toHaveLength(before)
  })

  it('skips Contact linking while another run holds the lock', async () => {
    await linkedCompany()
    await admin.rpc('claim_partner_contact_lease', { holder: crypto.randomUUID(), seconds: 60 })
    try {
      const result = await runPartnerSync(25_000)
      expect(result.errors.join(' ')).toContain('another run was linking Contacts')
      expect(org.calls.filter((c) => c.method === 'createRecord')).toHaveLength(0)
    } finally {
      await admin.from('partner_contact_lease').delete().neq('holder', '00000000-0000-0000-0000-000000000000')
    }
  })

  it('imports paid payouts and fee lines for company admins only', async () => {
    const { account, company, companyAdmin, member } = await linkedCompany()
    const feeId = recordId('a0t')
    const referral = await makeReferral({ company_id: company.id, submitted_by: member.id, salesforce_referral_id: feeId, salesforce_synced_at: new Date().toISOString() })
    const payment = org.add('Rebate_Payment__c', {
      Partner__c: account, Status__c: 'Paid', Payment_Date__c: '2027-02-05', Period__c: '2027-01-01',
      Amount__c: 170, Reference__c: 'ACH 1', Lines_Total__c: 170, Lines_Paid__c: 1,
    })
    org.add('Rebate__c', {
      Partner__c: account, Referral__c: feeId,
      Referral__r: { Portal_Referral_Id__c: referral.id, Insured_Name__c: 'Ivy Insured', Claim_Number__c: 'CLM-9' },
      Placement_Key__c: '500000000000009AAA', Type__c: 'Recurring', Status__c: 'Paid', Earned_Month__c: '2027-01-01',
      Period_Start__c: '2027-01-15', Period_End__c: '2027-01-31', Days__c: 17, Rate__c: 300, Amount__c: 170,
      Paid_Date__c: '2027-02-05', Rebate_Payment__c: payment.Id,
    })
    org.add('Rebate__c', {
      Partner__c: account, Placement_Key__c: '500000000000009AAA', Type__c: 'Recurring', Status__c: 'Void',
      Void_Reason__c: 'Lease ended early', Earned_Month__c: '2027-02-01', Amount__c: 300,
    })
    org.add('Rebate_Payment__c', { Partner__c: account, Status__c: 'Draft', Amount__c: 999 })

    const result = await runPartnerSync(25_000)
    expect(result.errors).toEqual([])

    const { data: payments } = await browser(companyAdmin.token).from('referral_fee_payments').select('amount').eq('company_id', company.id)
    const { data: lines } = await browser(companyAdmin.token).from('referral_fee_lines').select('amount, status, referral_id, void_reason').eq('company_id', company.id).order('earned_month')
    expect(payments).toEqual([{ amount: 170 }])
    expect(lines).toEqual([
      { amount: 170, status: 'Paid', referral_id: referral.id, void_reason: null },
      { amount: 300, status: 'Void', referral_id: null, void_reason: 'Lease ended early' },
    ])

    const { data: memberSees } = await browser(member.token).from('referral_fee_lines').select('id').eq('company_id', company.id)
    expect(memberSees).toEqual([])
  })
})
