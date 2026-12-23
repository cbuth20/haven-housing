'use client'

import { useEffect, useMemo, useState } from 'react'
import { PartnerAdminOnly } from '@/components/partner/PartnerAdminOnly'
import { LoadingSpinner } from '@/components/common/LoadingSpinner'
import { fetchFeePrograms, fetchReferralFeeLines, fetchReferralFeePayments } from '@/lib/partner-api'
import {
  FEE_STATE_LABEL,
  feeLineState,
  formatFeeAmount,
  formatFeeDate,
  formatFeeMonth,
  groupFeesByPlacement,
  paymentCoverage,
  showUpcoming,
  summarizeFees,
  type FeeLineState,
  type FeePlacement,
} from '@/lib/referral-fees'
import type { ReferralFeeLine, ReferralFeePayment } from '@/types/partner'

const STATE_STYLE: Record<FeeLineState, string> = {
  paid: 'bg-green-100 text-green-800',
  earned: 'bg-blue-100 text-blue-800',
  upcoming: 'bg-gray-100 text-gray-800',
  voided: 'bg-amber-100 text-amber-800',
}

function SummaryTile({ label, amount, hint }: { label: string; amount: number; hint: string }) {
  return (
    <div className="bg-white rounded-lg shadow-md p-5">
      <p className="text-sm text-gray-600">{label}</p>
      <p className="text-2xl font-heading font-bold text-navy mt-1">{formatFeeAmount(amount)}</p>
      <p className="text-xs text-gray-500 mt-1">{hint}</p>
    </div>
  )
}

function PlacementCard({ placement, today }: { placement: FeePlacement; today: Date }) {
  const headingId = `placement-${placement.key}`
  return (
    <section aria-labelledby={headingId} className="bg-white rounded-lg shadow-md overflow-hidden">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 px-4 py-3 border-b border-gray-200">
        <div>
          <h3 id={headingId} className="font-medium text-gray-900">
            {placement.insuredName ?? 'Referral made by phone'}
          </h3>
          <p className="text-sm text-gray-600">
            {[placement.claimNumber && `Claim ${placement.claimNumber}`, placement.feeType]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        <p className="text-sm text-gray-700">
          Total <span className="font-medium text-gray-900">{formatFeeAmount(placement.total)}</span>
        </p>
      </div>

      <div className="overflow-x-auto">
        {/* Fixed column widths so the columns line up from one placement to the next.
            On a phone the dates column is dropped so amount and status stay on screen. */}
        <table className="w-full table-fixed divide-y divide-gray-200 text-sm">
          <thead>
            <tr className="text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
              <th scope="col" className="w-24 sm:w-28 px-4 py-2">Month</th>
              <th scope="col" className="hidden sm:table-cell px-4 py-2">Lease days covered</th>
              <th scope="col" className="w-24 sm:w-28 px-4 py-2 text-right">Amount</th>
              <th scope="col" className="sm:w-48 px-4 py-2">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {placement.lines.map((line) => {
              const state = feeLineState(line, today)
              return (
                <tr key={line.id}>
                  <td className="px-4 py-2 text-gray-900 whitespace-nowrap">
                    {formatFeeMonth(line.earned_month)}
                    {line.days !== null && (
                      <span className="block text-xs text-gray-500 sm:hidden">
                        {line.days} {line.days === 1 ? 'day' : 'days'}
                      </span>
                    )}
                  </td>
                  <td className="hidden sm:table-cell px-4 py-2 text-gray-700">
                    {line.period_start && line.period_end ? (
                      <>
                        {formatFeeDate(line.period_start)} to {formatFeeDate(line.period_end)}
                        {line.days !== null && ` (${line.days} ${line.days === 1 ? 'day' : 'days'})`}
                      </>
                    ) : (
                      <span className="text-gray-400">One-time fee</span>
                    )}
                  </td>
                  <td
                    className={`px-4 py-2 text-right whitespace-nowrap ${
                      state === 'voided' ? 'text-gray-400 line-through' : 'text-gray-900'
                    }`}
                  >
                    {formatFeeAmount(line.amount)}
                  </td>
                  <td className="px-4 py-2">
                    <span
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${STATE_STYLE[state]}`}
                    >
                      {FEE_STATE_LABEL[state]}
                    </span>
                    {state === 'paid' && line.paid_date && (
                      <span className="block sm:inline sm:ml-2 text-xs text-gray-500 whitespace-nowrap">
                        {formatFeeDate(line.paid_date)}
                      </span>
                    )}
                    {state === 'voided' && line.void_reason && (
                      <span className="block text-xs text-gray-500 mt-1">{line.void_reason}</span>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function feeCount(fees: number) {
  return `${fees} ${fees === 1 ? 'fee' : 'fees'}`
}

/** Paid in full, or how far the payment is from the fees it was meant to cover. */
function PaymentCoverageCell({ payment }: { payment: ReferralFeePayment }) {
  const coverage = paymentCoverage(payment)
  if (coverage.kind === 'unknown') return <span className="text-gray-400">Not available</span>

  const badge = (text: string, style: string) => (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${style}`}>
      {text}
    </span>
  )

  if (coverage.kind === 'full') {
    return (
      <>
        {badge('Paid in full', 'bg-green-100 text-green-800')}
        <span className="block text-xs text-gray-500 mt-1">{feeCount(coverage.fees)}</span>
      </>
    )
  }

  const difference = Math.abs(coverage.feesTotal - coverage.paid)
  return (
    <>
      {badge(
        coverage.kind === 'short' ? 'Partial payment' : 'Paid more than fees',
        'bg-amber-100 text-amber-800'
      )}
      <span className="block text-xs text-gray-500 mt-1">
        {feeCount(coverage.fees)} totaling {formatFeeAmount(coverage.feesTotal)},{' '}
        {formatFeeAmount(difference)} {coverage.kind === 'short' ? 'short' : 'over'}
      </span>
    </>
  )
}

function PaymentsTable({ payments }: { payments: ReferralFeePayment[] }) {
  if (payments.length === 0) {
    return (
      <div className="bg-white rounded-lg shadow-md text-center py-8 px-4">
        <p className="text-gray-500 text-sm">No payments have been recorded yet.</p>
      </div>
    )
  }

  return (
    <div className="bg-white rounded-lg shadow-md overflow-hidden">
      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-gray-200 text-sm">
          <thead>
            <tr className="text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
              <th scope="col" className="px-4 py-3">Paid on</th>
              <th scope="col" className="px-4 py-3">Covers through</th>
              <th scope="col" className="hidden sm:table-cell px-4 py-3">Reference</th>
              <th scope="col" className="px-4 py-3 text-right">Amount</th>
              <th scope="col" className="px-4 py-3">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {payments.map((payment) => (
              <tr key={payment.id}>
                <td className="px-4 py-3 text-gray-900 whitespace-nowrap">
                  {formatFeeDate(payment.payment_date)}
                </td>
                <td className="px-4 py-3 text-gray-700 whitespace-nowrap">
                  {formatFeeMonth(payment.month_covered)}
                </td>
                <td className="hidden sm:table-cell px-4 py-3 text-gray-700">
                  {payment.reference || <span className="text-gray-400">None</span>}
                </td>
                <td className="px-4 py-3 text-right text-gray-900 whitespace-nowrap">
                  {formatFeeAmount(payment.amount)}
                </td>
                <td className="px-4 py-3">
                  <PaymentCoverageCell payment={payment} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function ReferralFeesContent() {
  const [data, setData] = useState<{
    lines: ReferralFeeLine[]
    payments: ReferralFeePayment[]
    /** One-Time or Recurring, from Salesforce; null until the sync has read it. */
    programType: string | null
  } | null>(null)
  const [error, setError] = useState<string | null>(null)
  // One "today" for the whole page, so every line is judged against the same month.
  const [today] = useState(() => new Date())

  useEffect(() => {
    let canceled = false
    // The program only decides whether the Upcoming tile shows.
    Promise.all([fetchReferralFeeLines(), fetchReferralFeePayments(), fetchFeePrograms().catch(() => [])])
      .then(([lines, payments, programs]) => {
        // A company admin can read only their own company's program.
        if (!canceled) setData({ lines, payments, programType: programs[0]?.fee_type ?? null })
      })
      .catch((err) => {
        if (!canceled) setError(err instanceof Error ? err.message : 'Failed to load referral fees')
      })
    return () => {
      canceled = true
    }
  }, [])

  const summary = useMemo(() => (data ? summarizeFees(data.lines, today) : null), [data, today])
  const placements = useMemo(() => (data ? groupFeesByPlacement(data.lines) : []), [data])
  const withUpcoming = data && summary ? showUpcoming(data.programType, summary) : false

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div>
        <h1 className="text-xl font-heading font-bold text-navy">Referral fees</h1>
        <p className="text-gray-600 mt-2">
          Referral fees your company has earned from placed referrals, and the payments made.
        </p>
      </div>

      {error && (
        <div role="alert" className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded">
          {error}
        </div>
      )}

      {!data && !error && (
        <div className="flex items-center justify-center py-12">
          <LoadingSpinner size="lg" />
        </div>
      )}

      {data && summary && (
        <>
          <div className={`grid grid-cols-1 gap-4 ${withUpcoming ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
            <SummaryTile label="Paid to date" amount={summary.paid} hint="Fees already paid to you." />
            <SummaryTile
              label="Earned, not yet paid"
              amount={summary.earned}
              hint="Through this month. Paid monthly."
            />
            {withUpcoming && (
              <SummaryTile
                label="Upcoming"
                amount={summary.upcoming}
                hint="Future months of current leases."
              />
            )}
          </div>

          <section aria-labelledby="fees-by-placement" className="space-y-3">
            <h2 id="fees-by-placement" className="text-lg font-heading font-bold text-navy">
              By placement
            </h2>
            {placements.length === 0 ? (
              <div className="bg-white rounded-lg shadow-md text-center py-12 px-4">
                <p className="text-gray-900 font-medium">No referral fees yet</p>
                <p className="text-gray-500 text-sm mt-1">
                  Fees appear here once a referral is placed and its lease is signed.
                </p>
              </div>
            ) : (
              placements.map((placement) => (
                <PlacementCard key={placement.key} placement={placement} today={today} />
              ))
            )}
          </section>

          <section aria-labelledby="fee-payments" className="space-y-3">
            <h2 id="fee-payments" className="text-lg font-heading font-bold text-navy">
              Payments
            </h2>
            <PaymentsTable payments={data.payments} />
          </section>
        </>
      )}
    </div>
  )
}

export default function PortalReferralFeesPage() {
  return (
    <PartnerAdminOnly>
      <ReferralFeesContent />
    </PartnerAdminOnly>
  )
}
