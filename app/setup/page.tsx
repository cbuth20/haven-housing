'use client'

import { Suspense, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { LoadingSpinner } from '@/components/common/LoadingSpinner'

/**
 * Where a new partner user lands from their emailed invitation. The link
 * lasts several days; this page trades it for a fresh one-time sign-in link
 * (partner-setup-link) and passes that to /auth/callback, which signs them in
 * and sends them to account setup.
 */
function SetupContent() {
  const router = useRouter()
  const token = useSearchParams().get('token') ?? ''
  // `linkDead`: the link itself won't work again (expired, replaced, already
  // used). Otherwise something went wrong on the way and trying again may work.
  const [failure, setFailure] = useState<{ message: string; linkDead: boolean } | null>(null)
  const [attempt, setAttempt] = useState(0)
  // Ask once per attempt. Each request makes a new sign-in link, which cancels
  // the one before it, so a second request (React runs effects twice in
  // development) would break the link the first one is about to use.
  const startedAttempt = useRef(-1)

  useEffect(() => {
    if (startedAttempt.current === attempt) return
    startedAttempt.current = attempt
    const run = async () => {
      if (!token) {
        setFailure({ message: 'This link is incomplete. Open it again from the email.', linkDead: true })
        return
      }
      let response: Response
      try {
        response = await fetch('/.netlify/functions/partner-setup-link', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token }),
        })
      } catch {
        setFailure({ message: 'Check your internet connection and try again.', linkDead: false })
        return
      }
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        const linkDead = response.status >= 400 && response.status < 500
        setFailure({
          message: (linkDead && data.message) || 'Something went wrong on our side. Please try again.',
          linkDead,
        })
        return
      }
      router.replace(`/auth/callback?token_hash=${encodeURIComponent(data.token_hash)}&type=magiclink`)
    }
    void run()
  }, [router, token, attempt])

  if (failure) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4">
        <div className="max-w-md text-center space-y-4">
          <h1 className="text-2xl font-heading font-bold text-navy">
            {failure.linkDead ? 'This link no longer works' : "We couldn't open your invitation"}
          </h1>
          <p className="text-gray-600">{failure.message}</p>
          <div className="flex flex-col items-center gap-2">
            {!failure.linkDead && (
              <button
                type="button"
                onClick={() => {
                  setFailure(null)
                  setAttempt((n) => n + 1)
                }}
                className="font-medium text-orange hover:text-orange-600"
              >
                Try again
              </button>
            )}
            <Link href="/login" className="font-medium text-orange hover:text-orange-600">
              Go to sign in
            </Link>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50">
      <div className="text-center space-y-4">
        <LoadingSpinner size="lg" />
        <p className="text-gray-600">Opening your invitation...</p>
      </div>
    </div>
  )
}

export default function SetupPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-gray-50">
          <LoadingSpinner size="lg" />
        </div>
      }
    >
      <SetupContent />
    </Suspense>
  )
}
