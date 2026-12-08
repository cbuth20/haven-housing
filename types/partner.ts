export type PartnerRole = 'member' | 'admin'

export interface PartnerCompany {
  id: string
  name: string
  salesforce_account_id: string | null
  is_active: boolean
  created_at: string
  updated_at: string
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
  submitted_by: string | null
  claim_number: string | null
  insured_first_name: string
  insured_last_name: string
  insured_phone: string | null
  insured_email: string | null
  loss_address: string | null
  notes: string | null
  /** Received, In Progress, Placed or Not Placed (set by Salesforce). */
  status: string
  created_at: string
  /** Who submitted it. Null when that account is gone or not visible to the viewer. */
  submitter_name: string | null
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
  status: 'invited' | 'added_existing' | 'skipped' | 'failed'
  message?: string
}
