'use client'

import Link from 'next/link'
import { usePartnerMembership } from '@/hooks/usePartnerMembership'

/**
 * Hides a portal page from members. This is presentation only: the data
 * behind these pages is protected by row level security and the Netlify
 * functions, so a member who reaches the URL still gets nothing.
 */
export function PartnerAdminOnly({ children }: { children: React.ReactNode }) {
  const { isLoading, isPartnerAdmin } = usePartnerMembership()

  if (isLoading) return null

  if (!isPartnerAdmin) {
    return (
      <div className="max-w-md mx-auto text-center py-16 space-y-3">
        <h1 className="text-xl font-heading font-bold text-navy">Admins only</h1>
        <p className="text-gray-600">This page is available to your company&apos;s portal admins.</p>
        <Link href="/portal" className="inline-block font-medium text-orange hover:text-orange-600">
          Back to referrals
        </Link>
      </div>
    )
  }

  return <>{children}</>
}
