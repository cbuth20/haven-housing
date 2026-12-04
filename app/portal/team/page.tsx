'use client'

import { usePartnerMembership } from '@/hooks/usePartnerMembership'
import { LoadingSpinner } from '@/components/common/LoadingSpinner'
import { InviteMembersForm } from '@/components/partner/InviteMembersForm'
import { PartnerAdminOnly } from '@/components/partner/PartnerAdminOnly'
import { TeamList } from '@/components/partner/TeamList'
import { useTeam } from '@/hooks/useTeam'

function TeamContent() {
  const { user, company } = usePartnerMembership()
  const { members, error, reload: load } = useTeam(company?.id)

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div>
        <h1 className="text-xl font-heading font-bold text-navy">Team</h1>
        <p className="text-gray-600 mt-2">
          People at {company?.name} who can submit referrals. Members see only their own referrals.
        </p>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded">{error}</div>
      )}

      <section className="bg-white rounded-lg shadow-md p-6" aria-labelledby="invite-heading">
        <h2 id="invite-heading" className="text-base font-heading font-bold text-navy mb-4">
          Invite people
        </h2>
        <InviteMembersForm onInvited={load} />
      </section>

      <section className="bg-white rounded-lg shadow-md overflow-hidden" aria-labelledby="team-heading">
        <h2 id="team-heading" className="text-base font-heading font-bold text-navy px-6 pt-6 pb-2">
          Current team
        </h2>
        {members ? (
          <TeamList members={members} currentUserId={user?.id} onChanged={load} />
        ) : (
          !error && (
            <div className="py-10">
              <LoadingSpinner />
            </div>
          )
        )}
      </section>
    </div>
  )
}

export default function PortalTeamPage() {
  return (
    <PartnerAdminOnly>
      <TeamContent />
    </PartnerAdminOnly>
  )
}
