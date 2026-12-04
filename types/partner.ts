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
  form_data: Record<string, unknown>
  status: string
  salesforce_case_id: string | null
  created_at: string
  updated_at: string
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
