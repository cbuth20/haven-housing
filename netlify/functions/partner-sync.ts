import { Handler } from '@netlify/functions'
import { requireAdmin } from './utils/auth-middleware'
import { runPartnerSync } from './utils/partner-sync'
import { json, preflight } from './utils/http'

/** Netlify stops a request after about 10 seconds; leave room to answer. */
const BUDGET_MS = 7000

/**
 * A Haven admin runs the partner sync now instead of waiting for the hourly
 * run. Same work as partner-sync-scheduled.
 */
const handler: Handler = requireAdmin(async (event) => {
  if (event.httpMethod === 'OPTIONS') return preflight('POST')
  if (event.httpMethod !== 'POST') return json(405, { message: 'Method not allowed' })

  const result = await runPartnerSync(BUDGET_MS)
  if (!result.configured) {
    return json(503, { message: 'Salesforce is not configured for the portal' })
  }
  return json(200, { result })
})

export { handler }
