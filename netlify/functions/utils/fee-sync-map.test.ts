import { describe, it, expect } from 'vitest'
import {
  buildCompanyByAccount,
  linesQuery,
  mapLine,
  mapPayment,
  mapProgram,
  paymentsQuery,
  programsQuery,
  referralStatusChanges,
  soqlIdList,
  staleIds,
  type LineContext,
  type SalesforceLineRecord,
} from './fee-sync-map'

const ACCOUNT_18 = '001000000000001AAA'
const ACCOUNT_15 = '001000000000001'
const COMPANY = 'c0000000-0000-4000-8000-000000000001'
const REFERRAL = '11111111-2222-4333-8444-555555555555'
const NOW = '2026-12-08T12:00:00.000Z'

const companies = buildCompanyByAccount([{ id: COMPANY, salesforce_account_id: ACCOUNT_15 }])

const line: SalesforceLineRecord = {
  Id: 'a01000000000001AAA',
  Partner__c: ACCOUNT_18,
  Referral__c: 'a02000000000001AAA',
  Referral__r: {
    Portal_Referral_Id__c: REFERRAL,
    Insured_Name__c: 'Jane Doe',
    Claim_Number__c: 'CLM-1001',
  },
  Placement_Key__c: '500000000000001AAA',
  Type__c: 'Recurring',
  Status__c: 'Open',
  Earned_Month__c: '2027-01-01',
  Period_Start__c: '2027-01-15',
  Period_End__c: '2027-01-31',
  Days__c: 17,
  Rate__c: 300,
  Amount__c: 170,
  Paid_Date__c: null,
  Rebate_Payment__c: null,
  Void_Reason__c: null,
}

const context: LineContext = {
  companies,
  referralCompany: new Map([[REFERRAL, COMPANY]]),
  referralBySalesforceId: new Map(),
  paymentBySalesforceId: new Map([['a03000000000001AAA', 'p-1']]),
  syncedAt: NOW,
}

describe('soqlIdList', () => {
  it('quotes ids and drops anything that is not a Salesforce id', () => {
    expect(soqlIdList([ACCOUNT_18, "x') OR Name != ('", '', ACCOUNT_15])).toBe(
      `'${ACCOUNT_18}', '${ACCOUNT_15}'`
    )
  })

  it('is used by the fee line query', () => {
    expect(linesQuery([ACCOUNT_18])).toContain(`WHERE Partner__c IN ('${ACCOUNT_18}')`)
  })
})

describe('paymentsQuery', () => {
  it('reads only confirmed payouts for the linked accounts', () => {
    const soql = paymentsQuery([ACCOUNT_18])
    expect(soql).toContain(`WHERE Partner__c IN ('${ACCOUNT_18}') AND Status__c = 'Paid'`)
  })
})

describe('buildCompanyByAccount', () => {
  it('skips companies with no or a malformed account id', () => {
    const map = buildCompanyByAccount([
      { id: 'a', salesforce_account_id: null },
      { id: 'b', salesforce_account_id: 'not an id' },
      { id: 'c', salesforce_account_id: ACCOUNT_18 },
    ])
    expect([...map.values()]).toEqual(['c'])
  })
})

describe('mapPayment', () => {
  const payment = {
    Id: 'a03000000000001AAA',
    Partner__c: ACCOUNT_18,
    Payment_Date__c: '2027-02-05',
    Period__c: '2027-01-01',
    Amount__c: 470,
    Reference__c: 'ACH 1182',
    Lines_Total__c: 470,
    Lines_Paid__c: 2,
  }

  it('matches an 18 character account to a company stored with 15 characters', () => {
    expect(mapPayment(payment, companies, NOW)).toEqual({
      company_id: COMPANY,
      salesforce_id: 'a03000000000001AAA',
      payment_date: '2027-02-05',
      month_covered: '2027-01-01',
      amount: 470,
      reference: 'ACH 1182',
      lines_total: 470,
      lines_paid: 2,
      synced_at: NOW,
    })
  })

  it('skips a payment for an account that is not a portal company', () => {
    expect(mapPayment({ ...payment, Partner__c: '001000000000999AAA' }, companies, NOW)).toBeNull()
  })
})

describe('mapLine', () => {
  it('maps a recurring line and links it to the portal referral', () => {
    expect(mapLine(line, context)).toEqual({
      company_id: COMPANY,
      salesforce_id: 'a01000000000001AAA',
      referral_id: REFERRAL,
      salesforce_placement_id: '500000000000001AAA',
      insured_name: 'Jane Doe',
      claim_number: 'CLM-1001',
      fee_type: 'Recurring',
      status: 'Open',
      earned_month: '2027-01-01',
      period_start: '2027-01-15',
      period_end: '2027-01-31',
      days: 17,
      rate: 300,
      amount: 170,
      paid_date: null,
      payment_id: null,
      void_reason: null,
      synced_at: NOW,
    })
  })

  it('links a paid line to its payment row', () => {
    const row = mapLine(
      { ...line, Status__c: 'Paid', Paid_Date__c: '2027-02-05', Rebate_Payment__c: 'a03000000000001AAA' },
      context
    )
    expect(row?.payment_id).toBe('p-1')
    expect(row?.paid_date).toBe('2027-02-05')
  })

  it('keeps the reason a line was voided, and drops one left on a reopened line', () => {
    const reason = { Void_Reason__c: 'Lease ended early' }
    expect(mapLine({ ...line, ...reason, Status__c: 'Void' }, context)?.void_reason).toBe('Lease ended early')
    expect(mapLine({ ...line, ...reason, Status__c: 'Open' }, context)?.void_reason).toBeNull()
    expect(mapLine({ ...line, Status__c: 'Void' }, context)?.void_reason).toBeNull()
  })

  it('keeps a phoned-in referral, which has no Referral record', () => {
    const row = mapLine({ ...line, Referral__c: null, Referral__r: null }, context)
    expect(row?.referral_id).toBeNull()
    expect(row?.insured_name).toBeNull()
    expect(row?.claim_number).toBeNull()
  })

  it('links a phoned-in referral copied here by its Salesforce id', () => {
    const phoned = 'b0000000-0000-4000-8000-000000000099'
    const row = mapLine(
      {
        ...line,
        Referral__c: 'a05000000000009AAA',
        Referral__r: { Portal_Referral_Id__c: null, Insured_Name__c: 'Pat Lee', Claim_Number__c: null },
      },
      {
        ...context,
        referralCompany: new Map([[phoned, COMPANY]]),
        referralBySalesforceId: new Map([['a05000000000009', phoned]]),
      }
    )
    expect(row?.referral_id).toBe(phoned)
  })

  it('does not link a referral that belongs to another company', () => {
    const row = mapLine(line, { ...context, referralCompany: new Map([[REFERRAL, 'other']]) })
    expect(row?.referral_id).toBeNull()
  })

  it('skips a line for an account that is not a portal company', () => {
    expect(mapLine({ ...line, Partner__c: null }, context)).toBeNull()
  })
})

describe('referralStatusChanges', () => {
  const record = (id: string, portalId: string | null, status: string, partner: string | null = ACCOUNT_18) => ({
    Id: id,
    Portal_Referral_Id__c: portalId,
    Status__c: status,
    Partner__c: partner,
  })

  it('returns only portal referrals whose status changed', () => {
    const changes = referralStatusChanges(
      [
        record('a02000000000001AAA', 'r1', 'Placed'),
        record('a02000000000002AAA', 'r2', 'Received'),
        record('a02000000000003AAA', 'unknown', 'Placed'),
        record('a02000000000004AAA', null, 'Placed'),
      ],
      [
        { id: 'r1', status: 'Received', company_id: COMPANY },
        { id: 'r2', status: 'Received', company_id: COMPANY },
      ]
    )
    expect(changes).toEqual([
      { id: 'r1', status: 'Placed', salesforce_referral_id: 'a02000000000001AAA' },
    ])
  })

  it("ignores a record whose partner isn't the referral's company", () => {
    const accounts = new Map([[COMPANY, ACCOUNT_15]])
    const local = [{ id: 'r1', status: 'Received', company_id: COMPANY }]
    expect(
      referralStatusChanges([record('a02000000000009AAA', 'r1', 'Placed', '001000000000002AAA')], local, accounts)
    ).toEqual([])
    // 15 and 18 character forms of the same account match.
    expect(referralStatusChanges([record('a02000000000001AAA', 'r1', 'Placed')], local, accounts)).toHaveLength(1)
  })
})

describe('staleIds', () => {
  it('returns stored rows that Salesforce no longer has', () => {
    expect(
      staleIds(
        [
          { id: '1', salesforce_id: 'A' },
          { id: '2', salesforce_id: 'B' },
        ],
        ['A']
      )
    ).toEqual(['2'])
  })
})

describe('programs', () => {
  it('reads the program of linked accounts only', () => {
    expect(programsQuery([ACCOUNT_18, "x' OR Id != null"])).toBe(
      `SELECT Id, Rebate_Type__c, Rebate_Amount__c FROM Account WHERE Id IN ('${ACCOUNT_18}')`
    )
  })

  it('maps an account to its company, by either id form', () => {
    expect(mapProgram({ Id: ACCOUNT_18, Rebate_Type__c: 'Recurring', Rebate_Amount__c: 200 }, companies, NOW)).toEqual({
      company_id: COMPANY,
      fee_type: 'Recurring',
      amount: 200,
      synced_at: NOW,
    })
    expect(mapProgram({ Id: '001000000000999AAA', Rebate_Type__c: 'One-Time', Rebate_Amount__c: 1 }, companies, NOW)).toBeNull()
  })

  it('stores a blank type as none', () => {
    expect(mapProgram({ Id: ACCOUNT_18, Rebate_Type__c: ' ', Rebate_Amount__c: null }, companies, NOW)?.fee_type).toBeNull()
  })
})
