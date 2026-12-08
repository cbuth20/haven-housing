'use client'

import { useMemo, useState } from 'react'
import { Button } from '@/components/common/Button'
import { Select } from '@/components/common/Select'
import { Textarea } from '@/components/common/Textarea'
import { parseInviteList } from '@/lib/parse-invite-list'
import { inviteMembers } from '@/lib/partner-api'
import type { PartnerInviteResult, PartnerRole } from '@/types/partner'

interface InviteMembersFormProps {
  /** Required for Haven admins. Company admins always invite to their own company. */
  companyId?: string
  /** Only Haven admins may add company admins. */
  allowAdminRole?: boolean
  /** Called after a batch finishes, so the caller can refresh its team list. */
  onInvited?: () => void
}

const STATUS_LABEL: Record<PartnerInviteResult['status'], string> = {
  invited: 'Invited',
  added_existing: 'Added',
  skipped: 'Skipped',
  failed: 'Failed',
}

const STATUS_STYLE: Record<PartnerInviteResult['status'], string> = {
  invited: 'bg-green-100 text-green-800',
  added_existing: 'bg-green-100 text-green-800',
  skipped: 'bg-gray-100 text-gray-700',
  failed: 'bg-red-100 text-red-800',
}

export function InviteMembersForm({ companyId, allowAdminRole = false, onInvited }: InviteMembersFormProps) {
  const [text, setText] = useState('')
  const [role, setRole] = useState<PartnerRole>('member')
  const [isSending, setIsSending] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [results, setResults] = useState<PartnerInviteResult[] | null>(null)

  const parsed = useMemo(() => parseInviteList(text), [text])
  const count = parsed.people.length

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (count === 0 || isSending) return

    setIsSending(true)
    setResults(null)
    setProgress({ done: 0, total: count })

    const outcome = await inviteMembers(
      parsed.people.map((p) => ({ ...p, role })),
      companyId,
      (done, total) => setProgress({ done, total })
    )

    setResults(outcome)
    setIsSending(false)
    setProgress(null)

    // Keep only the people who failed, so a retry is one click.
    const failed = new Set(outcome.filter((r) => r.status === 'failed').map((r) => r.email))
    setText(
      parsed.people
        .filter((p) => failed.has(p.email))
        .map((p) => (p.full_name ? `${p.full_name}, ${p.email}` : p.email))
        .join('\n')
    )

    onInvited?.()
  }

  const succeeded = results?.filter((r) => r.status === 'invited' || r.status === 'added_existing').length ?? 0
  // An invited person with a message means the account exists but the email did not send.
  const needAttention = results?.filter((r) => r.status !== 'invited' || !!r.message) ?? []

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <Textarea
        label="People to invite"
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={6}
        placeholder={'Jane Doe, jane@company.com\nBob Ray, bob@company.com'}
        helperText="One person per line: name, then email. You can paste rows from a spreadsheet."
        disabled={isSending}
      />

      {allowAdminRole && (
        <Select
          label="Role"
          value={role}
          onChange={(e) => setRole(e.target.value as PartnerRole)}
          options={[
            { value: 'member', label: 'Member: submits referrals, sees only their own' },
            { value: 'admin', label: 'Admin: sees all company referrals and referral fees, manages the team' },
          ]}
          disabled={isSending}
        />
      )}

      {(parsed.invalid.length > 0 || parsed.duplicates.length > 0) && (
        <div className="bg-amber-50 border border-amber-200 text-amber-800 px-4 py-3 rounded text-sm space-y-1">
          {parsed.invalid.length > 0 && (
            <p>
              {parsed.invalid.length === 1 ? '1 line has' : `${parsed.invalid.length} lines have`} no
              valid email and will be skipped: {parsed.invalid.slice(0, 3).join(' · ')}
              {parsed.invalid.length > 3 ? ' …' : ''}
            </p>
          )}
          {parsed.duplicates.length > 0 && (
            <p>
              {parsed.duplicates.length === 1
                ? '1 repeated address'
                : `${parsed.duplicates.length} repeated addresses`}{' '}
              will be invited once.
            </p>
          )}
        </div>
      )}

      <div className="flex items-center gap-3">
        <Button type="submit" variant="primary" size="sm" isLoading={isSending} disabled={count === 0}>
          {count <= 1 ? 'Send invitation' : `Send ${count} invitations`}
        </Button>
        {progress && (
          <span className="text-sm text-gray-600">
            {progress.done} of {progress.total} processed
          </span>
        )}
      </div>

      {results && (
        <div className="border border-gray-200 rounded-lg p-4 space-y-3" role="status">
          <p className="text-sm font-medium text-gray-900">
            {succeeded} of {results.length} {results.length === 1 ? 'person' : 'people'} added.
          </p>
          {needAttention.length > 0 && (
            <ul className="space-y-2">
              {needAttention.map((r) => (
                <li key={r.email} className="flex flex-wrap items-center gap-2 text-sm">
                  <span
                    className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${STATUS_STYLE[r.status]}`}
                  >
                    {STATUS_LABEL[r.status]}
                  </span>
                  <span className="text-gray-900">{r.email}</span>
                  {r.message && <span className="text-gray-600">{r.message}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </form>
  )
}
