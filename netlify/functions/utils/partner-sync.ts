import { supabaseAdmin } from './supabase-client'
import { createPortalSalesforceClient, type SalesforceClient } from './salesforce-client'
import { pushReferral } from './referral-push'
import {
  REFERRAL_STATUS_QUERY,
  buildCompanyByAccount,
  linesQuery,
  salesforceIdKey,
  mapLine,
  mapPayment,
  mapProgram,
  paymentsQuery,
  programsQuery,
  referralStatusChanges,
  staleIds,
  type CompanyByAccount,
  type FeeLineRow,
  type FeePaymentRow,
  type FeeProgramRow,
  type SalesforceAccountProgram,
  type SalesforceLineRecord,
  type SalesforcePaymentRecord,
  type SalesforceReferralRecord,
} from './fee-sync-map'
import { loadMembersForContacts, syncMemberContacts, withContactLease } from './member-contacts'
import {
  phoneReferralChanges,
  phoneReferralRow,
  referralsQuery,
  type MemberForMatch,
  type PhoneReferralRow,
  type SalesforcePartnerReferral,
  type StoredPhoneReferral,
} from './referral-sync-map'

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
  /** Members newly linked to a Salesforce Contact. */
  contactsLinked: number
  /** Referrals Haven's team entered in Salesforce, added or changed here. */
  phonedInUpdated: number
  /** Companies whose referral fee program was read from their Account. */
  programs: number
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
async function syncStatuses(
  client: SalesforceClient,
  linked: { id: string; salesforce_account_id: string }[]
): Promise<number> {
  const records = await client.query<SalesforceReferralRecord>(REFERRAL_STATUS_QUERY)
  const local = await loadAll<{ id: string; status: string; company_id: string }>(
    'Loading referrals',
    (from, to) =>
      supabaseAdmin
        .from('referrals')
        .select('id, status, company_id')
        .eq('source', 'portal')
        .order('id')
        .range(from, to)
  )

  const accountOfCompany = new Map(linked.map((c) => [c.id, salesforceIdKey(c.salesforce_account_id)]))
  const changes = referralStatusChanges(records, local, accountOfCompany)
  for (const change of changes) {
    const { error: updateError } = await supabaseAdmin
      .from('referrals')
      .update({ status: change.status, salesforce_referral_id: change.salesforce_referral_id })
      .eq('id', change.id)
    check(updateError, `Updating referral ${change.id}`)
  }
  return changes.length
}

/**
 * Copies in the referrals Haven's team entered in Salesforce for a linked
 * partner (phoned in), and removes copies Salesforce no longer has for one.
 * Each is shown to the company admin, and to the member Haven's team chose as
 * Submitted By.
 */
async function syncPhonedIn(
  client: SalesforceClient,
  companies: CompanyByAccount,
  accountIds: string[],
  problems: string[]
): Promise<number> {
  const records = await client.query<SalesforcePartnerReferral>(referralsQuery(accountIds))

  const memberRows = await loadAll<{
    user_id: string
    company_id: string
    salesforce_contact_id: string | null
    user_profiles: unknown
  }>('Loading members', (from, to) =>
    supabaseAdmin
      .from('partner_members')
      .select('user_id, company_id, salesforce_contact_id, user_profiles(email, full_name)')
      .order('user_id')
      .range(from, to)
  )
  const members: MemberForMatch[] = memberRows.map(({ user_profiles, ...m }) => {
    const profile = user_profiles as { email: string; full_name: string | null } | null
    return { ...m, email: profile?.email ?? '', full_name: profile?.full_name ?? null }
  })

  const rows = records
    .map((record) => phoneReferralRow(record, companies, members))
    .filter((row): row is PhoneReferralRow => row !== null)

  const stored = await loadAll<StoredPhoneReferral>('Loading phoned-in referrals', (from, to) =>
    supabaseAdmin
      .from('referrals')
      .select(
        'id, salesforce_referral_id, company_id, status, insured_first_name, insured_last_name, claim_number, submitted_by, submitted_by_name, created_at'
      )
      .eq('source', 'phone')
      .in('company_id', [...new Set(companies.values())])
      .order('id')
      .range(from, to)
  )

  // A Referral sent from here whose portal id was cleared in Salesforce looks
  // phoned in. It must not take over the portal row, which has the same
  // Salesforce id; it is reported instead.
  const portalIds = new Set(
    (
      await loadAll<{ salesforce_referral_id: string }>('Loading sent referrals', (from, to) =>
        supabaseAdmin
          .from('referrals')
          .select('salesforce_referral_id')
          .eq('source', 'portal')
          .not('salesforce_referral_id', 'is', null)
          .order('id')
          .range(from, to)
      )
    ).map((r) => salesforceIdKey(r.salesforce_referral_id))
  )
  const clashing = rows.filter((r) => portalIds.has(salesforceIdKey(r.salesforce_referral_id)))
  for (const row of clashing) {
    problems.push(
      `Salesforce Referral ${row.salesforce_referral_id} came from the portal but has lost its Portal Referral Id; restore it in Salesforce`
    )
  }

  const { upserts, staleIds: stale } = phoneReferralChanges(
    rows.filter((r) => !clashing.includes(r)),
    stored
  )
  // Marked as sent so the portal never pushes them back to Salesforce.
  const syncedAt = new Date().toISOString()
  for (const batch of chunks(upserts)) {
    const { error } = await supabaseAdmin
      .from('referrals')
      .upsert(
        batch.map((row) => ({ ...row, salesforce_synced_at: syncedAt })),
        { onConflict: 'salesforce_referral_id' }
      )
    check(error, 'Saving phoned-in referrals')
  }
  for (const ids of chunks(stale, DELETE_CHUNK)) {
    const { error } = await supabaseAdmin.from('referrals').delete().in('id', ids)
    check(error, 'Removing old phoned-in referrals')
  }
  return upserts.length + stale.length
}

/**
 * Copies each linked company's referral fee program (One-Time or Recurring,
 * and the amount) from its Account. A company whose Account no longer comes
 * back, or that is no longer linked, loses its copy rather than keeping an
 * old program.
 */
async function syncPrograms(client: SalesforceClient, companies: CompanyByAccount, accountIds: string[]) {
  const records = companies.size
    ? await client.query<SalesforceAccountProgram>(programsQuery(accountIds))
    : []
  const syncedAt = new Date().toISOString()
  const rows = records
    .map((record) => mapProgram(record, companies, syncedAt))
    .filter((row): row is FeeProgramRow => row !== null)

  for (const batch of chunks(rows)) {
    const { error } = await supabaseAdmin.from('partner_fee_programs').upsert(batch, { onConflict: 'company_id' })
    check(error, 'Saving fee programs')
  }

  const kept = new Set(rows.map((r) => r.company_id))
  const stored = await loadAll<{ company_id: string }>('Loading fee programs', (from, to) =>
    supabaseAdmin.from('partner_fee_programs').select('company_id').order('company_id').range(from, to)
  )
  const stale = stored.map((r) => r.company_id).filter((id) => !kept.has(id))
  for (const ids of chunks(stale, DELETE_CHUNK)) {
    const { error } = await supabaseAdmin.from('partner_fee_programs').delete().in('company_id', ids)
    check(error, 'Removing old fee programs')
  }
  return rows.length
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
    loadAll<{ id: string; company_id: string; salesforce_referral_id: string | null }>(
      'Loading referrals',
      (from, to) =>
        supabaseAdmin
          .from('referrals')
          .select('id, company_id, salesforce_referral_id')
          .order('id')
          .range(from, to)
    ),
  ])

  const context = {
    companies,
    referralCompany: new Map(referrals.map((r) => [r.id, r.company_id])),
    referralBySalesforceId: new Map(
      referrals
        .filter((r) => r.salesforce_referral_id)
        .map((r) => [salesforceIdKey(r.salesforce_referral_id as string), r.id])
    ),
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
 * One full pass: resend referrals that never reached Salesforce, copy
 * referral statuses back, link members to Contacts, copy in referrals
 * Haven's team entered for a partner, copy each partner's referral fee
 * program, then copy referral fee lines and payments.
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
    contactsLinked: 0,
    phonedInUpdated: 0,
    programs: 0,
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

  // Loaded once for the steps that work per linked company.
  let linked: { id: string; salesforce_account_id: string }[] | null = null
  const linkedCompanies = async () => {
    if (!linked) {
      const { data, error } = await supabaseAdmin
        .from('partner_companies')
        .select('id, salesforce_account_id')
        .not('salesforce_account_id', 'is', null)
      check(error, 'Loading companies')
      linked = (data ?? []) as { id: string; salesforce_account_id: string }[]
    }
    return {
      companies: buildCompanyByAccount(linked),
      accountIds: linked.map((c) => c.salesforce_account_id),
    }
  }

  await step('referral statuses', async () => {
    await linkedCompanies()
    result.statusesUpdated = await syncStatuses(client, linked ?? [])
  })

  // Before phoned-in referrals, so new links are used to match submitters.
  await step('member contacts', async () => {
    const members = await loadMembersForContacts()
    // Held for the rest of the run at most; released as soon as linking ends.
    const contacts = await withContactLease((deadline - Date.now()) / 1000 + 5, () =>
      syncMemberContacts(client, members)
    )
    if (!contacts) {
      result.errors.push('member contacts: skipped, another run was linking Contacts; the next run will')
      return
    }
    result.contactsLinked = contacts.linked
    // Not a failure of the run, but someone at Haven needs to act on each.
    result.errors.push(...contacts.problems.map((p) => `member contacts: ${p}`))
  })

  await step('phoned-in referrals', async () => {
    const { companies, accountIds } = await linkedCompanies()
    if (companies.size === 0) return
    const problems: string[] = []
    result.phonedInUpdated = await syncPhonedIn(client, companies, accountIds, problems)
    result.errors.push(...problems.map((p) => `phoned-in referrals: ${p}`))
  })

  await step('fee programs', async () => {
    // Read the links again: if staff relinked a company during the run, the
    // old account's program must not be written back under it.
    linked = null
    const { companies, accountIds } = await linkedCompanies()
    result.programs = await syncPrograms(client, companies, accountIds)
  })

  await step('referral fees', async () => {
    const { companies, accountIds } = await linkedCompanies()
    if (companies.size === 0) return

    const fees = await syncFees(client, companies, accountIds)
    result.payments = fees.payments
    result.lines = fees.lines
    result.removed = fees.removed
  })

  return result
}
