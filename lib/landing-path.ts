import { supabase } from '@/lib/supabase'

/**
 * Where a signed-in user should land: Haven staff go to the admin dashboard,
 * partner company users go to the portal, everyone else goes to `fallback`.
 */
export async function getLandingPath(userId: string, fallback = '/'): Promise<string> {
  const { data: profile } = await supabase
    .from('user_profiles')
    .select('role')
    .eq('id', userId)
    .maybeSingle()

  if (profile?.role === 'admin') return '/admin'

  const { data: membership } = await supabase
    .from('partner_members')
    .select('user_id')
    .eq('user_id', userId)
    .maybeSingle()

  return membership ? '/portal' : fallback
}
