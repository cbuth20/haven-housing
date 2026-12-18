'use client'

import { useState } from 'react'
import { Button } from '@/components/common/Button'
import { Modal } from '@/components/common/Modal'
import { changeMemberRole, removeMember, resendInvitation } from '@/lib/partner-api'
import type { PartnerRole, PartnerTeamMember } from '@/types/partner'

interface TeamListProps {
  members: PartnerTeamMember[]
  /** The signed-in user, who cannot remove themselves or change their own role. */
  currentUserId?: string
  /**
   * Haven staff can remove anyone and change anyone's role. A company admin
   * can remove members only, and can make a member an admin but not the
   * reverse.
   */
  isHavenStaff?: boolean
  onChanged: () => void
}

export function TeamList({ members, currentUserId, isHavenStaff = false, onChanged }: TeamListProps) {
  const [confirm, setConfirm] = useState<PartnerTeamMember | null>(null)
  const [isRemoving, setIsRemoving] = useState(false)
  const [roleChange, setRoleChange] = useState<{ member: PartnerTeamMember; role: PartnerRole } | null>(null)
  const [isChangingRole, setIsChangingRole] = useState(false)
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
    m.id !== currentUserId && (m.role === 'member' || isHavenStaff)

  /** The role this person can be switched to by the viewer, if any. */
  const nextRole = (m: PartnerTeamMember): PartnerRole | null => {
    if (m.id === currentUserId) return null
    if (m.role === 'member') return 'admin'
    return isHavenStaff ? 'member' : null
  }

  const handleRoleChange = async () => {
    if (!roleChange) return
    setIsChangingRole(true)
    setError(null)
    setNotice(null)
    try {
      setNotice(await changeMemberRole(roleChange.member.id, roleChange.role))
      setRoleChange(null)
      onChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to change the role')
      setRoleChange(null)
    } finally {
      setIsChangingRole(false)
    }
  }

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
                  {nextRole(m) && (
                    <button
                      type="button"
                      onClick={() => setRoleChange({ member: m, role: nextRole(m)! })}
                      aria-label={`${nextRole(m) === 'admin' ? 'Make admin' : 'Make member'}: ${m.email}`}
                      className="text-xs font-medium text-blue-700 bg-blue-50 rounded px-2 py-1 hover:bg-blue-100"
                    >
                      {nextRole(m) === 'admin' ? 'Make admin' : 'Make member'}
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

      <Modal
        isOpen={!!roleChange}
        onClose={() => setRoleChange(null)}
        title={roleChange?.role === 'admin' ? 'Make admin' : 'Make member'}
        size="sm"
      >
        {roleChange && (
          <div className="space-y-4">
            <p className="text-gray-700">
              {roleChange.role === 'admin' ? (
                <>
                  Make <strong>{roleChange.member.full_name || roleChange.member.email}</strong> an admin? They will
                  see all of the company&apos;s referrals and referral fees, and can invite and remove members.
                  {!isHavenStaff && ' Only Haven Housing Solutions can change an admin back to a member or remove them.'}
                </>
              ) : (
                <>
                  Make <strong>{roleChange.member.full_name || roleChange.member.email}</strong> a member? They will
                  see only the referrals they submit, and no referral fees.
                </>
              )}
            </p>
            <div className="flex justify-end gap-3">
              <Button variant="ghost" size="sm" onClick={() => setRoleChange(null)} disabled={isChangingRole}>
                Cancel
              </Button>
              <Button variant="primary" size="sm" onClick={handleRoleChange} isLoading={isChangingRole}>
                {roleChange.role === 'admin' ? 'Make admin' : 'Make member'}
              </Button>
            </div>
          </div>
        )}
      </Modal>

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
