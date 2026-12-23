import { supabase } from '@/lib/supabase'
import { getAuthHeaders } from '@/lib/auth-headers'
import type {
  PartnerCompany,
  PartnerFeeProgram,
  PartnerInvitee,
  PartnerInviteResult,
  PartnerRole,
  PartnerTeamMember,
  Referral,
  ReferralFeeLine,
  ReferralFeePayment,
  ReferralInput,
} from '@/types/partner'

// Reads go straight to Supabase and are limited by row level security.
// Writes go through Netlify functions, which decide company and role server-side.

/** Must not exceed PARTNER_INVITE_BATCH_LIMIT in netlify/functions/utils/validation.ts. */
const INVITE_CHUNK_SIZE = 10

/** Rows per request. Supabase returns at most 1,000 at a time. */
const PAGE_SIZE = 1000

/**
 * Reads every row, a page at a time, so lists past the server's row limit are
 * not silently cut short. `page` must order by a unique column last so pages
 * don't overlap or skip rows.
 */
async function fetchAllRows<T>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>
): Promise<T[]> {
  const rows: T[] = []
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await page(from, from + PAGE_SIZE - 1)
    if (error) throw new Error(error.message)
    rows.push(...(data ?? []))
    if (!data || data.length < PAGE_SIZE) return rows
  }
}

async function post<T>(endpoint: string, body: unknown): Promise<T> {
  const response = await fetch(`/.netlify/functions/${endpoint}`, {
    method: 'POST',
    headers: await getAuthHeaders(),
    body: JSON.stringify(body),
  })

  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    // Validation failures carry a list of issues; the first one is the useful message.
    throw new Error(data.errors?.[0]?.message || data.message || 'Request failed')
  }
  return data as T
}

export async function fetchCompanies(): Promise<PartnerCompany[]> {
  const { data, error } = await supabase.from('partner_companies').select('*').order('name')
  if (error) throw new Error(error.message)
  return data ?? []
}

/**
 * Referral fee programs the signed-in user may see: every company's for Haven
 * staff, their own company's for a company admin, none for a member.
 */
export async function fetchFeePrograms(): Promise<PartnerFeeProgram[]> {
  const { data, error } = await supabase
    .from('partner_fee_programs')
    .select('company_id, fee_type, amount, synced_at')
    .order('company_id')
  if (error) throw new Error(error.message)
  return data ?? []
}

/** An existing account invited by Haven staff that hasn't followed its emailed link yet. */
export interface PendingPartnerInvite {
  user_id: string
  email: string
  full_name: string | null
  role: PartnerRole
  sent_at: string
  expires_at: string
}

/** Haven staff only: people invited to a company who haven't joined yet. */
export async function fetchPendingInvites(companyId: string): Promise<PendingPartnerInvite[]> {
  const { data, error } = await supabase
    .from('partner_invites')
    .select('user_id, role, created_at, expires_at, user_profiles(email, full_name)')
    .eq('company_id', companyId)
    .order('created_at')

  if (error) throw new Error(error.message)

  return (data ?? []).map((row) => {
    const profile = row.user_profiles as unknown as { email: string; full_name: string | null } | null
    return {
      user_id: row.user_id,
      email: profile?.email ?? '',
      full_name: profile?.full_name ?? null,
      role: row.role as PartnerRole,
      sent_at: row.created_at,
      expires_at: row.expires_at,
    }
  })
}

export async function fetchTeam(companyId: string): Promise<PartnerTeamMember[]> {
  const { data, error } = await supabase
    .from('partner_members')
    .select('user_id, company_id, role, created_at, user_profiles(email, full_name, is_onboarded)')
    .eq('company_id', companyId)
    .order('created_at')

  if (error) throw new Error(error.message)

  return (data ?? []).map((row) => {
    const profile = row.user_profiles as unknown as {
      email: string
      full_name: string | null
      is_onboarded: boolean
    } | null
    return {
      id: row.user_id,
      company_id: row.company_id,
      role: row.role as PartnerRole,
      email: profile?.email ?? '',
      full_name: profile?.full_name ?? null,
      is_onboarded: profile?.is_onboarded ?? false,
      joined_at: row.created_at,
    }
  })
}

/** Referrals the signed-in user is allowed to see, newest first. */
export async function fetchReferrals(): Promise<Referral[]> {
  // Columns are named because the table does not allow SELECT * from the browser.
  const data = await fetchAllRows((from, to) =>
    supabase
      .from('referrals')
      .select(
        'id, company_id, source, submitted_by, submitted_by_name, claim_number, insured_first_name, insured_last_name, insured_phone, insured_email, loss_address, notes, status, created_at, user_profiles(full_name, email)'
      )
      .order('created_at', { ascending: false })
      .order('id')
      .range(from, to)
  )

  return data.map(({ user_profiles, ...row }) => {
    const submitter = user_profiles as unknown as { full_name: string | null; email: string } | null
    // A profile the viewer can't see belongs to someone no longer on the team;
    // fall back to the name saved with the referral.
    return {
      ...row,
      submitter_name: submitter?.full_name || submitter?.email || row.submitted_by_name || null,
      // A phoned-in referral with no team member named had no submitter to leave.
      submitter_left: !submitter && (row.source === 'portal' || !!row.submitted_by),
    }
  })
}

/** Referral fee lines for the signed-in admin's company. Members get none. */
export async function fetchReferralFeeLines(): Promise<ReferralFeeLine[]> {
  // Every line is needed: the totals are added up from them.
  return fetchAllRows((from, to) =>
    supabase
      .from('referral_fee_lines')
      .select(
        'id, salesforce_placement_id, referral_id, insured_name, claim_number, fee_type, status, void_reason, earned_month, period_start, period_end, days, rate, amount, paid_date, payment_id'
      )
      .order('earned_month')
      .order('id')
      .range(from, to)
  )
}

/** Referral fee payments for the signed-in admin's company, newest first. */
export async function fetchReferralFeePayments(): Promise<ReferralFeePayment[]> {
  return fetchAllRows((from, to) =>
    supabase
      .from('referral_fee_payments')
      .select('id, payment_date, month_covered, amount, reference, lines_total, lines_paid')
      .order('payment_date', { ascending: false })
      .order('id')
      .range(from, to)
  )
}

export interface PartnerSyncSummary {
  referralsResent: number
  statusesUpdated: number
  contactsLinked: number
  phonedInUpdated: number
  programs: number
  payments: number
  lines: number
  removed: number
  errors: string[]
}

/** Haven admins only: run the Salesforce sync now. */
export async function runPartnerSync(): Promise<PartnerSyncSummary> {
  const { result } = await post<{ result: PartnerSyncSummary }>('partner-sync', {})
  return result
}

export async function createReferral(input: ReferralInput): Promise<void> {
  await post('partner-referrals-create', input)
}

export async function createCompany(input: {
  name: string
  salesforce_account_id?: string
}): Promise<PartnerCompany> {
  const { company } = await post<{ company: PartnerCompany }>('partner-companies-create', input)
  return company
}

export async function updateCompany(
  id: string,
  changes: Partial<Pick<PartnerCompany, 'name' | 'salesforce_account_id' | 'is_active'>>
): Promise<PartnerCompany> {
  const { company } = await post<{ company: PartnerCompany }>('partner-companies-update', {
    id,
    ...changes,
  })
  return company
}

/**
 * Invites a list of people. Long lists are sent in chunks so no single request
 * runs long; a chunk that fails outright is reported per person rather than
 * aborting the rest.
 *
 * `companyId` is only used for Haven admins. Company admins always invite to
 * their own company.
 */
export async function inviteMembers(
  people: PartnerInvitee[],
  companyId?: string,
  onProgress?: (done: number, total: number) => void
): Promise<PartnerInviteResult[]> {
  const results: PartnerInviteResult[] = []

  for (let i = 0; i < people.length; i += INVITE_CHUNK_SIZE) {
    const chunk = people.slice(i, i + INVITE_CHUNK_SIZE)
    try {
      const response = await post<{ results: PartnerInviteResult[] }>('partner-members-invite', {
        company_id: companyId,
        members: chunk,
      })
      results.push(...response.results)
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Request failed'
      results.push(...chunk.map((p) => ({ email: p.email, status: 'failed' as const, message })))
    }
    onProgress?.(Math.min(i + INVITE_CHUNK_SIZE, people.length), people.length)
  }

  return results
}

/**
 * Changes someone's role on a team. Haven staff can make anyone an admin or a
 * member; a company admin can only make a member of their team an admin.
 */
export async function changeMemberRole(userId: string, role: PartnerRole): Promise<string> {
  const { message } = await post<{ message: string }>('partner-members-role', { user_id: userId, role })
  return message
}

export async function removeMember(userId: string): Promise<void> {
  await post('partner-members-remove', { user_id: userId })
}

/** Emails a new setup link to someone who has not set up their account yet. */
export async function resendInvitation(userId: string): Promise<string> {
  const { message } = await post<{ message: string }>('partner-members-resend', { user_id: userId })
  return message
}
