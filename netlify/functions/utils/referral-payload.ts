/**
 * Maps a portal referral to the Salesforce Referral object (Referral__c).
 *
 * Kept free of database and network imports so it can be unit tested.
 */

export const REFERRAL_OBJECT = 'Referral__c'
/** External ID on Referral__c. Holds the portal row id, so a repeated push updates the same record. */
export const REFERRAL_EXTERNAL_ID_FIELD = 'Portal_Referral_Id__c'

/** Salesforce Email fields hold 80 characters; Submitted_By_Name__c is Text(120). */
const SUBMITTER_EMAIL_MAX = 80
const SUBMITTER_NAME_MAX = 120

export interface ReferralRow {
  id: string
  claim_number: string | null
  insured_first_name: string | null
  insured_last_name: string | null
  insured_phone: string | null
  insured_email: string | null
  loss_address: string | null
  notes: string | null
  created_at: string
}

export interface ReferralSubmitter {
  email: string
  full_name: string | null
}

/**
 * Fields for the upsert body. The external ID is not included: Salesforce
 * takes it from the request URL and rejects it in the body.
 */
export function buildReferralPayload(
  referral: ReferralRow,
  salesforceAccountId: string,
  submitter: ReferralSubmitter | null,
  submitterContactId: string | null = null
): Record<string, string | null> {
  return {
    // Only when known: sending null would clear a Contact Haven's team chose.
    ...(submitterContactId ? { Submitted_By__c: submitterContactId } : {}),
    // The company always comes from the signed-in user's membership, never from the form.
    Partner__c: salesforceAccountId,
    // The submitter's details come from their profile, not the form, so they are
    // fitted to the Salesforce field sizes here rather than failing the push.
    Submitted_By_Email__c:
      submitter && submitter.email.length <= SUBMITTER_EMAIL_MAX ? submitter.email : null,
    Submitted_By_Name__c: submitter?.full_name?.slice(0, SUBMITTER_NAME_MAX) ?? null,
    Submitted_At__c: new Date(referral.created_at).toISOString(),
    Claim_Number__c: referral.claim_number,
    Insured_First_Name__c: referral.insured_first_name,
    Insured_Last_Name__c: referral.insured_last_name,
    Insured_Phone__c: referral.insured_phone,
    Insured_Email__c: referral.insured_email,
    Loss_Address__c: referral.loss_address,
    Notes__c: referral.notes,
  }
}
