'use client'

import { useEffect, useState } from 'react'
import { Button } from '@/components/common/Button'
import { Input } from '@/components/common/Input'
import { LoadingSpinner } from '@/components/common/LoadingSpinner'
import { Modal } from '@/components/common/Modal'
import { InviteMembersForm } from '@/components/partner/InviteMembersForm'
import { TeamList } from '@/components/partner/TeamList'
import { useTeam } from '@/hooks/useTeam'
import {
  createCompany,
  fetchCompanies,
  fetchFeePrograms,
  fetchPendingInvites,
  runPartnerSync,
  updateCompany,
  type PendingPartnerInvite,
} from '@/lib/partner-api'
import { formatFeeAmount } from '@/lib/referral-fees'
import type { PartnerCompany, PartnerFeeProgram } from '@/types/partner'

/** "Recurring, $200.00" or a reason there's nothing to show. */
function programSummary(company: PartnerCompany, program: PartnerFeeProgram | undefined): string | null {
  if (!company.salesforce_account_id) return null
  if (!program) return 'Not read from Salesforce yet'
  if (!program.fee_type) return 'Not set in Salesforce'
  return program.amount === null ? program.fee_type : `${program.fee_type}, ${formatFeeAmount(program.amount)}`
}

/**
 * The company's referral fee program as Salesforce has it. Changed in
 * Salesforce on the Account (Rebate Type, Rebate Amount); the sync copies it.
 */
function FeeProgram({ company, program }: { company: PartnerCompany; program: PartnerFeeProgram | undefined }) {
  const summary = programSummary(company, program)
  return (
    <div className="bg-gray-50 rounded-lg px-4 py-3 text-sm">
      <p className="text-gray-700">
        <span className="font-medium text-gray-900">Referral fee program: </span>
        {summary ?? <span className="text-gray-500">Link a Salesforce account to see it</span>}
      </p>
      <p className="text-xs text-gray-500 mt-1">
        From the Salesforce account&apos;s Rebate Type and Rebate Amount. To change the program, edit them in
        Salesforce; the portal picks up the change on the next sync. Placements already signed keep the type they
        were signed under.
      </p>
    </div>
  )
}

function CreateCompanyForm({
  onCreated,
  onCancel,
}: {
  onCreated: (company: PartnerCompany) => void
  onCancel: () => void
}) {
  const [name, setName] = useState('')
  const [salesforceId, setSalesforceId] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setIsSaving(true)
    setError(null)
    try {
      onCreated(await createCompany({ name, salesforce_account_id: salesforceId }))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create company')
      setIsSaving(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      <Input
        label="Company name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        required
        maxLength={200}
        placeholder="Acme Restoration"
      />
      <Input
        label="Salesforce account ID"
        value={salesforceId}
        onChange={(e) => setSalesforceId(e.target.value)}
        maxLength={18}
        placeholder="001..."
        helperText="Optional. Can be added later."
      />

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded text-sm">
          {error}
        </div>
      )}

      <div className="flex items-center justify-end gap-3 pt-3">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={isSaving}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" size="sm" isLoading={isSaving}>
          Create company
        </Button>
      </div>
    </form>
  )
}

/** Links the company to its Salesforce account, or changes or clears the link. */
function SalesforceLinkForm({
  company,
  onCompanyChanged,
}: {
  company: PartnerCompany
  onCompanyChanged: (company: PartnerCompany) => void
}) {
  const saved = company.salesforce_account_id ?? ''
  const [value, setValue] = useState(saved)
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [savedMessage, setSavedMessage] = useState<string | null>(null)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setIsSaving(true)
    setError(null)
    setSavedMessage(null)
    try {
      const updated = await updateCompany(company.id, { salesforce_account_id: value.trim() })
      onCompanyChanged(updated)
      setValue(updated.salesforce_account_id ?? '')
      setSavedMessage(updated.salesforce_account_id ? 'Saved.' : 'Link removed.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update company')
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-2">
      <div className="flex flex-col sm:flex-row sm:items-end gap-3">
        <div className="flex-1">
          <Input
            label="Salesforce account ID"
            value={value}
            onChange={(e) => {
              setValue(e.target.value)
              setSavedMessage(null)
            }}
            maxLength={18}
            placeholder="001..."
            helperText="Referrals reach Salesforce, and referral fees show, only once this is set."
          />
        </div>
        <Button
          type="submit"
          variant="outline"
          size="sm"
          isLoading={isSaving}
          disabled={value.trim() === saved}
        >
          Save
        </Button>
      </div>
      {error && <p className="text-sm text-red-700">{error}</p>}
      {savedMessage && (
        <p role="status" className="text-sm text-green-700">
          {savedMessage}
        </p>
      )}
    </form>
  )
}

/**
 * Existing accounts that were emailed a link to join and haven't followed it.
 * Reloads whenever the team does, so a new invite shows up here.
 */
function WaitingToJoin({ companyId, reloadOn }: { companyId: string; reloadOn: unknown }) {
  const [invites, setInvites] = useState<(PendingPartnerInvite & { expired: boolean })[]>([])
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let canceled = false
    fetchPendingInvites(companyId)
      .then((data) => {
        if (canceled) return
        const now = Date.now()
        setInvites(data.map((invite) => ({ ...invite, expired: new Date(invite.expires_at).getTime() <= now })))
        setError(null)
      })
      .catch((err) => {
        if (!canceled) setError(err instanceof Error ? err.message : 'Failed to load invitations')
      })
    return () => {
      canceled = true
    }
  }, [companyId, reloadOn])

  if (error) return <p className="text-sm text-red-700">{error}</p>
  if (invites.length === 0) return null

  return (
    <section aria-labelledby="panel-waiting-heading">
      <h4 id="panel-waiting-heading" className="text-sm font-heading font-bold text-navy mb-1">
        Waiting to join
      </h4>
      <p className="text-sm text-gray-600 mb-3">
        These people already had an account, so they were emailed a link to join. To send a new link, invite them
        again.
      </p>
      <ul className="divide-y divide-gray-200 border border-gray-200 rounded-lg">
        {invites.map((invite) => {
          const { expired } = invite
          return (
            <li key={invite.user_id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
              <div>
                <p className="font-medium text-gray-900">{invite.full_name || invite.email}</p>
                {invite.full_name && <p className="text-gray-600">{invite.email}</p>}
              </div>
              <p className={expired ? 'text-red-700' : 'text-gray-600'}>
                {invite.role === 'admin' ? 'Admin' : 'Member'} ·{' '}
                {expired
                  ? 'Link expired'
                  : `Link sent ${new Date(invite.sent_at).toLocaleDateString()}, expires ${new Date(
                      invite.expires_at
                    ).toLocaleDateString()}`}
              </p>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function CompanyPanel({
  company,
  program,
  onCompanyChanged,
}: {
  company: PartnerCompany
  program: PartnerFeeProgram | undefined
  onCompanyChanged: (company: PartnerCompany) => void
}) {
  const { members, error: teamError, reload: load } = useTeam(company.id)
  const [toggleError, setToggleError] = useState<string | null>(null)
  const [isToggling, setIsToggling] = useState(false)
  const error = toggleError ?? teamError

  const toggleActive = async () => {
    setIsToggling(true)
    setToggleError(null)
    try {
      onCompanyChanged(await updateCompany(company.id, { is_active: !company.is_active }))
    } catch (err) {
      setToggleError(err instanceof Error ? err.message : 'Failed to update company')
    } finally {
      setIsToggling(false)
    }
  }

  return (
    <div className="space-y-6">
      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded text-sm">
          {error}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 bg-gray-50 rounded-lg px-4 py-3">
        <p className="text-sm text-gray-700">
          {company.is_active
            ? 'Portal access is on for this company.'
            : 'Portal access is off. No one at this company can sign in to the portal.'}
        </p>
        <Button
          variant={company.is_active ? 'outline' : 'primary'}
          size="sm"
          onClick={toggleActive}
          isLoading={isToggling}
        >
          {company.is_active ? 'Turn off access' : 'Turn on access'}
        </Button>
      </div>

      <SalesforceLinkForm company={company} onCompanyChanged={onCompanyChanged} />

      <FeeProgram company={company} program={program} />

      <section aria-labelledby="panel-invite-heading">
        <h4 id="panel-invite-heading" className="text-sm font-heading font-bold text-navy mb-3">
          Invite people
        </h4>
        <InviteMembersForm companyId={company.id} allowAdminRole onInvited={load} />
      </section>

      <section aria-labelledby="panel-team-heading">
        <h4 id="panel-team-heading" className="text-sm font-heading font-bold text-navy mb-1">
          Team
        </h4>
        {members ? (
          <TeamList members={members} isHavenStaff onChanged={load} />
        ) : (
          !error && (
            <div className="py-8">
              <LoadingSpinner />
            </div>
          )
        )}
      </section>

      <WaitingToJoin companyId={company.id} reloadOn={members} />
    </div>
  )
}

/** Runs the Salesforce sync now instead of waiting for the hourly run. */
function SyncNowButton({
  onMessage,
  onSynced,
}: {
  onMessage: (message: { ok: boolean; text: string }) => void
  onSynced: () => void
}) {
  const [isSyncing, setIsSyncing] = useState(false)

  const sync = async () => {
    setIsSyncing(true)
    try {
      const result = await runPartnerSync()
      onSynced()
      const summary = `${result.statusesUpdated} referral status updates, ${result.phonedInUpdated} phoned-in referral changes, ${result.contactsLinked} team members linked to Contacts, ${result.lines} referral fee lines, ${result.payments} payments.`
      onMessage(
        result.errors.length > 0
          ? { ok: false, text: `Sync finished with problems. ${result.errors.join(' ')}` }
          : { ok: true, text: `Synced with Salesforce: ${summary}` }
      )
    } catch (err) {
      onMessage({ ok: false, text: err instanceof Error ? err.message : 'Sync failed' })
    } finally {
      setIsSyncing(false)
    }
  }

  return (
    <Button variant="outline" size="sm" onClick={sync} isLoading={isSyncing}>
      Sync with Salesforce
    </Button>
  )
}

export default function PartnersPage() {
  const [companies, setCompanies] = useState<PartnerCompany[] | null>(null)
  const [programs, setPrograms] = useState<Map<string, PartnerFeeProgram>>(new Map())
  const [error, setError] = useState<string | null>(null)
  const [isCreateOpen, setIsCreateOpen] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [syncMessage, setSyncMessage] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    let canceled = false
    // The program is extra detail: without it the page still works.
    Promise.all([fetchCompanies(), fetchFeePrograms().catch(() => [])])
      .then(([data, programRows]) => {
        if (canceled) return
        setCompanies(data)
        setPrograms(new Map(programRows.map((p) => [p.company_id, p])))
      })
      .catch((err) => {
        if (!canceled) setError(err instanceof Error ? err.message : 'Failed to load companies')
      })
    return () => {
      canceled = true
    }
  }, [])

  const selected = companies?.find((c) => c.id === selectedId) ?? null

  // A sync may have read new programs from Salesforce.
  const reloadPrograms = () => {
    fetchFeePrograms()
      .then((rows) => setPrograms(new Map(rows.map((p) => [p.company_id, p]))))
      .catch(() => {})
  }

  const replaceCompany = (updated: PartnerCompany) => {
    const before = companies?.find((c) => c.id === updated.id)
    setCompanies((prev) => prev?.map((c) => (c.id === updated.id ? updated : c)) ?? prev)
    // Relinked: the server dropped the old account's program; so does the page.
    if (before && before.salesforce_account_id !== updated.salesforce_account_id) {
      setPrograms((prev) => {
        const next = new Map(prev)
        next.delete(updated.id)
        return next
      })
    }
  }

  const handleCreated = (company: PartnerCompany) => {
    setIsCreateOpen(false)
    setCompanies((prev) => [...(prev ?? []), company].sort((a, b) => a.name.localeCompare(b.name)))
    // Go straight to inviting the team.
    setSelectedId(company.id)
  }

  return (
    <div className="max-w-6xl mx-auto space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-heading font-bold text-navy">Partners</h1>
          <p className="text-gray-600 mt-2">
            Companies with access to the referral portal, and their teams.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <SyncNowButton onMessage={setSyncMessage} onSynced={reloadPrograms} />
          <Button variant="primary" size="sm" onClick={() => setIsCreateOpen(true)}>
            Add Company
          </Button>
        </div>
      </div>

      {syncMessage && (
        <div
          role="status"
          className={`px-4 py-3 rounded border text-sm ${
            syncMessage.ok
              ? 'bg-green-50 border-green-200 text-green-700'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          {syncMessage.text}
        </div>
      )}

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded">{error}</div>
      )}

      {!companies && !error && (
        <div className="flex items-center justify-center py-12">
          <LoadingSpinner size="lg" />
        </div>
      )}

      {companies && (
        <div className="bg-white rounded-lg shadow-md overflow-hidden">
          {companies.length === 0 ? (
            <div className="text-center py-12 px-4">
              <p className="text-gray-900 font-medium">No partner companies yet</p>
              <p className="text-gray-500 text-sm mt-1">
                Add a company, then invite its admin and team.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-gray-200 text-sm">
                <thead>
                  <tr className="text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    <th scope="col" className="px-4 py-3">Company</th>
                    <th scope="col" className="px-4 py-3">Salesforce account</th>
                    <th scope="col" className="px-4 py-3">Referral fee program</th>
                    <th scope="col" className="px-4 py-3">Portal access</th>
                    <th scope="col" className="px-4 py-3"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {companies.map((c) => (
                    <tr key={c.id}>
                      <td className="px-4 py-3 font-medium text-gray-900">{c.name}</td>
                      <td className="px-4 py-3 text-gray-700">
                        {c.salesforce_account_id || <span className="text-gray-400">Not linked</span>}
                      </td>
                      <td className="px-4 py-3 text-gray-700">
                        {programSummary(c, programs.get(c.id)) ?? <span className="text-gray-400">None</span>}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${
                            c.is_active ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-700'
                          }`}
                        >
                          {c.is_active ? 'On' : 'Off'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => setSelectedId(c.id)}
                          className="text-xs font-medium text-blue-700 bg-blue-50 rounded px-2 py-1 hover:bg-blue-100"
                        >
                          Manage team
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <Modal isOpen={isCreateOpen} onClose={() => setIsCreateOpen(false)} title="Add Partner Company" size="md">
        <CreateCompanyForm onCreated={handleCreated} onCancel={() => setIsCreateOpen(false)} />
      </Modal>

      <Modal isOpen={!!selected} onClose={() => setSelectedId(null)} title={selected?.name ?? ''} size="xl">
        {selected && (
          <CompanyPanel
            key={selected.id}
            company={selected}
            program={programs.get(selected.id)}
            onCompanyChanged={replaceCompany}
          />
        )}
      </Modal>
    </div>
  )
}
