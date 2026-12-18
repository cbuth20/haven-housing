import { Handler } from '@netlify/functions'
import { supabaseAdmin } from './utils/supabase-client'
import { requireAdmin } from './utils/auth-middleware'
import { PartnerCompanyUpdateSchema } from './utils/validation'
import { errorResponse, json, preflight } from './utils/http'

/**
 * Haven admins rename a partner company, link it to a Salesforce account, or
 * deactivate it. Deactivating cuts off portal access for the whole team
 * without deleting anything.
 */
const handler: Handler = requireAdmin(async (event) => {
  if (event.httpMethod === 'OPTIONS') return preflight('POST')
  if (event.httpMethod !== 'POST') return json(405, { message: 'Method not allowed' })

  try {
    const { id, ...parsed } = PartnerCompanyUpdateSchema.parse(JSON.parse(event.body || '{}'))

    // Only send fields the request actually set; null is a real value (clears the link).
    const changes = Object.fromEntries(
      Object.entries(parsed).filter(([, value]) => value !== undefined)
    )

    if (Object.keys(changes).length === 0) {
      return json(400, { message: 'Nothing to update' })
    }

    const { data, error } = await supabaseAdmin
      .from('partner_companies')
      .update(changes)
      .eq('id', id)
      .select()
      .maybeSingle()

    if (error) {
      if (error.code === '23505') {
        return json(409, {
          message: 'A company with this name or Salesforce account already exists',
        })
      }
      console.error('Failed to update partner company:', error)
      return json(500, { message: 'Failed to update company' })
    }

    if (!data) return json(404, { message: 'Company not found' })

    // The program came from the old account. Drop it so the old account's
    // type and amount aren't shown against the new link; the next sync reads
    // the new account's.
    if ('salesforce_account_id' in changes) {
      const { error: programError } = await supabaseAdmin.from('partner_fee_programs').delete().eq('company_id', id)
      if (programError) console.error('Failed to clear fee program after relinking:', programError)
    }

    return json(200, { company: data })
  } catch (error) {
    return errorResponse(error, 'Error updating partner company')
  }
})

export { handler }
