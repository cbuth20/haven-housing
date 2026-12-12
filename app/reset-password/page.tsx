'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/hooks/useAuth'
import { useAuthStore } from '@/store/auth-store'
import { getLandingPath } from '@/lib/landing-path'
import { passwordProblem, RECOVERY_FLAG } from '@/lib/password-rules'
import { Button } from '@/components/common/Button'
import { Input } from '@/components/common/Input'
import { LoadingSpinner } from '@/components/common/LoadingSpinner'

/**
 * Where a password reset link lands, after /auth/callback has signed the
 * person in with it. Only reachable that way: someone who is merely signed in
 * is not offered a password change here without the old password.
 */
export default function ResetPasswordPage() {
  const router = useRouter()
  const { isLoading: authLoading, isAuthenticated } = useAuth()
  const sessionUserId = useAuthStore((s) => s.session?.user?.id ?? null)
  // Account the reset link was for; '' when there was none.
  const [linkUserId, setLinkUserId] = useState<string | null>(null)
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    // Session storage is only readable after mount, in the browser.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLinkUserId(sessionStorage.getItem(RECOVERY_FLAG) ?? '')
  }, [])

  // Only the account that opened the link gets the form.
  const fromLink = !!linkUserId && linkUserId === sessionUserId

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)

    const problem = passwordProblem(password)
    if (problem) {
      setError(problem)
      return
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match')
      return
    }

    setIsSubmitting(true)
    try {
      const { data, error: updateError } = await supabase.auth.updateUser({ password })
      if (updateError) throw updateError
      sessionStorage.removeItem(RECOVERY_FLAG)
      router.push(data.user ? await getLandingPath(data.user.id) : '/')
    } catch (err) {
      const message = err instanceof Error ? err.message : ''
      setError(
        /same|different/i.test(message)
          ? 'Choose a password different from your current one.'
          : message || 'Could not update your password. Please try again.'
      )
      setIsSubmitting(false)
    }
  }

  if (authLoading || linkUserId === null) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <LoadingSpinner size="lg" />
      </div>
    )
  }

  if (!isAuthenticated || !fromLink) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4">
        <div className="max-w-md text-center space-y-4">
          <h1 className="text-2xl font-heading font-bold text-navy">Reset link needed</h1>
          <p className="text-gray-600">
            Open the link from your password reset email to choose a new password. If it has
            expired, request a new one.
          </p>
          <Link href="/forgot-password" className="inline-block font-medium text-orange hover:text-orange-600">
            Request a reset link
          </Link>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 py-12 px-4">
      <div className="max-w-md w-full">
        <div className="text-center mb-8">
          <h1 className="text-2xl font-heading font-bold text-navy">Choose a new password</h1>
          <p className="mt-2 text-sm text-gray-600">You&apos;ll use it the next time you sign in.</p>
        </div>

        <div className="bg-white rounded-lg shadow-md p-6">
          <form onSubmit={handleSubmit} className="space-y-5">
            <Input
              label="New password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
              placeholder="Min 8 characters"
              helperText="Must be 8+ characters with uppercase, lowercase, and number"
              required
            />
            <Input
              label="Confirm new password"
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              autoComplete="new-password"
              placeholder="Confirm your password"
              required
            />

            {error && (
              <div role="alert" className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded text-sm">
                {error}
              </div>
            )}

            <Button type="submit" variant="primary" size="lg" isLoading={isSubmitting} className="w-full">
              Save new password
            </Button>
          </form>
        </div>
      </div>
    </div>
  )
}
