/**
 * Maps Salesforce Referral, Rebate and Rebate Payment records to portal rows.
 *
 * Salesforce calls these "rebates"; the portal calls them "referral fees".
 * Kept free of database and network imports so it can be unit tested.
 */

/** A 15 or 18 character Salesforce record id. */
const SALESFORCE_ID = /^[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?$/

export function isSalesforceId(value: unknown): value is string {
  return typeof value === 'string' && SALESFORCE_ID.test(value)
}

/**
 * The first 15 characters identify a record. Salesforce returns 18 character
 * ids, but an admin may have pasted the 15 character form into the portal.
 */
export function salesforceIdKey(id: string): string {
  return id.slice(0, 15)
}

/**
 * A quoted, comma separated id list for a SOQL IN clause. Anything that is
 * not a well formed id is dropped, so the list is safe to place in a query.
 */
export function soqlIdList(ids: string[]): string {
  return ids
    .filter(isSalesforceId)
    .map((id) => `'${id}'`)
    .join(', ')
}

export const REFERRAL_STATUS_QUERY =
  'SELECT Id, Portal_Referral_Id__c, Status__c, Partner__c FROM Referral__c WHERE Portal_Referral_Id__c != null'

/**
 * Only payouts accounting has confirmed. Status__c is Pending (prepared, not
 * yet sent), Paid or Cancelled, and Paid and Cancelled are final (Merrick,
 * 2026-12-11), so a payout appears here once it is Paid and never changes back.
 */
export function paymentsQuery(accountIds: string[]): string {
  return (
    'SELECT Id, Partner__c, Payment_Date__c, Period__c, Amount__c, Reference__c, ' +
    'Lines_Total__c, Lines_Paid__c FROM Rebate_Payment__c ' +
    `WHERE Partner__c IN (${soqlIdList(accountIds)}) AND Status__c = 'Paid'`
  )
}

export function linesQuery(accountIds: string[]): string {
  return (
    'SELECT Id, Partner__c, Referral__c, Referral__r.Portal_Referral_Id__c, ' +
    'Referral__r.Insured_Name__c, Referral__r.Claim_Number__c, Placement_Key__c, Type__c, ' +
    'Status__c, Earned_Month__c, Period_Start__c, Period_End__c, Days__c, Rate__c, ' +
    'Amount__c, Paid_Date__c, Rebate_Payment__c, Void_Reason__c FROM Rebate__c ' +
    `WHERE Partner__c IN (${soqlIdList(accountIds)})`
  )
}

/** Each linked partner's referral fee program, read from its Account. */
export function programsQuery(accountIds: string[]): string {
  return `SELECT Id, Rebate_Type__c, Rebate_Amount__c FROM Account WHERE Id IN (${soqlIdList(accountIds)})`
}

export interface SalesforceAccountProgram {
  Id: string
  Rebate_Type__c: string | null
  Rebate_Amount__c: number | null
}

export interface FeeProgramRow {
  company_id: string
  fee_type: string | null
  amount: number | null
  synced_at: string
}

/** Returns null when the account is not a linked portal company. */
export function mapProgram(
  record: SalesforceAccountProgram,
  companies: CompanyByAccount,
  syncedAt: string
): FeeProgramRow | null {
  const companyId = companyFor(record.Id, companies)
  if (!companyId) return null
  return {
    company_id: companyId,
    fee_type: record.Rebate_Type__c?.trim() || null,
    amount: record.Rebate_Amount__c,
    synced_at: syncedAt,
  }
}

export interface SalesforceReferralRecord {
  Id: string
  Portal_Referral_Id__c: string | null
  Status__c: string | null
  Partner__c: string | null
}

export interface SalesforcePaymentRecord {
  Id: string
  Partner__c: string | null
  Payment_Date__c: string | null
  Period__c: string | null
  Amount__c: number | null
  Reference__c: string | null
  Lines_Total__c: number | null
  Lines_Paid__c: number | null
}

export interface SalesforceLineRecord {
  Id: string
  Partner__c: string | null
  Referral__c: string | null
  Referral__r: {
    Portal_Referral_Id__c: string | null
    Insured_Name__c: string | null
    Claim_Number__c: string | null
  } | null
  /**
   * The Placement Request (Case) id, as text. A formula over Placement__c:
   * the lookup itself is hidden from the integration login, which has no
   * access to Cases by design.
   */
  Placement_Key__c: string | null
  Type__c: string | null
  Status__c: string | null
  Earned_Month__c: string | null
  Period_Start__c: string | null
  Period_End__c: string | null
  Days__c: number | null
  Rate__c: number | null
  Amount__c: number | null
  Paid_Date__c: string | null
  Rebate_Payment__c: string | null
  /** Picklist, required in Salesforce when the status is Void. */
  Void_Reason__c: string | null
}

export interface FeePaymentRow {
  company_id: string
  salesforce_id: string
  payment_date: string | null
  month_covered: string | null
  amount: number | null
  reference: string | null
  lines_total: number | null
  lines_paid: number | null
  synced_at: string
}

export interface FeeLineRow {
  company_id: string
  salesforce_id: string
  referral_id: string | null
  salesforce_placement_id: string | null
  insured_name: string | null
  claim_number: string | null
  fee_type: string | null
  status: string
  void_reason: string | null
  earned_month: string | null
  period_start: string | null
  period_end: string | null
  days: number | null
  rate: number | null
  amount: number | null
  paid_date: string | null
  payment_id: string | null
  synced_at: string
}

/** Portal company id for each linked Salesforce account, keyed by `salesforceIdKey`. */
export type CompanyByAccount = Map<string, string>

export function buildCompanyByAccount(
  companies: { id: string; salesforce_account_id: string | null }[]
): CompanyByAccount {
  const map: CompanyByAccount = new Map()
  for (const company of companies) {
    if (isSalesforceId(company.salesforce_account_id)) {
      map.set(salesforceIdKey(company.salesforce_account_id), company.id)
    }
  }
  return map
}

function companyFor(accountId: string | null, companies: CompanyByAccount): string | null {
  return accountId ? (companies.get(salesforceIdKey(accountId)) ?? null) : null
}

/** Returns null when the payment's account is not a linked portal company. */
export function mapPayment(
  record: SalesforcePaymentRecord,
  companies: CompanyByAccount,
  syncedAt: string
): FeePaymentRow | null {
  const companyId = companyFor(record.Partner__c, companies)
  if (!companyId) return null
  return {
    company_id: companyId,
    salesforce_id: record.Id,
    payment_date: record.Payment_Date__c,
    month_covered: record.Period__c,
    amount: record.Amount__c,
    reference: record.Reference__c,
    lines_total: record.Lines_Total__c,
    lines_paid: record.Lines_Paid__c,
    synced_at: syncedAt,
  }
}

export interface LineContext {
  companies: CompanyByAccount
  /** Company of each portal referral, keyed by the referral's portal id. */
  referralCompany: Map<string, string>
  /** Portal referral id keyed by `salesforceIdKey` of its Salesforce Referral id. */
  referralBySalesforceId: Map<string, string>
  /** Portal payment row id for each Salesforce Rebate Payment id. */
  paymentBySalesforceId: Map<string, string>
  syncedAt: string
}

/** Returns null when the line's account is not a linked portal company. */
export function mapLine(record: SalesforceLineRecord, context: LineContext): FeeLineRow | null {
  const companyId = companyFor(record.Partner__c, context.companies)
  if (!companyId) return null

  // Link to the portal row only when it belongs to the same company: by the
  // portal id for a referral sent from here, else by the Salesforce id for
  // one phoned in and copied here.
  const candidate =
    record.Referral__r?.Portal_Referral_Id__c ??
    (record.Referral__c
      ? (context.referralBySalesforceId.get(salesforceIdKey(record.Referral__c)) ?? null)
      : null)
  const referralId =
    candidate && context.referralCompany.get(candidate) === companyId ? candidate : null

  return {
    company_id: companyId,
    salesforce_id: record.Id,
    referral_id: referralId,
    salesforce_placement_id: record.Placement_Key__c,
    insured_name: record.Referral__r?.Insured_Name__c?.trim() || null,
    claim_number: record.Referral__r?.Claim_Number__c?.trim() || null,
    fee_type: record.Type__c,
    status: record.Status__c ?? 'Unknown',
    // A line reopened in Salesforce may keep its old reason; partners must not see it.
    void_reason: record.Status__c === 'Void' ? record.Void_Reason__c?.trim() || null : null,
    earned_month: record.Earned_Month__c,
    period_start: record.Period_Start__c,
    period_end: record.Period_End__c,
    days: record.Days__c,
    rate: record.Rate__c,
    amount: record.Amount__c,
    paid_date: record.Paid_Date__c,
    payment_id: record.Rebate_Payment__c
      ? (context.paymentBySalesforceId.get(record.Rebate_Payment__c) ?? null)
      : null,
    synced_at: context.syncedAt,
  }
}

export interface ReferralStatusChange {
  id: string
  status: string
  salesforce_referral_id: string
}

/**
 * Portal referrals whose status in Salesforce differs from the stored one.
 * Salesforce records that match no portal referral are ignored, and so is a
 * record whose partner isn't the referral's company (a copied record, or a
 * portal id typed by hand), so it can't change another company's referral.
 *
 * `accountOfCompany` maps each linked company to `salesforceIdKey` of its
 * account. A company with none (since unlinked) is not checked.
 */
export function referralStatusChanges(
  records: SalesforceReferralRecord[],
  local: { id: string; status: string; company_id: string }[],
  accountOfCompany: Map<string, string> = new Map()
): ReferralStatusChange[] {
  const current = new Map(local.map((r) => [r.id, r]))
  const changes: ReferralStatusChange[] = []
  for (const record of records) {
    const id = record.Portal_Referral_Id__c
    if (!id || !record.Status__c) continue
    const stored = current.get(id)
    if (!stored || stored.status === record.Status__c) continue
    const account = accountOfCompany.get(stored.company_id)
    if (account && (!record.Partner__c || salesforceIdKey(record.Partner__c) !== account)) continue
    changes.push({ id, status: record.Status__c, salesforce_referral_id: record.Id })
  }
  return changes
}

/** Stored ids that Salesforce no longer returns, so the rows should be removed. */
export function staleIds(
  stored: { id: string; salesforce_id: string }[],
  fetchedSalesforceIds: Iterable<string>
): string[] {
  const live = new Set(fetchedSalesforceIds)
  return stored.filter((row) => !live.has(row.salesforce_id)).map((row) => row.id)
}
