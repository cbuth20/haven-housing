import { describe, it, expect } from 'vitest'
import { buildCompanyByAccount } from './fee-sync-map'
import {
  contactLookupQuery,
  contactName,
  matchSubmitter,
  phoneReferralChanges,
  phoneReferralRow,
  pickContact,
  soqlString,
  verifiedContact,
  type MemberForMatch,
  type SalesforceContactRecord,
  type SalesforcePartnerReferral,
} from './referral-sync-map'

const ACME = 'c-acme'
const OTHER = 'c-other'
const ACME_ACCOUNT = '001000000000001AAA'
const OTHER_ACCOUNT = '001000000000002AAA'
const companies = buildCompanyByAccount([
  { id: ACME, salesforce_account_id: ACME_ACCOUNT },
  { id: OTHER, salesforce_account_id: OTHER_ACCOUNT },
])

const sam: MemberForMatch = {
  user_id: 'u-sam',
  company_id: ACME,
  salesforce_contact_id: '003000000000001AAA',
  email: 'sam@acme.com',
  full_name: 'Sam Member',
}
const pat: MemberForMatch = {
  user_id: 'u-pat',
  company_id: ACME,
  salesforce_contact_id: null,
  email: 'Pat@Acme.com',
  full_name: null,
}
// Same email as Sam, at another company.
const twin: MemberForMatch = {
  user_id: 'u-twin',
  company_id: OTHER,
  salesforce_contact_id: '003000000000009AAA',
  email: 'sam@acme.com',
  full_name: 'Sam Elsewhere',
}
const members = [sam, pat, twin]

const phoned: SalesforcePartnerReferral = {
  Id: 'a05000000000001AAA',
  Portal_Referral_Id__c: null,
  Status__c: 'In Progress',
  Partner__c: ACME_ACCOUNT,
  Submitted_By__c: null,
  Submitted_By__r: null,
  Submitted_By_Email__c: null,
  Insured_First_Name__c: ' Lee ',
  Insured_Last_Name__c: 'Park',
  Claim_Number__c: 'CLM-9',
  Submitted_At__c: null,
  CreatedDate: '2026-12-10T15:00:00.000+0000',
}

describe('soqlString', () => {
  it('escapes quotes and backslashes', () => {
    expect(soqlString("o'neil\\x@acme.com")).toBe("'o\\'neil\\\\x@acme.com'")
  })

  it('is used for the emails in the Contact lookup', () => {
    expect(contactLookupQuery([ACME_ACCOUNT, 'bad id'], ["o'neil@acme.com"])).toContain(
      `AccountId IN ('${ACME_ACCOUNT}') AND Email IN ('o\\'neil@acme.com')`
    )
  })
})

describe('contactName', () => {
  it('splits the last word off as the last name', () => {
    expect(contactName('Mary Ann Smith', 'm@acme.com')).toEqual({ FirstName: 'Mary Ann', LastName: 'Smith' })
  })

  it('uses the email when there is no name, since LastName is required', () => {
    expect(contactName('  ', 'pat.lee@acme.com')).toEqual({ FirstName: null, LastName: 'pat.lee' })
  })
})

describe('pickContact', () => {
  const contact = (id: string, account: string, email: string): SalesforceContactRecord => ({
    Id: id,
    AccountId: account,
    Email: email,
    Partner_Portal_Role__c: null,
  })

  it('finds the Contact on the account with the email, ignoring case', () => {
    const pick = pickContact(
      [contact('003A', OTHER_ACCOUNT, 'pat@acme.com'), contact('003B', ACME_ACCOUNT, 'PAT@acme.com')],
      ACME_ACCOUNT.slice(0, 15),
      'pat@acme.com'
    )
    expect(pick).toEqual({ kind: 'found', contact: expect.objectContaining({ Id: '003B' }) })
  })

  it('picks neither when two Contacts on the account share the email', () => {
    const pick = pickContact(
      [contact('003A', ACME_ACCOUNT, 'pat@acme.com'), contact('003B', ACME_ACCOUNT, 'pat@acme.com')],
      ACME_ACCOUNT,
      'pat@acme.com'
    )
    expect(pick).toEqual({ kind: 'ambiguous', count: 2 })
  })

  it('reports none when no Contact matches', () => {
    expect(pickContact([], ACME_ACCOUNT, 'pat@acme.com')).toEqual({ kind: 'none' })
  })
})

describe('verifiedContact', () => {
  const found: SalesforceContactRecord[] = [
    { Id: '003000000000001AAA', AccountId: ACME_ACCOUNT, Email: null, Partner_Portal_Role__c: null },
    { Id: '003000000000002AAA', AccountId: OTHER_ACCOUNT, Email: null, Partner_Portal_Role__c: null },
  ]

  it('keeps a Contact that still exists on the account, matching 15 and 18 character ids', () => {
    expect(verifiedContact('003000000000001', ACME_ACCOUNT, found)?.Id).toBe('003000000000001AAA')
  })

  it('drops a Contact that was deleted or merged away', () => {
    expect(verifiedContact('003000000000003AAA', ACME_ACCOUNT, found)).toBeNull()
  })

  it('drops a Contact moved to another account', () => {
    expect(verifiedContact('003000000000002AAA', ACME_ACCOUNT, found)).toBeNull()
  })
})

describe('matchSubmitter', () => {
  it('matches by Contact first', () => {
    const record = { ...phoned, Submitted_By__c: '003000000000001', Submitted_By_Email__c: 'pat@acme.com' }
    expect(matchSubmitter(record, ACME, members)).toBe(sam)
  })

  it("falls back to the Contact's email, then the typed email", () => {
    expect(
      matchSubmitter({ ...phoned, Submitted_By__c: '003000000000077AAA', Submitted_By__r: { Email: 'pat@acme.com' } }, ACME, members)
    ).toBe(pat)
    expect(matchSubmitter({ ...phoned, Submitted_By_Email__c: ' PAT@ACME.COM ' }, ACME, members)).toBe(pat)
  })

  it('only looks within the referral’s own company', () => {
    // Sam's twin at the other company has the same email and their own Contact.
    expect(matchSubmitter({ ...phoned, Submitted_By__c: '003000000000009AAA' }, ACME, members)).toBeNull()
    expect(matchSubmitter({ ...phoned, Submitted_By_Email__c: 'sam@acme.com' }, OTHER, members)).toBe(twin)
  })

  it('names no one when Submitted By is someone not on the portal', () => {
    expect(matchSubmitter({ ...phoned, Submitted_By__r: { Email: 'staff@havenhousingsolutions.com' } }, ACME, members)).toBeNull()
  })
})

describe('phoneReferralRow', () => {
  it('maps a phoned-in referral and its submitter', () => {
    expect(phoneReferralRow({ ...phoned, Submitted_By__c: sam.salesforce_contact_id }, companies, members)).toEqual({
      company_id: ACME,
      source: 'phone',
      salesforce_referral_id: phoned.Id,
      status: 'In Progress',
      insured_first_name: 'Lee',
      insured_last_name: 'Park',
      claim_number: 'CLM-9',
      submitted_by: 'u-sam',
      submitted_by_name: 'Sam Member',
      created_at: '2026-12-10T15:00:00.000Z',
    })
  })

  it('uses the email when the matched member has no name', () => {
    const row = phoneReferralRow({ ...phoned, Submitted_By_Email__c: 'pat@acme.com' }, companies, members)
    expect(row?.submitted_by_name).toBe('Pat@Acme.com')
  })

  it('skips referrals sent from the portal and partners that are not linked', () => {
    expect(phoneReferralRow({ ...phoned, Portal_Referral_Id__c: 'b0000000-0000-4000-8000-000000000001' }, companies, members)).toBeNull()
    expect(phoneReferralRow({ ...phoned, Partner__c: '001000000000003AAA' }, companies, members)).toBeNull()
  })
})

describe('phoneReferralChanges', () => {
  const row = phoneReferralRow(phoned, companies, members)!
  const stored = { id: 'r-1', ...row, created_at: '2026-12-10T15:00:00+00:00' }

  it('writes nothing when the stored copy matches', () => {
    expect(phoneReferralChanges([row], [stored])).toEqual({ upserts: [], staleIds: [] })
  })

  it('writes a changed or new referral', () => {
    const changed = { ...row, status: 'Placed' }
    const fresh = { ...row, salesforce_referral_id: 'a05000000000002AAA' }
    expect(phoneReferralChanges([changed, fresh], [stored]).upserts).toEqual([changed, fresh])
  })

  it('removes a copy Salesforce no longer returns', () => {
    expect(phoneReferralChanges([], [stored]).staleIds).toEqual(['r-1'])
  })
})
