import { schedule } from '@netlify/functions'
import { runPartnerSync } from './utils/partner-sync'

/** Scheduled functions are stopped after about 30 seconds; leave room to finish. */
const BUDGET_MS = 25000

/**
 * Hourly: resend referrals that never reached Salesforce, then copy referral
 * statuses, referral fee lines and payments back from it.
 */
export const handler = schedule('@hourly', async () => {
  const result = await runPartnerSync(BUDGET_MS)
  console.log('Partner sync:', JSON.stringify(result))
  return { statusCode: 200 }
})
