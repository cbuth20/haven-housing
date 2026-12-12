import { describe, it, expect } from 'vitest'
import { ReferralCreateSchema } from './validation'

const BLANK = {
  claim_number: '',
  insured_first_name: '',
  insured_last_name: '',
  insured_phone: '',
  insured_email: '',
  loss_address: '',
  notes: '',
}

describe('ReferralCreateSchema', () => {
  it('accepts any single field on its own', () => {
    for (const [field, value] of Object.entries({
      claim_number: 'CLM-1',
      insured_first_name: 'Jane',
      insured_last_name: 'Doe',
      insured_phone: '302-555-0100',
      insured_email: 'jane@example.com',
      loss_address: '1 Main St',
      notes: 'Family of four, one dog',
    })) {
      const parsed = ReferralCreateSchema.parse({ ...BLANK, [field]: value })
      expect(parsed[field as keyof typeof parsed]).toBe(value)
    }
  })

  it('turns blank fields into null', () => {
    const parsed = ReferralCreateSchema.parse({ ...BLANK, insured_last_name: 'Doe', insured_first_name: '  ' })
    expect(parsed.insured_first_name).toBeNull()
    expect(parsed.insured_phone).toBeNull()
    expect(parsed.insured_email).toBeNull()
  })

  it('refuses a referral with nothing filled in', () => {
    expect(ReferralCreateSchema.safeParse(BLANK).success).toBe(false)
    expect(ReferralCreateSchema.safeParse({ ...BLANK, notes: '   ' }).success).toBe(false)
    expect(ReferralCreateSchema.safeParse({}).success).toBe(false)
  })

  it('still checks the email format and field lengths', () => {
    expect(ReferralCreateSchema.safeParse({ ...BLANK, insured_email: 'not-an-email' }).success).toBe(false)
    expect(ReferralCreateSchema.safeParse({ ...BLANK, insured_first_name: 'x'.repeat(41) }).success).toBe(false)
  })
})
