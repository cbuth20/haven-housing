'use client'

import { useState } from 'react'
import { Button } from '@/components/common/Button'
import { Modal } from '@/components/common/Modal'
import { removeMember, resendInvitation } from '@/lib/partner-api'
import type { PartnerTeamMember } from '@/types/partner'

interface TeamListProps {
  members: PartnerTeamMember[]
  /** The signed-in user, who cannot remove themselves. */
  currentUserId?: string
  /** Company admins can remove members only; Haven admins can remove anyone. */
  canRemoveAdmins?: boolean
  onChanged: () => void
}

export function TeamList({ members, currentUserId, canRemoveAdmins = false, onChanged }: TeamListProps) {
  const [confirm, setConfirm] = useState<PartnerTeamMember | null>(null)
  const [isRemoving, setIsRemoving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [resendingId, setResendingId] = useState<string | null>(null)

  const handleResend = async (member: PartnerTeamMember) => {
    setResendingId(member.id)
    setError(null)
    setNotice(null)
    try {
      setNotice(await resendInvitation(member.id))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to resend the invitation')
    } finally {
      setResendingId(null)
    }
  }

  const canRemove = (m: PartnerTeamMember) =>
    m.id !== currentUserId && (m.role === 'member' || canRemoveAdmins)

  const handleRemove = async () => {
    if (!confirm) return
    setIsRemoving(true)
    setError(null)
    setNotice(null)
    try {
      await removeMember(confirm.id)
      setConfirm(null)
      onChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove team member')
      setConfirm(null)
    } finally {
      setIsRemoving(false)
    }
  }

  if (members.length === 0) {
    return <p className="text-sm text-gray-500 py-6 text-center">No one has been invited yet.</p>
  }

  return (
    <div>
      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded text-sm mb-3">
          {error}
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="bg-green-50 border border-green-200 text-green-700 px-4 py-3 rounded text-sm mb-3"
        >
          {notice}
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-gray-200 text-sm">
          <thead>
            <tr className="text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
              <th scope="col" className="px-4 py-3">Name</th>
              <th scope="col" className="px-4 py-3">Email</th>
              <th scope="col" className="px-4 py-3">Role</th>
              <th scope="col" className="px-4 py-3">Status</th>
              <th scope="col" className="px-4 py-3"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {members.map((m) => (
              <tr key={m.id}>
                <td className="px-4 py-3 font-medium text-gray-900">
                  {m.full_name || <span className="text-gray-400 italic">No name</span>}
                  {m.id === currentUserId && <span className="ml-2 text-xs text-gray-500">(you)</span>}
                </td>
                <td className="px-4 py-3 text-gray-700">{m.email}</td>
                <td className="px-4 py-3">
                  <span
                    className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${
                      m.role === 'admin' ? 'bg-blue-100 text-blue-800' : 'bg-gray-100 text-gray-800'
                    }`}
                  >
                    {m.role === 'admin' ? 'Admin' : 'Member'}
                  </span>
                </td>
                <td className="px-4 py-3 text-gray-600">
                  {/* Not "sent": the email may have failed or email may be off. */}
                  {m.is_onboarded ? 'Active' : 'Not set up yet'}
                </td>
                <td className="px-4 py-3 text-right whitespace-nowrap space-x-2">
                  {!m.is_onboarded && (
                    <button
                      type="button"
                      onClick={() => handleResend(m)}
                      disabled={resendingId !== null}
                      aria-label={`Resend invitation to ${m.email}`}
                      className="text-xs font-medium text-blue-700 bg-blue-50 rounded px-2 py-1 hover:bg-blue-100 disabled:opacity-50"
                    >
                      {resendingId === m.id ? 'Sending...' : 'Resend'}
                    </button>
                  )}
                  {canRemove(m) && (
                    <button
                      type="button"
                      onClick={() => setConfirm(m)}
                      className="text-xs font-medium text-red-700 bg-red-50 rounded px-2 py-1 hover:bg-red-100"
                    >
                      Remove
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Modal isOpen={!!confirm} onClose={() => setConfirm(null)} title="Remove team member" size="sm">
        {confirm && (
          <div className="space-y-4">
            <p className="text-gray-700">
              Remove <strong>{confirm.full_name || confirm.email}</strong> from the portal? They will
              lose access right away. Referrals they already submitted are kept.
            </p>
            <div className="flex justify-end gap-3">
              <Button variant="ghost" size="sm" onClick={() => setConfirm(null)} disabled={isRemoving}>
                Cancel
              </Button>
              <Button variant="danger" size="sm" onClick={handleRemove} isLoading={isRemoving}>
                Remove
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
