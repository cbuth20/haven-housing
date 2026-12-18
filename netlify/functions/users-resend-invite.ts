import { Handler } from '@netlify/functions'
import { supabaseAdmin } from './utils/supabase-client'
import { requireAdmin } from './utils/auth-middleware'
import { sendInvitationEmail } from './utils/email-service'
import { sendPartnerInvitation, type PartnerRole } from './utils/partner-invite'

const handler: Handler = requireAdmin(async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return {
      statusCode: 200,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
      },
      body: '',
    }
  }

  if (event.httpMethod !== 'POST') {
    return {
      statusCode: 405,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'Method not allowed' }),
    }
  }

  try {
    const { userId } = JSON.parse(event.body || '{}')

    if (!userId) {
      return {
        statusCode: 400,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'userId is required' }),
      }
    }

    // Get user profile
    const { data: profile, error: profileError } = await supabaseAdmin
      .from('user_profiles')
      .select('email, full_name, is_onboarded')
      .eq('id', userId)
      .single()

    if (profileError || !profile) {
      return {
        statusCode: 404,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'User not found' }),
      }
    }

    // Partner company users who haven't set up yet get the partner portal
    // invitation instead. Once set up, they get the plain sign-in link below:
    // a setup link would only tell them they're already set up.
    const { data: partner } = await supabaseAdmin
      .from('partner_members')
      .select('role, partner_companies(name, is_active)')
      .eq('user_id', userId)
      .maybeSingle()

    if (partner && !profile.is_onboarded) {
      const company = partner.partner_companies as unknown as { name: string; is_active: boolean } | null
      if (!company?.is_active) {
        return {
          statusCode: 400,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: "This person's company has its portal access turned off" }),
        }
      }
      const sent = await sendPartnerInvitation(userId, profile.email, profile.full_name, partner.role as PartnerRole, {
        companyName: company?.name ?? 'your company',
        invitedBy: null,
      })
      return {
        statusCode: sent === 'sent' ? 200 : 500,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message:
            sent === 'sent'
              ? 'Invitation resent successfully'
              : sent === 'no_link'
                ? 'Failed to generate invitation link'
                : 'Failed to send invitation email',
        }),
      }
    }

    // Generate a new magic link
    const { data: linkData, error: linkError } =
      await supabaseAdmin.auth.admin.generateLink({
        type: 'magiclink',
        email: profile.email,
      })

    if (linkError || !linkData?.properties?.hashed_token) {
      console.error('Failed to generate magic link:', linkError)
      return {
        statusCode: 500,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'Failed to generate invitation link' }),
      }
    }

    const appUrl =
      process.env.URL || process.env.NEXT_PUBLIC_APP_URL || 'https://havenhousingsolutions.com'
    const magicLink = `${appUrl}/auth/callback?token_hash=${linkData.properties.hashed_token}&type=magiclink`

    const emailResult = await sendInvitationEmail({
      to: profile.email,
      fullName: profile.full_name || profile.email,
      magicLink,
    })

    if (!emailResult.success) {
      return {
        statusCode: 500,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'Failed to send invitation email' }),
      }
    }

    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'Invitation resent successfully' }),
    }
  } catch (error: any) {
    console.error('Error resending invite:', error)
    return {
      statusCode: 500,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'Internal server error' }),
    }
  }
})

export { handler }
