import type { ReferralFeeLine, ReferralFeePayment } from '@/types/partner'

// Display logic for the Referral fees page. Every figure comes from
// Salesforce; nothing here calculates what a partner is owed.

/** How a line is shown to a partner. */
export type FeeLineState = 'paid' | 'earned' | 'upcoming' | 'voided'

export const FEE_STATE_LABEL: Record<FeeLineState, string> = {
  paid: 'Paid',
  earned: 'Earned',
  upcoming: 'Upcoming',
  voided: 'Voided',
}

/** `today` as YYYY-MM, in the viewer's own time zone. */
function monthOf(today: Date): string {
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`
}

/**
 * Paid and Void come straight from Salesforce. An unpaid month of a recurring
 * fee is "earned" once its month has started and "upcoming" before that. A
 * one-time fee is earned when the lease is signed, so it is never upcoming.
 */
export function feeLineState(line: ReferralFeeLine, today: Date): FeeLineState {
  if (line.status === 'Paid') return 'paid'
  if (line.status === 'Void') return 'voided'
  if (line.fee_type === 'One-Time') return 'earned'
  if (line.earned_month && line.earned_month.slice(0, 7) > monthOf(today)) return 'upcoming'
  return 'earned'
}

/**
 * Whether the Upcoming total is shown: for a company on the recurring
 * program, or one that still has upcoming months from recurring placements
 * made before it switched to one-time. A one-time company otherwise never
 * sees it (Cory, 2026-12-17). `programType` is null until the sync has read it.
 */
export function showUpcoming(programType: string | null, summary: FeeSummary): boolean {
  return programType === 'Recurring' || summary.upcoming > 0
}

export interface FeeSummary {
  paid: number
  /** Earned but not yet paid. */
  earned: number
  upcoming: number
}

/** Totals by state. Voided lines count toward nothing. */
export function summarizeFees(lines: ReferralFeeLine[], today: Date): FeeSummary {
  const totals: FeeSummary = { paid: 0, earned: 0, upcoming: 0 }
  for (const line of lines) {
    const state = feeLineState(line, today)
    if (state !== 'voided') totals[state] += Number(line.amount ?? 0)
  }
  return totals
}

export interface FeePlacement {
  key: string
  /** Null for a referral that was phoned in. */
  insuredName: string | null
  claimNumber: string | null
  feeType: string | null
  /** Sum of the lines that are not voided. */
  total: number
  /** Oldest month first. */
  lines: ReferralFeeLine[]
}

/** Groups lines by placement, most recently started placement first. */
export function groupFeesByPlacement(lines: ReferralFeeLine[]): FeePlacement[] {
  const groups = new Map<string, FeePlacement>()

  for (const line of lines) {
    const key = line.salesforce_placement_id ?? line.id
    let group = groups.get(key)
    if (!group) {
      group = { key, insuredName: null, claimNumber: null, feeType: null, total: 0, lines: [] }
      groups.set(key, group)
    }
    group.insuredName ??= line.insured_name
    group.claimNumber ??= line.claim_number
    group.feeType ??= line.fee_type
    if (line.status !== 'Void') group.total += Number(line.amount ?? 0)
    group.lines.push(line)
  }

  const firstMonth = (group: FeePlacement) => group.lines[0]?.earned_month ?? ''
  const result = [...groups.values()]
  for (const group of result) {
    group.lines.sort((a, b) => (a.earned_month ?? '').localeCompare(b.earned_month ?? ''))
  }
  return result.sort((a, b) => firstMonth(b).localeCompare(firstMonth(a)))
}

/**
 * Whether a payment covered the fees Salesforce marked paid with it.
 *
 * - full: the amount paid equals the total of those fees
 * - short: less was paid than those fees add up to (a partial payment)
 * - over: more was paid than those fees add up to
 * - unknown: Salesforce did not give both figures
 */
export type PaymentCoverage =
  | { kind: 'full'; fees: number }
  | { kind: 'short'; fees: number; paid: number; feesTotal: number }
  | { kind: 'over'; fees: number; paid: number; feesTotal: number }
  | { kind: 'unknown' }

export function paymentCoverage(
  payment: Pick<ReferralFeePayment, 'amount' | 'lines_total' | 'lines_paid'>
): PaymentCoverage {
  if (payment.amount === null || payment.lines_total === null) return { kind: 'unknown' }
  // Compared in cents: NUMERIC columns can arrive as strings or as floats.
  const paid = Math.round(Number(payment.amount) * 100)
  const feesTotal = Math.round(Number(payment.lines_total) * 100)
  if (!Number.isFinite(paid) || !Number.isFinite(feesTotal)) return { kind: 'unknown' }

  const fees = Number(payment.lines_paid ?? 0)
  if (paid === feesTotal) return { kind: 'full', fees }
  const figures = { fees, paid: paid / 100, feesTotal: feesTotal / 100 }
  return paid < feesTotal ? { kind: 'short', ...figures } : { kind: 'over', ...figures }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// Dates arrive as YYYY-MM-DD with no time. They are split by hand because
// `new Date('2027-01-01')` is midnight UTC, which is the previous day in the
// Americas.
function parts(value: string): { year: string; month: string; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value)
  if (!match) return null
  const month = MONTHS[Number(match[2]) - 1]
  return month ? { year: match[1], month, day: Number(match[3]) } : null
}

/** "Jan 2027" */
export function formatFeeMonth(value: string | null): string {
  const p = value ? parts(value) : null
  return p ? `${p.month} ${p.year}` : ''
}

/** "Jan 15, 2027" */
export function formatFeeDate(value: string | null): string {
  const p = value ? parts(value) : null
  return p ? `${p.month} ${p.day}, ${p.year}` : ''
}

const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })

export function formatFeeAmount(value: number | null): string {
  return value === null ? '' : money.format(Number(value))
}
