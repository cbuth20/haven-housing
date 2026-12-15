import { test, expect } from '@playwright/test'
import { admin, tag } from './support'

const PAGES = [
  '/',
  '/about',
  '/services',
  '/services/insurance',
  '/services/corporate',
  '/services/government',
  '/properties',
  '/contact',
  '/submit-property',
  '/submit-housing-request',
  '/privacy',
  '/login',
  '/register',
  '/forgot-password',
]

for (const path of PAGES) {
  test(`${path} loads`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (err) => errors.push(err.message))
    const response = await page.goto(path)
    expect(response?.status(), path).toBeLessThan(400)
    await expect(page.locator('h1, h2').first()).toBeVisible()
    expect(errors, `uncaught errors on ${path}`).toEqual([])
  })
}

test('the contact form sends a message', async ({ page }) => {
  const email = `visitor-${tag()}@example.test`
  await page.goto('/contact')
  await page.locator('input[name="fullName"]').fill('Vera Visitor')
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="subject"]').fill('Housing question')
  await page.locator('textarea[name="message"]').fill('Do you have anything in Austin?')
  await page.getByRole('button', { name: /send|submit/i }).click()
  await expect
    .poll(async () => (await admin.from('form_submissions').select('id').eq('submitter_email', email)).data?.length)
    .toBe(1)
})
