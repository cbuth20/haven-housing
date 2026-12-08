'use client'

import { PartnerAdminOnly } from '@/components/partner/PartnerAdminOnly'

export default function PortalReferralFeesPage() {
  return (
    <PartnerAdminOnly>
      <div className="max-w-4xl mx-auto space-y-5">
        <div>
          <h1 className="text-xl font-heading font-bold text-navy">Referral fees</h1>
          <p className="text-gray-600 mt-2">Referral fees earned and paid to your company.</p>
        </div>

        <div className="bg-white rounded-lg shadow-md text-center py-12 px-4">
          <p className="text-gray-900 font-medium">Referral fee reporting is not available yet</p>
          <p className="text-gray-500 text-sm mt-1">
            Monthly referral fee totals and payments will appear here.
          </p>
        </div>
      </div>
    </PartnerAdminOnly>
  )
}
