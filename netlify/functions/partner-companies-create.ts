import { Handler } from '@netlify/functions'
import { supabaseAdmin } from './utils/supabase-client'
import { requireAdmin } from './utils/auth-middleware'
import { PartnerCompanyCreateSchema } from './utils/validation'
import { errorResponse, json, preflight } from './utils/http'

/** Haven admins create a partner company. Team members are invited separately. */
const handler: Handler = requireAdmin(async (event) => {
  if (event.httpMethod === 'OPTIONS') return preflight('POST')
  if (event.httpMethod !== 'POST') return json(405, { message: 'Method not allowed' })

  try {
    const input = PartnerCompanyCreateSchema.parse(JSON.parse(event.body || '{}'))

    const { data, error } = await supabaseAdmin
      .from('partner_companies')
      .insert({
        name: input.name,
        salesforce_account_id: input.salesforce_account_id ?? null,
      })
      .select()
      .single()

    if (error) {
      // 23505 = unique violation (company name or Salesforce account already used)
      if (error.code === '23505') {
        return json(409, {
          message: 'A company with this name or Salesforce account already exists',
        })
      }
      console.error('Failed to create partner company:', error)
      return json(500, { message: 'Failed to create company' })
    }

    return json(201, { company: data })
  } catch (error) {
    return errorResponse(error, 'Error creating partner company')
  }
})

export { handler }
