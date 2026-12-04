import { useCallback, useEffect, useState } from 'react'
import { fetchTeam } from '@/lib/partner-api'
import type { PartnerTeamMember } from '@/types/partner'

/** A partner company's team, with a `reload` to call after invites or removals. */
export function useTeam(companyId: string | undefined) {
  const [members, setMembers] = useState<PartnerTeamMember[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)

  const reload = useCallback(() => setReloadKey((key) => key + 1), [])

  useEffect(() => {
    if (!companyId) return

    let canceled = false
    fetchTeam(companyId)
      .then((data) => {
        if (canceled) return
        setMembers(data)
        setError(null)
      })
      .catch((err) => {
        if (!canceled) setError(err instanceof Error ? err.message : 'Failed to load team')
      })

    return () => {
      canceled = true
    }
  }, [companyId, reloadKey])

  return { members, error, reload }
}
