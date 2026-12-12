import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/hooks/useAuth'
import type { PartnerCompany, PartnerRole } from '@/types/partner'

interface MembershipState {
  /** The user id this result was loaded for; null until the first load finishes. */
  loadedFor: string | null
  company: PartnerCompany | null
  role: PartnerRole | null
  /** The user belongs to a company whose portal access Haven has turned off. */
  companyInactive: boolean
}

const EMPTY: MembershipState = { loadedFor: null, company: null, role: null, companyInactive: false }

/**
 * The signed-in user's partner company and role in it.
 *
 * This only drives what the UI shows. Access itself is enforced by row level
 * security and by the Netlify functions.
 */
export function usePartnerMembership() {
  const { user, isLoading: authLoading, isAuthenticated } = useAuth()
  const [state, setState] = useState<MembershipState>(EMPTY)
  const userId = user?.id ?? null

  useEffect(() => {
    if (!userId) return

    let canceled = false

    supabase
      .from('partner_members')
      .select('role, partner_companies(*)')
      .eq('user_id', userId)
      .maybeSingle()
      .then(({ data }) => {
        if (canceled) return
        const company = (data?.partner_companies as unknown as PartnerCompany | null) ?? null
        setState({
          loadedFor: userId,
          // A deactivated company is hidden by row level security, so it arrives as null.
          company: company?.is_active ? company : null,
          role: company?.is_active ? ((data?.role as PartnerRole) ?? null) : null,
          companyInactive: !!data && !company?.is_active,
        })
      })

    return () => {
      canceled = true
    }
  }, [userId])

  const current = userId && state.loadedFor === userId ? state : EMPTY
  // Signed in, but the profile didn't load (missing row or a failed request).
  // Without it there is no membership to load, so stop waiting.
  const profileMissing = isAuthenticated && !authLoading && !user
  const isLoading = authLoading || (isAuthenticated && !profileMissing && current.loadedFor === null)

  return {
    user,
    isAuthenticated,
    isLoading,
    profileMissing,
    company: current.company,
    role: current.role,
    isPartnerMember: !!current.company,
    isPartnerAdmin: current.role === 'admin' && !!current.company,
    companyInactive: current.companyInactive,
  }
}
