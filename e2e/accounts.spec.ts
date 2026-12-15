import { test, expect } from '@playwright/test'
import { emailedLink, emailsTo, linkIn, makeUser, signInAs, tag, testPassword } from './support'

test('someone registers and is signed in', async ({ page }) => {
  const password = testPassword()
  await page.goto('/register')
  await page.getByLabel(/^Full name/).fill('Riley Register')
  await page.getByLabel(/^Email address/).fill(`register-${tag()}@example.test`)
  await page.getByLabel(/^Password\*?$/).fill(password)
  await page.getByLabel(/^Confirm password/).fill(password)
  await page.getByRole('button', { name: /create account|sign up|register/i }).click()
  await expect(page).not.toHaveURL(/\/register/)
  await expect(page.getByRole('link', { name: /^sign in$/i })).toHaveCount(0)
})

test('a forgotten password is reset from the emailed link', async ({ page }) => {
  const user = await makeUser()
  await page.goto('/forgot-password')
  await page.getByLabel(/^Email address/).fill(user.email)
  await page.getByRole('button', { name: 'Send reset link' }).click()
  await expect(page.getByRole('status')).toContainText(user.email)

  await page.goto(await emailedLink(emailsTo, linkIn, user.email, '/auth/callback'))
  await expect(page).toHaveURL(/\/reset-password/)
  const newPassword = testPassword()
  await page.getByLabel(/^New password\*?$/).fill(newPassword)
  await page.getByLabel(/^Confirm new password/).fill(newPassword)
  await page.getByRole('button', { name: 'Save new password' }).click()
  await expect(page).not.toHaveURL(/\/reset-password/)

  await page.context().clearCookies()
  await page.evaluate(() => localStorage.clear())
  await signInAs(page, user.email, newPassword)
})
