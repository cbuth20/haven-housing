'use client'

import { Suspense, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useAuthStore } from '@/store/auth-store'
import { passwordProblem } from '@/lib/password-rules'
import { Button } from '@/components/common/Button'
import { Input } from '@/components/common/Input'
import { LoadingSpinner } from '@/components/common/LoadingSpinner'

interface InvitePreview {
  email: string
  full_name: string | null
  company_name: string
}

async function callAccept(body: Record<string, string>): Promise<Record<string, unknown>> {
  const response = await fetch('/.netlify/functions/partner-invite-accept', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.message || 'Something went wrong. Please try again.')
  return data
}

/**
 * Where an existing website account lands from its emailed invitation to a
 * partner company. Choosing a password here joins the company and signs the
 * account out everywhere else (see partner-invite-accept).
 */
function JoinContent() {
  const router = useRouter()
  const token = useSearchParams().get('token') ?? ''
  const signIn = useAuthStore((s) => s.signIn)

  const [invite, setInvite] = useState<InvitePreview | null>(null)
  const [linkError, setLinkError] = useState<string | null>(null)
  const [fullName, setFullName] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let canceled = false
    const load = async () => {
      if (!token) throw new Error('This link is incomplete. Open it again from the email.')
      const data = (await callAccept({ action: 'preview', token })) as unknown as InvitePreview
      if (canceled) return
      setInvite(data)
      setFullName(data.full_name ?? '')
    }
    load().catch((err) => {
      if (!canceled) setLinkError(err instanceof Error ? err.message : 'This link no longer works.')
    })
    return () => {
      canceled = true
    }
  }, [token])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)

    if (!fullName.trim()) {
      setError('Enter your full name')
      return
    }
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
      const data = await callAccept({ action: 'accept', token, password, full_name: fullName.trim() })
      await signIn(data.email as string, password)
      router.push('/portal')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.')
      setIsSubmitting(false)
    }
  }

  if (linkError) {
    return (
      <div className="max-w-md text-center space-y-4">
        <h1 className="text-2xl font-heading font-bold text-navy">This link no longer works</h1>
        <p className="text-gray-600">{linkError}</p>
        <Link href="/login" className="font-medium text-orange hover:text-orange-600">
          Go to sign in
        </Link>
      </div>
    )
  }

  if (!invite) return <LoadingSpinner />

  return (
    <div className="max-w-md w-full space-y-8">
      <div>
        <h1 className="mt-6 text-center text-3xl font-heading font-bold text-navy">
          Join {invite.company_name}
        </h1>
        <p className="mt-2 text-center text-sm text-gray-600">
          You&apos;re joining the Haven Housing Solutions referral portal with your account,{' '}
          <strong>{invite.email}</strong>.
        </p>
      </div>

      <form className="space-y-6" onSubmit={handleSubmit}>
        {error && (
          <div role="alert" className="rounded-md bg-red-50 p-4 text-sm text-red-800">
            {error}
          </div>
        )}
        <Input
          label="Full name"
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          required
          maxLength={120}
          autoComplete="name"
        />
        <Input
          label="Password"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          autoComplete="new-password"
          helperText="To keep your current password, type it here. At least 8 characters, with an uppercase letter, a lowercase letter and a number."
        />
        <Input
          label="Confirm password"
          type="password"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          required
          autoComplete="new-password"
        />
        <p className="text-sm text-gray-600">
          For your security, this signs your account out on any other device.
        </p>
        <Button type="submit" variant="primary" size="lg" isLoading={isSubmitting} className="w-full">
          Join {invite.company_name}
        </Button>
      </form>
    </div>
  )
}

export default function JoinPage() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 py-12 px-4 sm:px-6 lg:px-8">
      <Suspense fallback={<LoadingSpinner />}>
        <JoinContent />
      </Suspense>
    </div>
  )
}
