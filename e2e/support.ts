import { expect, type Page } from '@playwright/test'

// Data setup reuses the integration helpers (local database only; see
// playwright.config.ts).
export { admin, emailsTo, linkIn, makeCompany, makeUser, tag, testPassword } from '../tests/integration/helpers'

export async function signInAs(page: Page, email: string, password: string) {
  await page.goto('/login')
  await page.getByLabel(/^Email address/).fill(email)
  await page.getByLabel(/^Password/).fill(password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).not.toHaveURL(/\/login/)
}

/**
 * Clicks until `then` appears. In `next dev` a page can show before its
 * scripts have loaded, and a click that early does nothing.
 */
export async function clickUntil(page: Page, button: string, then: () => Promise<void>) {
  await expect(async () => {
    await page.getByRole('button', { name: button, exact: true }).click()
    await then()
  }).toPass({ timeout: 30_000 })
}

/** Waits for an email to reach the outbox and returns the first link containing `fragment`. */
export async function emailedLink(
  emailsTo: (a: string) => { TextBody?: string; HtmlBody?: string }[],
  linkIn: (m: { TextBody?: string; HtmlBody?: string }, f: string) => string,
  address: string,
  fragment: string
): Promise<string> {
  let link = ''
  await expect
    .poll(() => {
      const messages = emailsTo(address)
      const last = messages.at(-1)
      if (!last) return ''
      try {
        link = linkIn(last, fragment)
      } catch {
        return ''
      }
      return link
    }, { timeout: 15_000 })
    .not.toBe('')
  // Links point at the site's own address; keep the browser on the test server.
  const url = new URL(link)
  return `${url.pathname}${url.search}`
}
