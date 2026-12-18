import { z } from 'zod'

// Property validation schema
export const PropertySchema = z.object({
  title: z.string().min(1, 'Title is required'),
  street_address: z.string().min(1, 'Street address is required'),
  city: z.string().min(1, 'City is required'),
  state: z.string().min(1, 'State is required'),
  zip_code: z.string().min(1, 'Zip code is required'),
  country: z.string().default('USA'),
  latitude: z.number().nullable().optional(),
  longitude: z.number().nullable().optional(),
  description: z.string().nullable().optional(),
  square_footage: z.number().int().positive().nullable().optional(),
  unit_type: z.string().nullable().optional(),
  beds: z.number().int().min(0).nullable().optional(),
  baths: z.number().min(0).nullable().optional(),
  laundry: z.string().nullable().optional(),
  pet_policy: z.string().nullable().optional(),
  parking: z.string().nullable().optional(),
  furnish_level: z.string().nullable().optional(),
  other_amenities: z.array(z.string()).nullable().optional(),
  landlord_name: z.string().nullable().optional(),
  landlord_email: z.preprocess(
    (val) => (val === '' ? null : val),
    z.string().email().nullable().optional()
  ),
  landlord_phone: z.string().nullable().optional(),
  monthly_rent: z.number().positive().nullable().optional(),
  cover_photo_url: z.string().url().nullable().optional(),
  media_gallery_urls: z.array(z.string().url()).nullable().optional(),
  listing_link: z.preprocess(
    (val) => (val === '' ? null : val),
    z.string().url().nullable().optional()
  ),
  property_level: z.string().nullable().optional(),
  featured: z.boolean().default(false),
  status: z.enum(['draft', 'published', 'archived']).default('draft'),
})

// Property submission schema
export const PropertySubmissionSchema = z.object({
  submitter_name: z.string().min(1),
  submitter_email: z.string().email(),
  submitter_phone: z.string().nullable().optional(),
  submission_data: z.record(z.string(), z.any()),
})

// Form submission schemas
export const InsuranceFormSchema = z.object({
  fullName: z.string().min(1, 'Full name is required'),
  email: z.string().email('Invalid email'),
  phone: z.string().min(1, 'Phone is required'),
  claimNumber: z.string().optional(),
  insuranceCompany: z.string().optional(),
  preferredLocation: z.string().optional(),
  moveInDate: z.string().optional(),
  numberOfOccupants: z.number().optional(),
  pets: z.boolean().optional(),
  petDetails: z.string().optional(),
  additionalNotes: z.string().optional(),
})

export const CorporateFormSchema = z.object({
  fullName: z.string().min(1, 'Full name is required'),
  email: z.string().email('Invalid email'),
  phone: z.string().min(1, 'Phone is required'),
  company: z.string().min(1, 'Company is required'),
  employeeId: z.string().optional(),
  relocationCity: z.string().min(1, 'City is required'),
  relocationState: z.string().min(1, 'State is required'),
  startDate: z.string().optional(),
  duration: z.string().optional(),
  numberOfOccupants: z.number().optional(),
  bedrooms: z.number().optional(),
  budget: z.number().optional(),
  additionalRequirements: z.string().optional(),
})

export const GovernmentFormSchema = z.object({
  fullName: z.string().min(1, 'Full name is required'),
  email: z.string().email('Invalid email'),
  phone: z.string().min(1, 'Phone is required'),
  agency: z.string().min(1, 'Agency is required'),
  contractNumber: z.string().optional(),
  location: z.string().min(1, 'Location is required'),
  checkInDate: z.string().optional(),
  checkOutDate: z.string().optional(),
  numberOfRooms: z.number().optional(),
  numberOfOccupants: z.number().optional(),
  specialRequirements: z.string().optional(),
})

export const ContactFormSchema = z.object({
  fullName: z.string().min(1, 'Full name is required'),
  email: z.string().email('Invalid email'),
  phone: z.string().optional(),
  subject: z.string().min(1, 'Subject is required'),
  message: z.string().min(1, 'Message is required'),
})

// User creation schema
export const CreateUserSchema = z.object({
  email: z.string().email('Invalid email address'),
  full_name: z.string().min(1, 'Full name is required'),
  role: z.enum(['admin', 'client']),
  use_temp_password: z.boolean().optional().default(false),
  temp_password: z.string()
    .min(8, 'Password must be at least 8 characters')
    .regex(/[A-Z]/, 'Must contain uppercase letter')
    .regex(/[a-z]/, 'Must contain lowercase letter')
    .regex(/[0-9]/, 'Must contain number')
    .optional(),
}).refine(
  (data) => !data.use_temp_password || (data.use_temp_password && data.temp_password),
  { message: 'Temporary password is required when use_temp_password is true', path: ['temp_password'] }
)

export type CreateUserInput = z.infer<typeof CreateUserSchema>

// Partner portal schemas
const emptyToNull = (val: unknown) => (typeof val === 'string' && val.trim() === '' ? null : val)

/** Optional Salesforce Account id: 15 or 18 letters and digits, blank for none. */
const salesforceAccountId = z.preprocess(
  emptyToNull,
  z
    .string()
    .trim()
    .regex(
      /^[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?$/,
      'Salesforce account ID must be 15 or 18 letters and numbers'
    )
    .nullable()
    .optional()
)

export const PartnerCompanyCreateSchema = z.object({
  name: z.string().trim().min(1, 'Company name is required').max(200),
  salesforce_account_id: salesforceAccountId,
})

export const PartnerCompanyUpdateSchema = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(1).max(200).optional(),
  salesforce_account_id: salesforceAccountId,
  is_active: z.boolean().optional(),
})

/** Largest invite batch one request may carry; the client sends longer lists in chunks. */
export const PARTNER_INVITE_BATCH_LIMIT = 25

export const PartnerInviteSchema = z.object({
  // Required for Haven admins; ignored for company admins, who can only invite to their own company.
  company_id: z.string().uuid().optional(),
  members: z
    .array(
      z.object({
        email: z.string().trim().toLowerCase().email('Invalid email address'),
        full_name: z.string().trim().max(200).optional().default(''),
        role: z.enum(['member', 'admin']).optional().default('member'),
      })
    )
    .min(1, 'At least one person is required')
    .max(PARTNER_INVITE_BATCH_LIMIT),
})

const optionalText = (max: number) =>
  z.preprocess(emptyToNull, z.string().trim().max(max).nullable().optional())

// Lengths match the Referral__c fields in Salesforce (checked in the sandbox
// 2026-12-07). Salesforce Email fields hold 80 characters and Phone fields 40.
export const ReferralCreateSchema = z
  .object({
    claim_number: optionalText(255),
    insured_first_name: optionalText(40),
    insured_last_name: optionalText(80),
    insured_phone: optionalText(40),
    insured_email: z.preprocess(
      emptyToNull,
      z.string().trim().toLowerCase().email('Invalid email address').max(80).nullable().optional()
    ),
    loss_address: optionalText(255),
    notes: optionalText(5000),
  })
  // Every field is optional (Haven's call, 2026-12-09: partners won't always
  // have the same details), but a referral must say something.
  .refine((data) => Object.values(data).some((value) => value), {
    message: 'Fill in at least one field',
  })

export type ReferralCreateInput = z.infer<typeof ReferralCreateSchema>

export const PartnerMemberRemoveSchema = z.object({
  user_id: z.string().uuid(),
})

export const PartnerMemberResendSchema = PartnerMemberRemoveSchema

export const PartnerMemberRoleSchema = z.object({
  user_id: z.string().uuid(),
  role: z.enum(['member', 'admin']),
})

export const PasswordResetRequestSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  captchaToken: z.string().max(4096).optional(),
})
