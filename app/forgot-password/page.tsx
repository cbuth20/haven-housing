'use client'

import { useRef, useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/common/Button'
import { Input } from '@/components/common/Input'
import { Honeypot, HONEYPOT_NAME } from '@/components/common/Honeypot'
import { Turnstile, TURNSTILE_ENABLED, type TurnstileHandle } from '@/components/common/Turnstile'

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('')
  const [captchaToken, setCaptchaToken] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sentTo, setSentTo] = useState<string | null>(null)
  const honeypotRef = useRef<HTMLInputElement>(null)
  const turnstileRef = useRef<TurnstileHandle>(null)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)

    if (TURNSTILE_ENABLED && !captchaToken) {
      setError('Please complete the verification below.')
      return
    }

    setIsSubmitting(true)
    try {
      const response = await fetch('/.netlify/functions/auth-reset-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          captchaToken: captchaToken || undefined,
          [HONEYPOT_NAME]: honeypotRef.current?.value || '',
        }),
      })
      if (!response.ok) {
        const data = await response.json().catch(() => ({}))
        throw new Error(data.message || 'Something went wrong. Please try again.')
      }
      setSentTo(email.trim())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.')
      // Turnstile tokens are single use.
      setCaptchaToken('')
      turnstileRef.current?.reset()
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-md w-full space-y-8">
        <div>
          <h1 className="mt-6 text-center text-3xl font-heading font-bold text-navy">
            Reset your password
          </h1>
          <p className="mt-2 text-center text-sm text-gray-600">
            Enter the email you sign in with and we&apos;ll send you a link to choose a new password.
          </p>
        </div>

        {sentTo ? (
          <div className="space-y-6">
            <div role="status" className="rounded-md bg-green-50 border border-green-200 p-4 text-sm text-green-800">
              If <strong>{sentTo}</strong> has an account, we sent a link to reset the password. Check
              your inbox and spam folder. The link works once and expires after a short time.
            </div>
            <p className="text-center text-sm text-gray-600">
              No email after a few minutes?{' '}
              <button
                type="button"
                onClick={() => {
                  setSentTo(null)
                  setCaptchaToken('')
                }}
                className="font-medium text-orange hover:text-orange-600"
              >
                Try again
              </button>
            </p>
          </div>
        ) : (
          <form className="space-y-6" onSubmit={handleSubmit}>
            {error && (
              <div role="alert" className="rounded-md bg-red-50 p-4 text-sm text-red-800">
                {error}
              </div>
            )}
            <Input
              label="Email address"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
              placeholder="you@example.com"
            />
            <Honeypot ref={honeypotRef} />
            <Turnstile
              ref={turnstileRef}
              onVerify={(token) => setCaptchaToken(token)}
              onExpire={() => setCaptchaToken('')}
            />
            <Button type="submit" variant="primary" size="lg" isLoading={isSubmitting} className="w-full">
              Send reset link
            </Button>
          </form>
        )}

        <div className="text-center">
          <Link href="/login" className="text-sm text-gray-600 hover:text-navy">
            Back to sign in
          </Link>
        </div>
      </div>
    </div>
  )
}
