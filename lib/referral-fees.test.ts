import { describe, it, expect } from 'vitest'
import {
  feeLineState,
  formatFeeAmount,
  formatFeeDate,
  formatFeeMonth,
  groupFeesByPlacement,
  paymentCoverage,
  showUpcoming,
  summarizeFees,
} from './referral-fees'
import type { ReferralFeeLine } from '@/types/partner'

const TODAY = new Date(2027, 1, 10) // Feb 10, 2027, local time

function line(overrides: Partial<ReferralFeeLine>): ReferralFeeLine {
  return {
    id: 'l1',
    salesforce_placement_id: 'P1',
    referral_id: null,
    insured_name: 'Jane Doe',
    claim_number: 'CLM-1',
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
    ...overrides,
  }
}

describe('feeLineState', () => {
  it('takes Paid and Void from Salesforce', () => {
    expect(feeLineState(line({ status: 'Paid' }), TODAY)).toBe('paid')
    expect(feeLineState(line({ status: 'Void' }), TODAY)).toBe('voided')
  })

  it('treats an unpaid line as earned once its month has started', () => {
    expect(feeLineState(line({ earned_month: '2027-01-01' }), TODAY)).toBe('earned')
    expect(feeLineState(line({ earned_month: '2027-02-01' }), TODAY)).toBe('earned')
    expect(feeLineState(line({ earned_month: '2027-03-01' }), TODAY)).toBe('upcoming')
  })

  it('treats an unpaid line with no month as earned', () => {
    expect(feeLineState(line({ earned_month: null }), TODAY)).toBe('earned')
  })

  it('never treats a one-time fee as upcoming: it is earned when the lease is signed', () => {
    expect(feeLineState(line({ fee_type: 'One-Time', earned_month: '2027-03-01' }), TODAY)).toBe('earned')
    expect(feeLineState(line({ fee_type: 'One-Time', status: 'Paid' }), TODAY)).toBe('paid')
  })
})

describe('showUpcoming', () => {
  const none = { paid: 0, earned: 0, upcoming: 0 }
  it('shows it for recurring companies, even at $0', () => {
    expect(showUpcoming('Recurring', none)).toBe(true)
  })
  it('hides it for one-time companies with nothing upcoming', () => {
    expect(showUpcoming('One-Time', none)).toBe(false)
    expect(showUpcoming(null, none)).toBe(false)
  })
  it('shows it while months from earlier recurring placements are still upcoming', () => {
    expect(showUpcoming('One-Time', { ...none, upcoming: 300 })).toBe(true)
  })
})

describe('summarizeFees', () => {
  it('totals by state and leaves voided lines out', () => {
    expect(
      summarizeFees(
        [
          line({ status: 'Paid', amount: 170 }),
          line({ earned_month: '2027-02-01', amount: 300 }),
          line({ earned_month: '2027-03-01', amount: 300 }),
          line({ earned_month: '2027-04-01', amount: 300 }),
          line({ status: 'Void', amount: 300 }),
        ],
        TODAY
      )
    ).toEqual({ paid: 170, earned: 300, upcoming: 600 })
  })
})

describe('groupFeesByPlacement', () => {
  it('groups by placement, newest placement first, months oldest first', () => {
    const groups = groupFeesByPlacement([
      line({ id: 'a2', earned_month: '2027-02-01', amount: 300 }),
      line({ id: 'a1', earned_month: '2027-01-01', amount: 170 }),
      line({ id: 'a3', earned_month: '2027-03-01', amount: 300, status: 'Void' }),
      line({
        id: 'b1',
        salesforce_placement_id: 'P2',
        insured_name: null,
        claim_number: null,
        fee_type: 'One-Time',
        earned_month: '2027-02-01',
        amount: 400,
      }),
    ])

    expect(groups.map((g) => g.key)).toEqual(['P2', 'P1'])
    expect(groups[1].lines.map((l) => l.id)).toEqual(['a1', 'a2', 'a3'])
    expect(groups[1].total).toBe(470)
    expect(groups[1].insuredName).toBe('Jane Doe')
    expect(groups[0].insuredName).toBeNull()
    expect(groups[0].feeType).toBe('One-Time')
  })

  it('keeps lines with no placement apart', () => {
    const groups = groupFeesByPlacement([
      line({ id: 'x', salesforce_placement_id: null }),
      line({ id: 'y', salesforce_placement_id: null }),
    ])
    expect(groups).toHaveLength(2)
  })
})

describe('formatting', () => {
  it('formats date-only values without shifting a day', () => {
    expect(formatFeeMonth('2027-01-01')).toBe('Jan 2027')
    expect(formatFeeDate('2027-01-01')).toBe('Jan 1, 2027')
    expect(formatFeeDate(null)).toBe('')
    expect(formatFeeMonth('not a date')).toBe('')
  })

  it('formats money', () => {
    expect(formatFeeAmount(1170)).toBe('$1,170.00')
    expect(formatFeeAmount(null)).toBe('')
  })
})

describe('paymentCoverage', () => {
  it('is full when the amount equals the fees it paid', () => {
    expect(paymentCoverage({ amount: 510, lines_total: 510, lines_paid: 2 })).toEqual({
      kind: 'full',
      fees: 2,
    })
  })

  it('compares in cents, so string and float values still match', () => {
    const fromDb = { amount: '0.30', lines_total: 0.1 + 0.2, lines_paid: 1 } as never
    expect(paymentCoverage(fromDb).kind).toBe('full')
  })

  it('flags a partial payment with the figures', () => {
    expect(paymentCoverage({ amount: 400, lines_total: 510, lines_paid: 2 })).toEqual({
      kind: 'short',
      fees: 2,
      paid: 400,
      feesTotal: 510,
    })
  })

  it('flags a payment above the fees', () => {
    expect(paymentCoverage({ amount: 600, lines_total: 510, lines_paid: 2 }).kind).toBe('over')
  })

  it('is unknown without both figures', () => {
    expect(paymentCoverage({ amount: 510, lines_total: null, lines_paid: null }).kind).toBe('unknown')
    expect(paymentCoverage({ amount: null, lines_total: 510, lines_paid: 2 }).kind).toBe('unknown')
  })
})
