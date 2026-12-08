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
/** Rows written or deleted per database request. */
const CHUNK = 500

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

function chunks<T>(items: T[]): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += CHUNK) out.push(items.slice(i, i + CHUNK))
  return out
}

function check(error: { message: string } | null, what: string) {
  if (error) throw new Error(`${what}: ${error.message}`)
}

/** Sends referrals that never reached Salesforce. Returns how many got through. */
async function resendUnsent(): Promise<number> {
  const { data, error } = await supabaseAdmin
    .from('referrals')
    .select('id')
    .is('salesforce_synced_at', null)
    .order('created_at')
    .limit(RETRY_LIMIT)
  check(error, 'Loading unsent referrals')

  let sent = 0
  for (const row of data ?? []) {
    const outcome = await pushReferral(row.id)
    if (outcome.status === 'synced') sent++
  }
  return sent
}

/** Copies each referral's status from Salesforce. Returns how many changed. */
async function syncStatuses(client: SalesforceClient): Promise<number> {
  const records = await client.query<SalesforceReferralRecord>(REFERRAL_STATUS_QUERY)
  const { data: local, error } = await supabaseAdmin.from('referrals').select('id, status')
  check(error, 'Loading referrals')

  const changes = referralStatusChanges(records, local ?? [])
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
  const { data: stored, error } = await supabaseAdmin
    .from(table)
    .select('id, salesforce_id')
    .in('company_id', companyIds)
  check(error, `Loading ${table}`)

  const stale = staleIds(stored ?? [], fetchedSalesforceIds)
  for (const ids of chunks(stale)) {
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

  const [{ data: storedPayments, error: paymentsError }, { data: referrals, error: referralsError }] =
    await Promise.all([
      supabaseAdmin.from('referral_fee_payments').select('id, salesforce_id'),
      supabaseAdmin.from('referrals').select('id, company_id'),
    ])
  check(paymentsError, 'Loading payments')
  check(referralsError, 'Loading referrals')

  const context = {
    companies,
    referralCompany: new Map((referrals ?? []).map((r) => [r.id as string, r.company_id as string])),
    paymentBySalesforceId: new Map(
      (storedPayments ?? []).map((p) => [p.salesforce_id as string, p.id as string])
    ),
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
 */
export async function runPartnerSync(): Promise<PartnerSyncResult> {
  const result: PartnerSyncResult = {
    configured: false,
    referralsResent: 0,
    statusesUpdated: 0,
    payments: 0,
    lines: 0,
    removed: 0,
    errors: [],
  }

  const client = createPortalSalesforceClient()
  if (!client) return result
  result.configured = true

  const step = async (name: string, run: () => Promise<void>) => {
    try {
      await run()
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Unknown error'
      console.error(`Partner sync, ${name}:`, reason)
      result.errors.push(`${name}: ${reason.slice(0, 300)}`)
    }
  }

  await step('resend referrals', async () => {
    result.referralsResent = await resendUnsent()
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
