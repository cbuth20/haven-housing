'use client'

import { useState, useEffect, Suspense } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { useAuth } from '@/hooks/useAuth'
import { supabase } from '@/lib/supabase'
import { getLandingPath } from '@/lib/landing-path'
import { Button } from '@/components/common/Button'
import { Input } from '@/components/common/Input'

function LoginContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { signIn, isAuthenticated } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState('')

  // Redirect when authenticated (after signIn or if already logged in)
  // Partner company users land in the portal; everyone else on the home page.
  useEffect(() => {
    if (!isAuthenticated) return

    let canceled = false
    supabase.auth
      .getSession()
      .then(async ({ data: { session } }) => {
        const path = session?.user ? await getLandingPath(session.user.id) : '/'
        // Staff keep landing on the home page, as before.
        if (!canceled) router.push(path === '/portal' ? path : '/')
      })
      .catch(() => {
        if (!canceled) router.push('/')
      })

    return () => {
      canceled = true
    }
  }, [isAuthenticated, router])

  // Check for magic link error in URL params
  useEffect(() => {
    const urlError = searchParams.get('error')
    if (urlError === 'invalid_link') {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- sync the magic-link error from the URL
      setError('Your sign-in link is invalid or expired. Please request a new one.')
    }
  }, [searchParams])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setIsLoading(true)

    try {
      await signIn(email, password)
      // Don't redirect here — the useEffect above handles it
      // when onAuthStateChange updates isAuthenticated
    } catch (err: any) {
      setError(err.message || 'Failed to sign in')
      setIsLoading(false)
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-md w-full space-y-8">
        <div>
          <h2 className="mt-6 text-center text-3xl font-heading font-bold text-navy">
            Sign in to Haven Housing
          </h2>
          <p className="mt-2 text-center text-sm text-gray-600">
            Or{' '}
            <Link href="/register" className="font-medium text-orange hover:text-orange-600">
              create a new account
            </Link>
          </p>
        </div>
        <form className="mt-8 space-y-6" onSubmit={handleSubmit}>
          {error && (
            <div className="rounded-md bg-red-50 p-4">
              <div className="text-sm text-red-800">{error}</div>
            </div>
          )}
          <div className="space-y-4">
            <Input
              label="Email address"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
              placeholder="you@example.com"
            />
            <Input
              label="Password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoComplete="current-password"
              placeholder="Enter your password"
            />
            <div className="text-right">
              <Link href="/forgot-password" className="text-sm font-medium text-orange hover:text-orange-600">
                Forgot your password?
              </Link>
            </div>
          </div>

          <div>
            <Button
              type="submit"
              variant="primary"
              size="lg"
              isLoading={isLoading}
              className="w-full"
            >
              Sign in
            </Button>
          </div>

          <div className="text-center">
            <Link
              href="/"
              className="text-sm text-gray-600 hover:text-navy"
            >
              Back to home
            </Link>
          </div>
        </form>
      </div>
    </div>
  )
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginContent />
    </Suspense>
  )
}
