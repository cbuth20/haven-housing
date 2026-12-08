import { supabaseAdmin } from './supabase-client'
import { createPortalSalesforceClient, type SalesforceClient } from './salesforce-client'
import { pushReferral } from './referral-push'
import {
  REFERRAL_STATUS_QUERY,
  buildCompanyByAccount,
  linesQuery,
  mapLine,
  mapPayment,
  paymentsQuery,
  referralStatusChanges,
  staleIds,
  type CompanyByAccount,
  type FeeLineRow,
  type FeePaymentRow,
  type SalesforceLineRecord,
  type SalesforcePaymentRecord,
  type SalesforceReferralRecord,
} from './fee-sync-map'

/** Most unsent referrals retried in one run, so a run cannot time out on them. */
const RETRY_LIMIT = 20
/** Share of the run's time budget that resending may use. */
const RESEND_SHARE = 1 / 3
/** Rows written per database request. */
const CHUNK = 500
/** Rows deleted per request; the ids go in the URL, so keep it short. */
const DELETE_CHUNK = 100
/** Rows read per request. PostgREST returns at most 1,000 at a time. */
const PAGE = 1000

export interface PartnerSyncResult {
  /** False when the portal's Salesforce credentials are not set; nothing ran. */
  configured: boolean
  referralsResent: number
  statusesUpdated: number
  payments: number
  lines: number
  removed: number
  /** One entry per step that failed. Other steps still ran. */
  errors: string[]
}

function chunks<T>(items: T[], size = CHUNK): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

/**
 * Reads every row, a page at a time, past PostgREST's 1,000-row limit.
 * `page` must order the rows by a unique column so pages don't overlap.
 */
async function loadAll<T>(
  what: string,
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>
): Promise<T[]> {
  const rows: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1)
    check(error, what)
    rows.push(...(data ?? []))
    if (!data || data.length < PAGE) return rows
  }
}

function check(error: { message: string } | null, what: string) {
  if (error) throw new Error(`${what}: ${error.message}`)
}

/**
 * Sends referrals that never reached Salesforce. Returns how many got through.
 *
 * Only companies linked to a Salesforce account: the rest cannot be sent yet
 * and would otherwise fill every run. Oldest attempt first: a failed push
 * records its error, which moves the row's updated_at, so a referral that keeps
 * failing goes to the back instead of blocking the others.
 */
async function resendUnsent(client: SalesforceClient, stopAt: number): Promise<number> {
  const { data, error } = await supabaseAdmin
    .from('referrals')
    .select('id, partner_companies!inner(salesforce_account_id)')
    .is('salesforce_synced_at', null)
    .not('partner_companies.salesforce_account_id', 'is', null)
    .order('updated_at')
    .limit(RETRY_LIMIT)
  check(error, 'Loading unsent referrals')

  let sent = 0
  for (const row of data ?? []) {
    if (Date.now() >= stopAt) break
    const outcome = await pushReferral(row.id, client)
    if (outcome.status === 'synced') sent++
  }
  return sent
}

/** Copies each referral's status from Salesforce. Returns how many changed. */
async function syncStatuses(client: SalesforceClient): Promise<number> {
  const records = await client.query<SalesforceReferralRecord>(REFERRAL_STATUS_QUERY)
  const local = await loadAll<{ id: string; status: string }>('Loading referrals', (from, to) =>
    supabaseAdmin.from('referrals').select('id, status').order('id').range(from, to)
  )

  const changes = referralStatusChanges(records, local)
  for (const change of changes) {
    const { error: updateError } = await supabaseAdmin
      .from('referrals')
      .update({ status: change.status, salesforce_referral_id: change.salesforce_referral_id })
      .eq('id', change.id)
    check(updateError, `Updating referral ${change.id}`)
  }
  return changes.length
}

async function removeStale(table: string, fetchedSalesforceIds: string[], companyIds: string[]) {
  // Only rows of companies that were part of this run: a company that has
  // been unlinked keeps its history rather than losing it.
  const stored = await loadAll<{ id: string; salesforce_id: string }>(`Loading ${table}`, (from, to) =>
    supabaseAdmin
      .from(table)
      .select('id, salesforce_id')
      .in('company_id', companyIds)
      .order('id')
      .range(from, to)
  )

  const stale = staleIds(stored, fetchedSalesforceIds)
  for (const ids of chunks(stale, DELETE_CHUNK)) {
    const { error: deleteError } = await supabaseAdmin.from(table).delete().in('id', ids)
    check(deleteError, `Removing old ${table}`)
  }
  return stale.length
}

/**
 * Replaces the stored referral fee payments and lines with what Salesforce
 * has now. Rows Salesforce no longer returns are removed, so a line deleted
 * there (for example after a lease is reset) disappears here too.
 */
async function syncFees(client: SalesforceClient, companies: CompanyByAccount, accountIds: string[]) {
  const syncedAt = new Date().toISOString()
  const companyIds = [...new Set(companies.values())]

  // Both queries run before anything is written, so a Salesforce failure
  // leaves the stored figures exactly as they were.
  const [paymentRecords, lineRecords] = await Promise.all([
    client.query<SalesforcePaymentRecord>(paymentsQuery(accountIds)),
    client.query<SalesforceLineRecord>(linesQuery(accountIds)),
  ])

  const payments = paymentRecords
    .map((record) => mapPayment(record, companies, syncedAt))
    .filter((row): row is FeePaymentRow => row !== null)

  for (const rows of chunks(payments)) {
    const { error } = await supabaseAdmin
      .from('referral_fee_payments')
      .upsert(rows, { onConflict: 'salesforce_id' })
    check(error, 'Saving payments')
  }

  const [storedPayments, referrals] = await Promise.all([
    loadAll<{ id: string; salesforce_id: string }>('Loading payments', (from, to) =>
      supabaseAdmin.from('referral_fee_payments').select('id, salesforce_id').order('id').range(from, to)
    ),
    loadAll<{ id: string; company_id: string }>('Loading referrals', (from, to) =>
      supabaseAdmin.from('referrals').select('id, company_id').order('id').range(from, to)
    ),
  ])

  const context = {
    companies,
    referralCompany: new Map(referrals.map((r) => [r.id, r.company_id])),
    paymentBySalesforceId: new Map(storedPayments.map((p) => [p.salesforce_id, p.id])),
    syncedAt,
  }

  const lines = lineRecords
    .map((record) => mapLine(record, context))
    .filter((row): row is FeeLineRow => row !== null)

  for (const rows of chunks(lines)) {
    const { error } = await supabaseAdmin
      .from('referral_fee_lines')
      .upsert(rows, { onConflict: 'salesforce_id' })
    check(error, 'Saving fee lines')
  }

  // Lines first: they point at payments.
  const removedLines = await removeStale(
    'referral_fee_lines',
    lines.map((l) => l.salesforce_id),
    companyIds
  )
  const removedPayments = await removeStale(
    'referral_fee_payments',
    payments.map((p) => p.salesforce_id),
    companyIds
  )

  return { payments: payments.length, lines: lines.length, removed: removedLines + removedPayments }
}

/**
 * One full pass: resend referrals that never reached Salesforce, then copy
 * referral statuses, referral fee lines and payments back from it.
 *
 * Never throws. Each step is independent, so one failing does not stop the
 * others; failures are listed in `errors`.
 *
 * `budgetMs` bounds the Salesforce calls so the run ends before Netlify stops
 * the function. Steps that run out of time are listed in `errors`, and the
 * next run picks up where this one left off.
 */
export async function runPartnerSync(budgetMs: number): Promise<PartnerSyncResult> {
  const startedAt = Date.now()
  const deadline = startedAt + budgetMs

  const result: PartnerSyncResult = {
    configured: false,
    referralsResent: 0,
    statusesUpdated: 0,
    payments: 0,
    lines: 0,
    removed: 0,
    errors: [],
  }

  const client = createPortalSalesforceClient()?.setDeadline(deadline)
  if (!client) return result
  result.configured = true

  const step = async (name: string, run: () => Promise<void>) => {
    if (Date.now() >= deadline) {
      result.errors.push(`${name}: not run, out of time`)
      return
    }
    try {
      await run()
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Unknown error'
      console.error(`Partner sync, ${name}:`, reason)
      result.errors.push(`${name}: ${reason.slice(0, 300)}`)
    }
  }

  await step('resend referrals', async () => {
    // A hung push must not use up the time the other steps need.
    const resendDeadline = startedAt + budgetMs * RESEND_SHARE
    client.setDeadline(resendDeadline)
    try {
      result.referralsResent = await resendUnsent(client, resendDeadline)
    } finally {
      client.setDeadline(deadline)
    }
  })

  await step('referral statuses', async () => {
    result.statusesUpdated = await syncStatuses(client)
  })

  await step('referral fees', async () => {
    const { data, error } = await supabaseAdmin
      .from('partner_companies')
      .select('id, salesforce_account_id')
      .not('salesforce_account_id', 'is', null)
    check(error, 'Loading companies')

    const linked = data ?? []
    const companies = buildCompanyByAccount(linked)
    if (companies.size === 0) return

    const fees = await syncFees(
      client,
      companies,
      linked.map((c) => c.salesforce_account_id as string)
    )
    result.payments = fees.payments
    result.lines = fees.lines
    result.removed = fees.removed
  })

  return result
}
