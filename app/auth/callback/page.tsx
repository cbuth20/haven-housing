'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { getLandingPath } from '@/lib/landing-path'
import { RECOVERY_FLAG } from '@/lib/password-rules'
import { LoadingSpinner } from '@/components/common/LoadingSpinner'
import { Suspense } from 'react'

interface LinkFailure {
  isRecovery: boolean
  signedInAs: string | null
  continueTo: string
}

function CallbackContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const [failure, setFailure] = useState<LinkFailure | null>(null)

  useEffect(() => {
    /**
     * Someone already signed in would otherwise be bounced from /login to
     * their own pages with no word that the link didn't work, so say so here.
     */
    const showFailure = async () => {
      const { data } = await supabase.auth.getSession()
      if (!data.session) {
        router.push('/login?error=invalid_link')
        return
      }
      setFailure({
        isRecovery: searchParams.get('type') === 'recovery',
        signedInAs: data.session.user.email ?? null,
        continueTo: await getLandingPath(data.session.user.id),
      })
    }

    const handleCallback = async () => {
      const tokenHash = searchParams.get('token_hash')
      const type = searchParams.get('type')

      if (!tokenHash) {
        router.push('/login?error=invalid_link')
        return
      }

      try {
        const { error: verifyError } = await supabase.auth.verifyOtp({
          token_hash: tokenHash,
          type: type === 'recovery' ? 'recovery' : 'magiclink',
        })

        if (verifyError) {
          console.error('OTP verification failed:', verifyError)
          await showFailure()
          return
        }

        // Check if user needs onboarding
        const { data: { user } } = await supabase.auth.getUser()
        if (user) {
          const { data: profile } = await supabase
            .from('user_profiles')
            .select('is_onboarded')
            .eq('id', user.id)
            .single()

          // Not set up yet: account setup chooses the password, reset link or not.
          if (profile && !profile.is_onboarded) {
            router.push('/onboard')
            return
          }

          if (type === 'recovery') {
            sessionStorage.setItem(RECOVERY_FLAG, user.id)
            router.push('/reset-password')
            return
          }

          // Haven staff go to the admin dashboard, partner users to the portal.
          router.push(await getLandingPath(user.id))
          return
        }

        router.push('/admin')
      } catch (err) {
        console.error('Callback error:', err)
        await showFailure().catch(() => router.push('/login?error=invalid_link'))
      }
    }

    handleCallback()
  }, [router, searchParams])

  if (failure) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4">
        <div className="max-w-md text-center space-y-4">
          <h1 className="text-2xl font-heading font-bold text-navy">This link no longer works</h1>
          <p className="text-gray-600">
            It has expired or was already used.
            {failure.signedInAs && <> You&apos;re still signed in as {failure.signedInAs}.</>}
          </p>
          <div className="flex flex-col items-center gap-2">
            <Link href={failure.continueTo} className="font-medium text-orange hover:text-orange-600">
              Continue as {failure.signedInAs ?? 'this account'}
            </Link>
            {failure.isRecovery && (
              <Link href="/forgot-password" className="font-medium text-orange hover:text-orange-600">
                Request a new reset link
              </Link>
            )}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50">
      <div className="text-center space-y-4">
        <LoadingSpinner size="lg" />
        <p className="text-gray-600">Verifying your sign-in link...</p>
      </div>
    </div>
  )
}

export default function AuthCallbackPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-gray-50">
          <LoadingSpinner size="lg" />
        </div>
      }
    >
      <CallbackContent />
    </Suspense>
  )
}
