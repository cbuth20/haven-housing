/**
 * The site's password rules, the same ones account setup and the server's
 * onboarding check apply. Returns what is wrong, or null when it passes.
 */
export function passwordProblem(password: string): string | null {
  if (password.length < 8) return 'Password must be at least 8 characters'
  if (!/[A-Z]/.test(password)) return 'Password must contain an uppercase letter'
  if (!/[a-z]/.test(password)) return 'Password must contain a lowercase letter'
  if (!/[0-9]/.test(password)) return 'Password must contain a number'
  return null
}

/**
 * Set by /auth/callback when a password reset link was used; read by
 * /reset-password. Holds the id of the account the link was for, so the form
 * is offered only to that account and not to whoever signs in later in the tab.
 */
export const RECOVERY_FLAG = 'haven:password-recovery'
