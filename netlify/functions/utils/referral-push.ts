import { supabaseAdmin } from './supabase-client'
import { createPortalSalesforceClient, type SalesforceClient } from './salesforce-client'
import {
  buildReferralPayload,
  REFERRAL_EXTERNAL_ID_FIELD,
  REFERRAL_OBJECT,
  type ReferralRow,
} from './referral-payload'

export type ReferralPushOutcome =
  | { status: 'synced'; salesforceReferralId: string }
  /** Nothing was sent: Salesforce is not set up, or the company is not linked yet. */
  | { status: 'pending'; reason: string }
  | { status: 'failed'; reason: string }

/** Longest error text kept on the row. */
const MAX_ERROR_LENGTH = 500

async function recordError(referralId: string, reason: string) {
  await supabaseAdmin
    .from('referrals')
    .update({ salesforce_sync_error: reason.slice(0, MAX_ERROR_LENGTH) })
    .eq('id', referralId)
}

/**
 * Sends one saved referral to Salesforce and records the result on the row.
 *
 * Never throws. The referral is already saved, so a Salesforce problem leaves
 * it waiting (salesforce_synced_at stays NULL) to be sent again; sending again
 * is safe because the upsert matches on the portal row id.
 *
 * Pass `client` to reuse one Salesforce login (and its deadline) across pushes.
 */
export async function pushReferral(
  referralId: string,
  client: SalesforceClient | null = createPortalSalesforceClient()
): Promise<ReferralPushOutcome> {
  try {
    const { data: referral, error } = await supabaseAdmin
      .from('referrals')
      .select(
        'id, claim_number, insured_first_name, insured_last_name, insured_phone, insured_email, loss_address, notes, created_at, submitted_by, partner_companies(salesforce_account_id)'
      )
      .eq('id', referralId)
      .maybeSingle()

    if (error || !referral) {
      console.error('Referral push: could not load referral', referralId, error)
      return { status: 'failed', reason: 'Referral not found' }
    }

    if (!client) {
      return { status: 'pending', reason: 'Salesforce is not configured for the portal' }
    }

    const company = referral.partner_companies as unknown as {
      salesforce_account_id: string | null
    } | null

    if (!company?.salesforce_account_id) {
      const reason = 'Company is not linked to a Salesforce account'
      await recordError(referralId, reason)
      return { status: 'pending', reason }
    }

    let submitter = null
    if (referral.submitted_by) {
      const { data } = await supabaseAdmin
        .from('user_profiles')
        .select('email, full_name')
        .eq('id', referral.submitted_by)
        .maybeSingle()
      submitter = data
    }

    const salesforceReferralId = await client.upsertByExternalId(
      REFERRAL_OBJECT,
      REFERRAL_EXTERNAL_ID_FIELD,
      referral.id,
      buildReferralPayload(referral as ReferralRow, company.salesforce_account_id, submitter)
    )

    const { error: updateError } = await supabaseAdmin
      .from('referrals')
      .update({
        salesforce_referral_id: salesforceReferralId,
        salesforce_synced_at: new Date().toISOString(),
        salesforce_sync_error: null,
      })
      .eq('id', referralId)

    if (updateError) {
      // Salesforce has the record; the next push repeats the upsert harmlessly.
      console.error('Referral push: sent, but could not record the result', referralId, updateError)
    }

    return { status: 'synced', salesforceReferralId }
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Unknown error'
    console.error('Referral push failed:', referralId, reason)
    await recordError(referralId, reason).catch(() => {})
    return { status: 'failed', reason }
  }
}
