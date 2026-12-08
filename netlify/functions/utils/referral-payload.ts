/**
 * Maps a portal referral to the Salesforce Referral object (Referral__c).
 *
 * Kept free of database and network imports so it can be unit tested.
 */

export const REFERRAL_OBJECT = 'Referral__c'
/** External ID on Referral__c. Holds the portal row id, so a repeated push updates the same record. */
export const REFERRAL_EXTERNAL_ID_FIELD = 'Portal_Referral_Id__c'

export interface ReferralRow {
  id: string
  claim_number: string | null
  insured_first_name: string
  insured_last_name: string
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
  submitter: ReferralSubmitter | null
): Record<string, string | null> {
  return {
    // The company always comes from the signed-in user's membership, never from the form.
    Partner__c: salesforceAccountId,
    Submitted_By_Email__c: submitter?.email ?? null,
    Submitted_By_Name__c: submitter?.full_name ?? null,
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
