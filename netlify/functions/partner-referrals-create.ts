import { Handler } from '@netlify/functions'
import { supabaseAdmin } from './utils/supabase-client'
import { requireAuth } from './utils/auth-middleware'
import { ReferralCreateSchema } from './utils/validation'
import { getMembership } from './utils/partner-invite'
import { pushReferral } from './utils/referral-push'
import { createPortalSalesforceClient } from './utils/salesforce-client'
import { errorResponse, json, preflight } from './utils/http'

/** Longest the submitter waits for the Salesforce push. */
const PUSH_WAIT_MS = 5000

/**
 * A partner company member or admin submits a referral.
 *
 * The referral is saved first, then sent to Salesforce. A Salesforce problem
 * does not fail the request: the referral is kept and sent again later.
 * Company and submitter come from the signed-in user, never from the request.
 */
const handler: Handler = requireAuth(async (event) => {
  if (event.httpMethod === 'OPTIONS') return preflight('POST')
  if (event.httpMethod !== 'POST') return json(405, { message: 'Method not allowed' })

  try {
    const membership = await getMembership(event.userId)
    if (!membership || !membership.company_is_active) {
      return json(403, { message: 'Forbidden - Partner portal access required' })
    }

    const input = ReferralCreateSchema.parse(JSON.parse(event.body || '{}'))

    const { data: profile } = await supabaseAdmin
      .from('user_profiles')
      .select('full_name, email')
      .eq('id', event.userId)
      .maybeSingle()

    const { data: referral, error } = await supabaseAdmin
      .from('referrals')
      .insert({
        company_id: membership.company_id,
        submitted_by: event.userId,
        submitted_by_name: profile?.full_name?.trim() || profile?.email || null,
        claim_number: input.claim_number ?? null,
        insured_first_name: input.insured_first_name ?? null,
        insured_last_name: input.insured_last_name ?? null,
        insured_phone: input.insured_phone ?? null,
        insured_email: input.insured_email ?? null,
        loss_address: input.loss_address ?? null,
        notes: input.notes ?? null,
      })
      .select('id, created_at')
      .single()

    if (error || !referral) {
      console.error('Failed to save referral:', error)
      return json(500, { message: 'Failed to save referral' })
    }

    // Don't keep the submitter waiting on Salesforce: past the limit the push
    // gives up, and the hourly sync sends the referral instead.
    const client = createPortalSalesforceClient()?.setDeadline(Date.now() + PUSH_WAIT_MS) ?? null
    const outcome = await pushReferral(referral.id, client)

    // The submitter only needs to know it was received; sync detail stays server-side.
    return json(201, {
      referral: { id: referral.id, created_at: referral.created_at },
      synced: outcome.status === 'synced',
    })
  } catch (error) {
    return errorResponse(error, 'Error creating referral')
  }
})

export { handler }
