'use client'

import { Suspense, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { usePartnerMembership } from '@/hooks/usePartnerMembership'
import { LoadingSpinner } from '@/components/common/LoadingSpinner'
import { fetchReferrals } from '@/lib/partner-api'
import type { Referral } from '@/types/partner'

const STATUS_STYLE: Record<string, string> = {
  Received: 'bg-gray-100 text-gray-800',
  'In Progress': 'bg-blue-100 text-blue-800',
  Placed: 'bg-green-100 text-green-800',
  'Not Placed': 'bg-amber-100 text-amber-800',
  'Already Received': 'bg-purple-100 text-purple-800',
}

/** Partner-facing wording where Salesforce's status name doesn't fit. */
const STATUS_LABEL: Record<string, string> = {
  // A claim Haven already had (the carrier sent it first). Earns no fee
  // unless Haven credits the partner, which moves it back to the normal flow.
  'Already Received': 'Already in progress with HHS',
}

function formatDate(value: string) {
  return new Date(value).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

const newReferralLink =
  'inline-flex items-center justify-center font-medium rounded-lg px-3 py-1.5 text-sm bg-navy hover:bg-navy-700 text-white transition-colors focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-navy'

function ReferralsContent() {
  const { isPartnerAdmin } = usePartnerMembership()
  const router = useRouter()
  const submittedParam = useSearchParams().get('submitted') === '1'
  // Shown once: kept in state, and dropped from the address so a reload or a
  // Back visit doesn't show it again.
  const [justSubmitted] = useState(submittedParam)
  useEffect(() => {
    if (submittedParam) router.replace('/portal', { scroll: false })
  }, [submittedParam, router])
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
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-heading font-bold text-navy">Referrals</h1>
          <p className="text-gray-600 mt-2">
            {isPartnerAdmin
              ? 'Every referral from your company, including ones phoned in to our team.'
              : 'Your referrals, including ones you phoned in to our team.'}
          </p>
        </div>
        <Link href="/portal/referrals/new" className={newReferralLink}>
          New referral
        </Link>
      </div>

      {justSubmitted && (
        <div role="status" className="bg-green-50 border border-green-200 text-green-700 px-4 py-3 rounded">
          Referral submitted. Our team has it and will reach out to the insured.
        </div>
      )}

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
                    <th scope="col" className="px-4 py-3">Insured</th>
                    {/* Dropped on a phone so the status stays on screen. */}
                    <th scope="col" className="hidden md:table-cell px-4 py-3">Claim number</th>
                    {isPartnerAdmin && (
                      <th scope="col" className="hidden md:table-cell px-4 py-3">Submitted by</th>
                    )}
                    <th scope="col" className="px-4 py-3">Submitted</th>
                    <th scope="col" className="px-4 py-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {referrals.map((r) => (
                    <tr key={r.id}>
                      <td className="px-4 py-3 font-medium text-gray-900">
                        {[r.insured_first_name, r.insured_last_name].filter(Boolean).join(' ') || (
                          <span className="font-normal text-gray-400">Name not given</span>
                        )}
                        {r.source === 'phone' && (
                          <span className="ml-2 inline-flex items-center px-2 py-0.5 rounded text-xs font-normal bg-gray-100 text-gray-600">
                            Phoned in
                          </span>
                        )}
                      </td>
                      <td className="hidden md:table-cell px-4 py-3 text-gray-700">
                        {r.claim_number || <span className="text-gray-400">None</span>}
                      </td>
                      {isPartnerAdmin && (
                        <td className="hidden md:table-cell px-4 py-3 text-gray-700">
                          {r.submitter_name ? (
                            <>
                              {r.submitter_name}
                              {r.submitter_left && <span className="text-gray-400"> (former team member)</span>}
                            </>
                          ) : r.source === 'phone' ? (
                            // Haven's team chose no one on the team, or someone not on the portal.
                            <span className="text-gray-400">Not named</span>
                          ) : (
                            <span className="text-gray-400">Former team member</span>
                          )}
                        </td>
                      )}
                      <td className="px-4 py-3 text-gray-700">{formatDate(r.created_at)}</td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${
                            STATUS_STYLE[r.status] ?? 'bg-gray-100 text-gray-800'
                          }`}
                        >
                          {STATUS_LABEL[r.status] ?? r.status}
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

export default function PortalReferralsPage() {
  // useSearchParams needs a Suspense boundary for the static build.
  return (
    <Suspense>
      <ReferralsContent />
    </Suspense>
  )
}
