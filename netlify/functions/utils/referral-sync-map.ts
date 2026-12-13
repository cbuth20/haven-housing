/**
 * Links portal members to Salesforce Contacts and maps the Referral records
 * Haven's team enters in Salesforce (phoned in) to portal rows.
 *
 * Kept free of database and network imports so it can be unit tested.
 */

import { salesforceIdKey, soqlIdList, type CompanyByAccount } from './fee-sync-map'

/** Partner_Portal_Role__c values on Contact. */
export const CONTACT_ROLE: Record<string, string> = { admin: 'Admin', member: 'Member' }

/** Salesforce Contact name fields: FirstName holds 40 characters, LastName 80. */
const FIRST_NAME_MAX = 40
const LAST_NAME_MAX = 80

/** A value quoted for a SOQL string literal. */
export function soqlString(value: string): string {
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
}

export function normalizeEmail(email: string | null | undefined): string {
  return (email ?? '').trim().toLowerCase()
}

/**
 * Contact name fields from the member's full name. LastName is required, so
 * a member without a name gets the part of their email before the @.
 */
export function contactName(
  fullName: string | null,
  email: string
): { FirstName: string | null; LastName: string } {
  const parts = (fullName ?? '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) {
    return { FirstName: null, LastName: email.split('@')[0].slice(0, LAST_NAME_MAX) || 'Unknown' }
  }
  if (parts.length === 1) return { FirstName: null, LastName: parts[0].slice(0, LAST_NAME_MAX) }
  return {
    FirstName: parts.slice(0, -1).join(' ').slice(0, FIRST_NAME_MAX),
    LastName: parts[parts.length - 1].slice(0, LAST_NAME_MAX),
  }
}

export function contactLookupQuery(accountIds: string[], emails: string[]): string {
  return (
    'SELECT Id, AccountId, Email, Partner_Portal_Role__c FROM Contact ' +
    `WHERE AccountId IN (${soqlIdList(accountIds)}) ` +
    `AND Email IN (${emails.map(soqlString).join(', ')})`
  )
}

/** The linked Contacts that still exist, with their account and role. */
export function contactVerifyQuery(contactIds: string[]): string {
  return (
    'SELECT Id, AccountId, Email, Partner_Portal_Role__c FROM Contact ' +
    `WHERE Id IN (${soqlIdList(contactIds)})`
  )
}

export interface SalesforceContactRecord {
  Id: string
  AccountId: string | null
  Email: string | null
  Partner_Portal_Role__c: string | null
}

export type ContactPick =
  | { kind: 'found'; contact: SalesforceContactRecord }
  | { kind: 'none' }
  /** Several Contacts on the account share the email; someone at Haven should merge them. */
  | { kind: 'ambiguous'; count: number }

/**
 * The member's existing Contact on the account, matched by email. With
 * several, none is picked: a guess could attach the member to the wrong
 * record, and creating another would add a third.
 */
export function pickContact(
  contacts: SalesforceContactRecord[],
  accountId: string,
  email: string
): ContactPick {
  const account = salesforceIdKey(accountId)
  const wanted = normalizeEmail(email)
  const matches = contacts.filter(
    (c) =>
      c.AccountId && salesforceIdKey(c.AccountId) === account && normalizeEmail(c.Email) === wanted
  )
  if (matches.length === 1) return { kind: 'found', contact: matches[0] }
  if (matches.length === 0) return { kind: 'none' }
  return { kind: 'ambiguous', count: matches.length }
}

/**
 * Whether a linked Contact can stay linked: it still exists and is still on
 * the company's account. Null when it must be found again by email.
 */
export function verifiedContact(
  contactId: string,
  accountId: string,
  found: SalesforceContactRecord[]
): SalesforceContactRecord | null {
  const contact = found.find((c) => salesforceIdKey(c.Id) === salesforceIdKey(contactId))
  if (!contact?.AccountId) return null
  return salesforceIdKey(contact.AccountId) === salesforceIdKey(accountId) ? contact : null
}

/**
 * Every referral for the linked partner accounts, however it was entered.
 * Insured contact details, the loss address and notes are not read: a
 * phoned-in referral's notes are written by Haven's team, for Haven's team.
 */
export function referralsQuery(accountIds: string[]): string {
  return (
    'SELECT Id, Portal_Referral_Id__c, Status__c, Partner__c, Submitted_By__c, ' +
    'Submitted_By__r.Email, Submitted_By_Email__c, Insured_First_Name__c, ' +
    'Insured_Last_Name__c, Claim_Number__c, Submitted_At__c, CreatedDate FROM Referral__c ' +
    `WHERE Partner__c IN (${soqlIdList(accountIds)})`
  )
}

export interface SalesforcePartnerReferral {
  Id: string
  Portal_Referral_Id__c: string | null
  Status__c: string | null
  Partner__c: string | null
  Submitted_By__c: string | null
  Submitted_By__r: { Email: string | null } | null
  Submitted_By_Email__c: string | null
  Insured_First_Name__c: string | null
  Insured_Last_Name__c: string | null
  Claim_Number__c: string | null
  Submitted_At__c: string | null
  CreatedDate: string
}

export interface MemberForMatch {
  user_id: string
  company_id: string
  salesforce_contact_id: string | null
  email: string
  full_name: string | null
}

/**
 * The portal member Haven's team chose as Submitted By, looked for only among
 * the referral's own company, so a wrong pick can never show a referral to
 * someone at another company. By Contact first, then the Contact's email,
 * then the typed Submitted By Email.
 */
export function matchSubmitter(
  record: SalesforcePartnerReferral,
  companyId: string,
  members: MemberForMatch[]
): MemberForMatch | null {
  const team = members.filter((m) => m.company_id === companyId)

  if (record.Submitted_By__c) {
    const key = salesforceIdKey(record.Submitted_By__c)
    const byContact = team.find(
      (m) => m.salesforce_contact_id && salesforceIdKey(m.salesforce_contact_id) === key
    )
    if (byContact) return byContact
  }

  for (const email of [record.Submitted_By__r?.Email, record.Submitted_By_Email__c]) {
    const wanted = normalizeEmail(email)
    if (!wanted) continue
    const byEmail = team.find((m) => normalizeEmail(m.email) === wanted)
    if (byEmail) return byEmail
  }

  return null
}

export interface PhoneReferralRow {
  company_id: string
  source: 'phone'
  salesforce_referral_id: string
  status: string
  insured_first_name: string | null
  insured_last_name: string | null
  claim_number: string | null
  submitted_by: string | null
  submitted_by_name: string | null
  created_at: string
}

/**
 * The portal row for a referral Haven's team entered. Null for one the portal
 * sent (it has a Portal_Referral_Id__c) or whose partner isn't linked.
 */
export function phoneReferralRow(
  record: SalesforcePartnerReferral,
  companies: CompanyByAccount,
  members: MemberForMatch[]
): PhoneReferralRow | null {
  if (record.Portal_Referral_Id__c || !record.Partner__c) return null
  const companyId = companies.get(salesforceIdKey(record.Partner__c))
  if (!companyId) return null

  const submitter = matchSubmitter(record, companyId, members)
  return {
    company_id: companyId,
    source: 'phone',
    salesforce_referral_id: record.Id,
    status: record.Status__c ?? 'Received',
    insured_first_name: record.Insured_First_Name__c?.trim() || null,
    insured_last_name: record.Insured_Last_Name__c?.trim() || null,
    claim_number: record.Claim_Number__c?.trim() || null,
    submitted_by: submitter?.user_id ?? null,
    submitted_by_name: submitter ? submitter.full_name?.trim() || submitter.email : null,
    created_at: new Date(record.Submitted_At__c ?? record.CreatedDate).toISOString(),
  }
}

const COMPARED_FIELDS = [
  'company_id',
  'status',
  'insured_first_name',
  'insured_last_name',
  'claim_number',
  'submitted_by',
  'submitted_by_name',
  'created_at',
] as const

export type StoredPhoneReferral = { id: string } & Pick<PhoneReferralRow, (typeof COMPARED_FIELDS)[number] | 'salesforce_referral_id'>

/**
 * What to write: rows that are new or differ from the stored copy, and the
 * stored rows Salesforce no longer returns (deleted there, or moved to a
 * partner that isn't linked).
 */
export function phoneReferralChanges(
  rows: PhoneReferralRow[],
  stored: StoredPhoneReferral[]
): { upserts: PhoneReferralRow[]; staleIds: string[] } {
  const byId = new Map(stored.map((s) => [s.salesforce_referral_id, s]))
  const same = (a: unknown, b: unknown, field: string) =>
    field === 'created_at'
      ? new Date(a as string).getTime() === new Date(b as string).getTime()
      : (a ?? null) === (b ?? null)

  const upserts = rows.filter((row) => {
    const current = byId.get(row.salesforce_referral_id)
    return !current || COMPARED_FIELDS.some((f) => !same(row[f], current[f], f))
  })

  const live = new Set(rows.map((r) => r.salesforce_referral_id))
  const staleIds = stored.filter((s) => !live.has(s.salesforce_referral_id)).map((s) => s.id)
  return { upserts, staleIds }
}
