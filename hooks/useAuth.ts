import { useEffect, useRef } from 'react'
import { useAuthStore } from '@/store/auth-store'
import { supabase } from '@/lib/supabase'

export function useAuth() {
  const store = useAuthStore()
  const { session, user, isLoading, isAuthenticated, initialized, initialize, setUser, signIn, signUp, signOut } = store
  const hasInitialized = useRef(false)

  useEffect(() => {
    if (!hasInitialized.current && !initialized) {
      hasInitialized.current = true
      initialize()
    }
  }, [initialize, initialized])

  // Fetch profile from user_profiles when authenticated but profile not yet loaded.
  // This is separate from the auth listener to avoid race conditions.
  useEffect(() => {
    if (isAuthenticated && session?.user && !user) {
      const userId = session.user.id
      supabase
        .from('user_profiles')
        .select('*')
        .eq('id', userId)
        .single()
        .then(({ data: profile }) => {
          // A sign-in link may have switched accounts while this was loading;
          // never attach one account's profile to another's session.
          if (useAuthStore.getState().session?.user?.id !== userId) return
          setUser(profile)
        })
    }
  }, [isAuthenticated, session, user, setUser])

  const isAdmin = user?.role === 'admin'

  return {
    user,
    isLoading,
    isAuthenticated,
    isAdmin,
    signIn,
    signUp,
    signOut,
  }
}
