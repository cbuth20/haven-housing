import { describe, it, expect } from 'vitest'
import { buildReferralPayload, REFERRAL_EXTERNAL_ID_FIELD, type ReferralRow } from './referral-payload'

const referral: ReferralRow = {
  id: '11111111-2222-4333-8444-555555555555',
  claim_number: 'CLM-1001',
  insured_first_name: 'Jane',
  insured_last_name: 'Doe',
  insured_phone: '302-555-0100',
  insured_email: 'jane@example.com',
  loss_address: '1 Main St, Wilmington, DE 19801',
  notes: 'Two adults, one dog.',
  created_at: '2026-12-07T16:47:34+00:00',
}

describe('buildReferralPayload', () => {
  it('maps every form field to its Salesforce field', () => {
    expect(
      buildReferralPayload(referral, '001000000000001AAA', {
        email: 'member@acme.com',
        full_name: 'Sam Member',
      })
    ).toEqual({
      Partner__c: '001000000000001AAA',
      Submitted_By_Email__c: 'member@acme.com',
      Submitted_By_Name__c: 'Sam Member',
      Submitted_At__c: '2026-12-07T16:47:34.000Z',
      Claim_Number__c: 'CLM-1001',
      Insured_First_Name__c: 'Jane',
      Insured_Last_Name__c: 'Doe',
      Insured_Phone__c: '302-555-0100',
      Insured_Email__c: 'jane@example.com',
      Loss_Address__c: '1 Main St, Wilmington, DE 19801',
      Notes__c: 'Two adults, one dog.',
    })
  })

  it('leaves the external ID out of the body', () => {
    const payload = buildReferralPayload(referral, '001000000000001AAA', null)
    expect(payload).not.toHaveProperty(REFERRAL_EXTERNAL_ID_FIELD)
  })

  it('fits the submitter to the Salesforce field sizes', () => {
    const payload = buildReferralPayload(referral, '001000000000001AAA', {
      email: `${'a'.repeat(80)}@acme.com`,
      full_name: 'N'.repeat(150),
    })
    expect(payload.Submitted_By_Email__c).toBeNull()
    expect(payload.Submitted_By_Name__c).toHaveLength(120)
  })

  it('sends null for optional fields that were left blank and for a removed submitter', () => {
    const payload = buildReferralPayload(
      {
        ...referral,
        claim_number: null,
        insured_first_name: null,
        insured_last_name: null,
        insured_phone: null,
        loss_address: null,
        notes: null,
      },
      '001000000000001AAA',
      null
    )
    expect(payload.Claim_Number__c).toBeNull()
    expect(payload.Insured_First_Name__c).toBeNull()
    expect(payload.Insured_Last_Name__c).toBeNull()
    expect(payload.Insured_Phone__c).toBeNull()
    expect(payload.Loss_Address__c).toBeNull()
    expect(payload.Notes__c).toBeNull()
    expect(payload.Submitted_By_Email__c).toBeNull()
    expect(payload.Submitted_By_Name__c).toBeNull()
  })

  it('sets Submitted By only when the submitter has a Contact', () => {
    const submitter = { email: 'member@acme.com', full_name: 'Sam Member' }
    expect(buildReferralPayload(referral, '001000000000001AAA', submitter, '003000000000001AAA'))
      .toMatchObject({ Submitted_By__c: '003000000000001AAA' })
    // Absent, not null: a null would clear a Contact Haven's team chose.
    expect(buildReferralPayload(referral, '001000000000001AAA', submitter)).not.toHaveProperty(
      'Submitted_By__c'
    )
  })
})
