import { schedule } from '@netlify/functions'
import { runPartnerSync } from './utils/partner-sync'

/**
 * Hourly: resend referrals that never reached Salesforce, then copy referral
 * statuses, referral fee lines and payments back from it.
 */
export const handler = schedule('@hourly', async () => {
  const result = await runPartnerSync()
  console.log('Partner sync:', JSON.stringify(result))
  return { statusCode: 200 }
})
