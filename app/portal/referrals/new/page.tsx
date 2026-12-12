'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/common/Button'
import { Input } from '@/components/common/Input'
import { Textarea } from '@/components/common/Textarea'
import { createReferral } from '@/lib/partner-api'
import type { ReferralInput } from '@/types/partner'

const EMPTY: ReferralInput = {
  claim_number: '',
  insured_first_name: '',
  insured_last_name: '',
  insured_phone: '',
  insured_email: '',
  loss_address: '',
  notes: '',
}

export default function NewReferralPage() {
  const router = useRouter()
  const [form, setForm] = useState<ReferralInput>(EMPTY)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const set =
    (field: keyof ReferralInput) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setForm((prev) => ({ ...prev, [field]: e.target.value }))

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)

    if (!Object.values(form).some((value) => value.trim())) {
      setError('Fill in at least one field so we know who to help.')
      return
    }

    setIsSubmitting(true)
    try {
      await createReferral(form)
      router.push('/portal?submitted=1')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit referral')
      setIsSubmitting(false)
    }
  }

  return (
    <div className="max-w-2xl mx-auto space-y-5">
      <div>
        <Link href="/portal" className="text-sm font-medium text-orange hover:text-orange-600">
          Back to referrals
        </Link>
        <h1 className="text-xl font-heading font-bold text-navy mt-2">New referral</h1>
        <p className="text-gray-600 mt-2">
          Tell us who needs housing. Our team will contact them and you can follow the status here.
          Every field is optional: share what you have, and the more we get, the faster we can help.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="bg-white rounded-lg shadow-md p-6 space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Input
            label="Insured first name"
            value={form.insured_first_name}
            onChange={set('insured_first_name')}
            maxLength={40}
            autoComplete="off"
          />
          <Input
            label="Insured last name"
            value={form.insured_last_name}
            onChange={set('insured_last_name')}
            maxLength={80}
            autoComplete="off"
          />
        </div>

        <fieldset className="space-y-2">
          <legend className="text-sm text-gray-600">
            How can we reach the insured? A phone number, an email, or both, if you have them.
          </legend>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              label="Insured phone"
              type="tel"
              value={form.insured_phone}
              onChange={set('insured_phone')}
              maxLength={40}
              autoComplete="off"
            />
            <Input
              label="Insured email"
              type="email"
              value={form.insured_email}
              onChange={set('insured_email')}
              maxLength={80}
              autoComplete="off"
            />
          </div>
        </fieldset>

        <Input
          label="Claim number"
          value={form.claim_number}
          onChange={set('claim_number')}
          maxLength={255}
          helperText="Add it if the claim has been opened."
        />

        <Input
          label="Loss address"
          value={form.loss_address}
          onChange={set('loss_address')}
          maxLength={255}
          helperText="The address of the damaged home."
        />

        <Textarea
          label="Notes"
          value={form.notes}
          onChange={set('notes')}
          maxLength={5000}
          rows={4}
          helperText="Household size, pets, timing, or anything else that helps."
        />

        {error && (
          <div role="alert" className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded text-sm">
            {error}
          </div>
        )}

        <div className="flex items-center justify-end gap-3 pt-2">
          <Link href="/portal" className="text-sm font-medium text-navy hover:underline">
            Cancel
          </Link>
          <Button type="submit" variant="primary" size="sm" isLoading={isSubmitting}>
            Submit referral
          </Button>
        </div>
      </form>
    </div>
  )
}
