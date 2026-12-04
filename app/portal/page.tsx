'use client'

import { useEffect, useState } from 'react'
import { usePartnerMembership } from '@/hooks/usePartnerMembership'
import { LoadingSpinner } from '@/components/common/LoadingSpinner'
import { fetchReferrals } from '@/lib/partner-api'
import type { Referral } from '@/types/partner'

function formatDate(value: string) {
  return new Date(value).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

export default function PortalReferralsPage() {
  const { isPartnerAdmin } = usePartnerMembership()
  const [referrals, setReferrals] = useState<Referral[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let canceled = false
    fetchReferrals()
      .then((data) => {
        if (!canceled) setReferrals(data)
      })
      .catch((err) => {
        if (!canceled) setError(err.message || 'Failed to load referrals')
      })
    return () => {
      canceled = true
    }
  }, [])

  return (
    <div className="max-w-6xl mx-auto space-y-5">
      <div>
        <h1 className="text-xl font-heading font-bold text-navy">Referrals</h1>
        <p className="text-gray-600 mt-2">
          {isPartnerAdmin
            ? 'Every referral your company has submitted.'
            : 'The referrals you have submitted.'}
        </p>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded">{error}</div>
      )}

      {!referrals && !error && (
        <div className="flex items-center justify-center py-12">
          <LoadingSpinner size="lg" />
        </div>
      )}

      {referrals && (
        <div className="bg-white rounded-lg shadow-md overflow-hidden">
          {referrals.length === 0 ? (
            <div className="text-center py-12 px-4">
              <p className="text-gray-900 font-medium">No referrals yet</p>
              <p className="text-gray-500 text-sm mt-1">
                Referrals you submit will appear here with their current status.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-gray-200 text-sm">
                <thead>
                  <tr className="text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    <th scope="col" className="px-4 py-3">Claim number</th>
                    <th scope="col" className="px-4 py-3">Submitted</th>
                    <th scope="col" className="px-4 py-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {referrals.map((r) => (
                    <tr key={r.id}>
                      <td className="px-4 py-3 font-medium text-gray-900">
                        {r.claim_number || <span className="text-gray-400">None</span>}
                      </td>
                      <td className="px-4 py-3 text-gray-700">{formatDate(r.created_at)}</td>
                      <td className="px-4 py-3">
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-800 capitalize">
                          {r.status.replace(/_/g, ' ')}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
