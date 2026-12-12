'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useAuth } from '@/hooks/useAuth'
import { usePartnerMembership } from '@/hooks/usePartnerMembership'
import { LoadingSpinner } from '@/components/common/LoadingSpinner'
import {
  ArrowRightOnRectangleIcon,
  Bars3Icon,
  BanknotesIcon,
  ClipboardDocumentListIcon,
  HomeIcon,
  UsersIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline'

export default function PortalLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter()
  const pathname = usePathname()
  const { signOut, isAdmin } = useAuth()
  const {
    user,
    isAuthenticated,
    isLoading,
    profileMissing,
    company,
    isPartnerMember,
    isPartnerAdmin,
    companyInactive,
  } = usePartnerMembership()
  const [sidebarOpen, setSidebarOpen] = useState(false)

  useEffect(() => {
    if (isLoading) return
    if (!isAuthenticated) {
      router.push('/login')
    } else if (user && !user.is_onboarded) {
      router.push('/onboard')
    }
  }, [isLoading, isAuthenticated, user, router])

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <LoadingSpinner size="lg" />
      </div>
    )
  }

  if (!isAuthenticated || (user && !user.is_onboarded)) {
    return null
  }

  if (profileMissing) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4">
        <div className="max-w-md text-center space-y-4">
          <h1 className="text-2xl font-heading font-bold text-navy">We couldn&apos;t load your account</h1>
          <p className="text-gray-600">
            Try again in a moment. If it keeps happening, contact Haven Housing Solutions.
          </p>
          <div className="flex justify-center gap-6">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="font-medium text-orange hover:text-orange-600"
            >
              Try again
            </button>
            <button
              type="button"
              onClick={() => signOut().finally(() => router.push('/login'))}
              className="font-medium text-gray-600 hover:text-gray-800"
            >
              Sign out
            </button>
          </div>
        </div>
      </div>
    )
  }

  if (!isPartnerMember) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4">
        <div className="max-w-md text-center space-y-4">
          <h1 className="text-2xl font-heading font-bold text-navy">No portal access</h1>
          <p className="text-gray-600">
            {isAdmin
              ? 'Haven staff accounts manage partner companies from the admin dashboard.'
              : companyInactive
                ? 'Portal access for your company is turned off. Contact Haven Housing Solutions if you think this is a mistake.'
                : 'This account is not linked to a partner company. If you think it should be, contact your company admin or Haven Housing Solutions.'}
          </p>
          <Link
            href={isAdmin ? '/admin/partners' : '/'}
            className="inline-block font-medium text-orange hover:text-orange-600"
          >
            {isAdmin ? 'Go to Partners' : 'Back to home'}
          </Link>
        </div>
      </div>
    )
  }

  const handleSignOut = async () => {
    try {
      await signOut()
    } catch (error) {
      console.error('Sign out error:', error)
    }
    router.push('/')
  }

  const navigation = [
    { name: 'Referrals', href: '/portal', icon: ClipboardDocumentListIcon },
    ...(isPartnerAdmin
      ? [
          { name: 'Referral Fees', href: '/portal/referral-fees', icon: BanknotesIcon },
          { name: 'Team', href: '/portal/team', icon: UsersIcon },
        ]
      : []),
    { name: 'Haven website', href: '/', icon: HomeIcon },
  ]

  const sidebarContent = (
    <>
      <div className="p-6 border-b border-navy-700">
        <p className="text-xl font-heading font-bold text-white">Haven Housing</p>
        <p className="text-xs text-gray-300 mt-1 uppercase tracking-wider">Partner Portal</p>
      </div>

      <nav className="flex-1 px-4 py-6 space-y-1 overflow-y-auto" aria-label="Portal">
        {navigation.map((item) => {
          const Icon = item.icon
          const current =
            pathname === item.href ||
            (item.href === '/portal' && !!pathname?.startsWith('/portal/referrals'))
          return (
            <Link
              key={item.name}
              href={item.href}
              onClick={() => setSidebarOpen(false)}
              aria-current={current ? 'page' : undefined}
              className={`flex items-center gap-3 px-4 py-3 rounded-lg text-sm font-medium transition-colors ${
                current ? 'bg-navy-700 text-white' : 'text-gray-300 hover:bg-navy-700 hover:text-white'
              }`}
            >
              <Icon className="h-5 w-5" />
              {item.name}
            </Link>
          )
        })}
      </nav>

      <div className="px-4 py-4 border-t border-navy-700">
        <p className="px-4 text-sm font-medium text-white truncate">{company?.name}</p>
        <p className="px-4 text-xs text-gray-300 truncate">{user?.email}</p>
        <button
          type="button"
          onClick={handleSignOut}
          className="mt-3 w-full flex items-center gap-3 px-4 py-2 rounded-lg text-sm font-medium text-gray-300 hover:bg-navy-700 hover:text-white"
        >
          <ArrowRightOnRectangleIcon className="h-5 w-5" />
          Sign out
        </button>
      </div>
    </>
  )

  return (
    <div className="min-h-screen bg-gray-50">
      <div className="lg:hidden bg-navy text-white flex items-center justify-between px-4 py-3">
        <p className="text-lg font-heading font-bold">Partner Portal</p>
        <button
          type="button"
          onClick={() => setSidebarOpen(!sidebarOpen)}
          aria-label={sidebarOpen ? 'Close menu' : 'Open menu'}
          className="p-1.5 rounded-lg hover:bg-navy-700"
        >
          {sidebarOpen ? <XMarkIcon className="h-6 w-6" /> : <Bars3Icon className="h-6 w-6" />}
        </button>
      </div>

      {sidebarOpen && (
        <div className="lg:hidden fixed inset-0 z-40">
          <div className="fixed inset-0 bg-black/50" onClick={() => setSidebarOpen(false)} />
          <div className="fixed inset-y-0 left-0 w-64 bg-navy flex flex-col z-50">{sidebarContent}</div>
        </div>
      )}

      <div className="flex h-[calc(100vh-52px)] lg:h-screen overflow-hidden">
        <div className="hidden lg:flex w-64 bg-navy flex-shrink-0 flex-col">{sidebarContent}</div>
        <main className="flex-1 overflow-y-auto">
          <div className="p-4 sm:p-6 lg:p-8">{children}</div>
        </main>
      </div>
    </div>
  )
}
