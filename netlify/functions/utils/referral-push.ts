import { supabaseAdmin } from './supabase-client'
import { createPortalSalesforceClient, type SalesforceClient } from './salesforce-client'
import { loadMembersForContacts, syncMemberContacts, withContactLease } from './member-contacts'
import {
  contactVerifyQuery,
  verifiedContact,
  type SalesforceContactRecord,
} from './referral-sync-map'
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

/** Long enough for one member's Contact lookup and create. */
const CONTACT_LEASE_SECONDS = 20

/** Longest error text kept on the row. */
const MAX_ERROR_LENGTH = 500

/** Salesforce refused the Submitted By Contact (deleted, merged, or outside a lookup filter). */
const CONTACT_REJECTED = /Submitted_By__c|ENTITY_IS_DELETED|INVALID_CROSS_REFERENCE_KEY|FIELD_FILTER_VALIDATION/

/**
 * The submitter's Contact on the company's account, checked against
 * Salesforce first: a stored link may point at a Contact since deleted,
 * merged or moved to another account. Links one now if there is none.
 * Null when there is none: the referral is still sent, with the submitter's
 * name and email.
 */
async function submitterContact(
  client: SalesforceClient,
  userId: string,
  companyId: string
): Promise<string | null> {
  try {
    const [member] = await loadMembersForContacts(userId)
    // Someone who has left the company, or moved to another, is not its submitter now.
    if (!member || member.company_id !== companyId) return null

    if (member.salesforce_contact_id) {
      const found = await client.query<SalesforceContactRecord>(
        contactVerifyQuery([member.salesforce_contact_id])
      )
      const contact = verifiedContact(member.salesforce_contact_id, member.account_id, found)
      if (contact) return contact.Id
    }

    // Only while no other run is creating Contacts; otherwise the sync links them.
    const linked = await withContactLease(CONTACT_LEASE_SECONDS, () =>
      syncMemberContacts(client, [member])
    )
    return linked?.contactIds.get(userId) ?? null
  } catch (err) {
    console.error('Referral push: could not link the submitter to a Contact', userId, err)
    return null
  }
}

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
        'id, source, company_id, claim_number, insured_first_name, insured_last_name, insured_phone, insured_email, loss_address, notes, created_at, submitted_by, partner_companies(salesforce_account_id)'
      )
      .eq('id', referralId)
      .maybeSingle()

    if (error || !referral) {
      console.error('Referral push: could not load referral', referralId, error)
      return { status: 'failed', reason: 'Referral not found' }
    }

    if (referral.source !== 'portal') {
      // Entered in Salesforce and copied here; Salesforce already has it.
      return { status: 'failed', reason: 'Phoned-in referrals are not sent to Salesforce' }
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

    const contactId = referral.submitted_by
      ? await submitterContact(client, referral.submitted_by, referral.company_id)
      : null

    const accountId = company.salesforce_account_id
    const send = (withContact: string | null) =>
      client.upsertByExternalId(
        REFERRAL_OBJECT,
        REFERRAL_EXTERNAL_ID_FIELD,
        referral.id,
        buildReferralPayload(referral as ReferralRow, accountId, submitter, withContact)
      )

    let salesforceReferralId: string
    try {
      salesforceReferralId = await send(contactId)
    } catch (err) {
      // A stale Contact link must not hold up the referral: send it without
      // one, and the next sync relinks the member.
      if (!contactId || !(err instanceof Error) || !CONTACT_REJECTED.test(err.message)) throw err
      console.error('Referral push: Submitted By refused, sending without it', referralId, err.message)
      salesforceReferralId = await send(null)
    }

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
