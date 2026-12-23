export type PartnerRole = 'member' | 'admin'

export interface PartnerCompany {
  id: string
  name: string
  salesforce_account_id: string | null
  is_active: boolean
  created_at: string
  updated_at: string
}

/**
 * A company's referral fee program, copied from its Salesforce Account by the
 * sync. Visible to Haven staff and the company's admins only.
 */
export interface PartnerFeeProgram {
  company_id: string
  /** One-Time or Recurring; null when Salesforce has none set. */
  fee_type: string | null
  amount: number | null
  synced_at: string
}

export interface PartnerMembership {
  user_id: string
  company_id: string
  role: PartnerRole
  created_at: string
}

/** A team member as shown on the Team pages: membership plus profile details. */
export interface PartnerTeamMember {
  id: string
  company_id: string
  role: PartnerRole
  email: string
  full_name: string | null
  is_onboarded: boolean
  joined_at: string
}

export interface Referral {
  id: string
  company_id: string
  /** 'portal' when sent from here; 'phone' when Haven's team entered it in Salesforce. */
  source: 'portal' | 'phone'
  submitted_by: string | null
  /** The submitter's name when they sent it. */
  submitted_by_name: string | null
  claim_number: string | null
  insured_first_name: string | null
  insured_last_name: string | null
  insured_phone: string | null
  insured_email: string | null
  loss_address: string | null
  notes: string | null
  /** Received, In Progress, Placed, Not Placed or Already Received (set by Salesforce). */
  status: string
  created_at: string
  /** Who submitted it: their current name, or the one saved when they sent it. */
  submitter_name: string | null
  /** The submitter is no longer on the team (their profile isn't visible). */
  submitter_left: boolean
}

export interface ReferralInput {
  claim_number: string
  insured_first_name: string
  insured_last_name: string
  insured_phone: string
  insured_email: string
  loss_address: string
  notes: string
}

export interface PartnerInvitee {
  email: string
  full_name: string
  role: PartnerRole
}

export interface PartnerInviteResult {
  email: string
  status: 'invited' | 'link_sent' | 'skipped' | 'failed'
  message?: string
}

/** One referral fee line: a one-time fee, or one month of a recurring fee. */
export interface ReferralFeeLine {
  id: string
  /** Groups the lines of one placement. Null only for unusual data. */
  salesforce_placement_id: string | null
  referral_id: string | null
  /** Null for a referral that was phoned in rather than submitted here. */
  insured_name: string | null
  claim_number: string | null
  /** One-Time or Recurring. */
  fee_type: string | null
  /** Open, Paid or Void (set by Salesforce). */
  status: string
  /** Why the fee was voided. Null unless the status is Void. */
  void_reason: string | null
  /** First day of the month the fee is earned in, as YYYY-MM-DD. */
  earned_month: string | null
  period_start: string | null
  period_end: string | null
  days: number | null
  rate: number | null
  amount: number | null
  paid_date: string | null
  payment_id: string | null
}

export interface ReferralFeePayment {
  id: string
  payment_date: string | null
  /** First day of the month the payment covers, as YYYY-MM-DD. */
  month_covered: string | null
  amount: number | null
  reference: string | null
  /** Total of the referral fees Salesforce marked paid with this payment. */
  lines_total: number | null
  /** How many referral fees Salesforce marked paid with this payment. */
  lines_paid: number | null
}
