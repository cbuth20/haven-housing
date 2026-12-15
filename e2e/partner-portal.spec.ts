import { test, expect } from '@playwright/test'
import { clickUntil, emailedLink, emailsTo, linkIn, makeUser, signInAs, tag, testPassword } from './support'

test('staff set up a company; an invited admin sets up, submits a referral and sees the team', async ({ page, browser }) => {
  const staff = await makeUser({ staff: true })
  const companyName = `Smoke Restoration ${tag()}`
  const inviteeEmail = `pat-${tag()}@example.test`

  await signInAs(page, staff.email, staff.password)
  await page.goto('/admin/partners')
  await clickUntil(page, 'Add Company', () => expect(page.getByRole('heading', { name: 'Add Partner Company' })).toBeVisible({ timeout: 2_000 }))
  await page.getByLabel(/^Company name/).fill(companyName)
  await page.getByRole('button', { name: 'Create company' }).click()
  // Creating a company opens its team panel.
  await expect(page.getByRole('heading', { name: companyName })).toBeVisible()

  await page.getByLabel(/^People to invite/).fill(`Pat Partner, ${inviteeEmail}`)
  await page.getByLabel(/^Role/).selectOption('admin')
  await page.getByRole('button', { name: /send invitation/i }).click()
  await expect(page.getByText('1 of 1 person added.')).toBeVisible()

  // The invitee, in a separate browser session.
  const inviteeContext = await browser.newContext()
  const invitee = await inviteeContext.newPage()
  await invitee.goto(await emailedLink(emailsTo, linkIn, inviteeEmail, '/auth/callback'))
  await expect(invitee).toHaveURL(/\/onboard/)
  const password = testPassword()
  await invitee.locator('#full_name').fill('Pat Partner')
  await invitee.locator('#password').fill(password)
  await invitee.locator('#confirm_password').fill(password)
  await invitee.getByRole('button', { name: 'Complete Setup' }).click()
  await expect(invitee).toHaveURL(/\/portal/)
  await expect(invitee.getByText(companyName).first()).toBeVisible()

  const insured = `Smoketest${tag()}`
  await invitee.getByRole('link', { name: 'New referral' }).click()
  await invitee.getByLabel(/^Insured first name/).fill('Ivy')
  await invitee.getByLabel(/^Insured last name/).fill(insured)
  await invitee.getByLabel(/^Claim number/).fill('CLM-SMOKE')
  await invitee.getByRole('button', { name: 'Submit referral' }).click()
  await expect(invitee).toHaveURL(/\/portal/)
  await expect(invitee.getByText(insured)).toBeVisible()

  await invitee.goto('/portal/team')
  await expect(invitee.getByText(inviteeEmail)).toBeVisible()
  await invitee.goto('/portal/referral-fees')
  await expect(invitee.locator('h1').first()).toContainText(/referral fees/i)
  await inviteeContext.close()
})

test('an existing account joins a company through the emailed link', async ({ page, browser }) => {
  const staff = await makeUser({ staff: true })
  const existing = await makeUser({ name: 'Existing Person' })
  const companyName = `Join Restoration ${tag()}`

  await signInAs(page, staff.email, staff.password)
  await page.goto('/admin/partners')
  await clickUntil(page, 'Add Company', () => expect(page.getByRole('heading', { name: 'Add Partner Company' })).toBeVisible({ timeout: 2_000 }))
  await page.getByLabel(/^Company name/).fill(companyName)
  await page.getByRole('button', { name: 'Create company' }).click()
  // Creating a company opens its team panel.
  await expect(page.getByRole('heading', { name: companyName })).toBeVisible()
  await page.getByLabel(/^People to invite/).fill(existing.email)
  await page.getByRole('button', { name: /send invitation/i }).click()
  await expect(page.getByText('Link sent', { exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Waiting to join' })).toBeVisible()

  const context = await browser.newContext()
  const person = await context.newPage()
  await person.goto(await emailedLink(emailsTo, linkIn, existing.email, '/join?token='))
  await expect(person.getByRole('heading', { name: `Join ${companyName}` })).toBeVisible()
  const password = testPassword()
  await person.getByLabel(/^Password\*?$/).fill(password)
  await person.getByLabel(/^Confirm password/).fill(password)
  await person.getByRole('button', { name: `Join ${companyName}` }).click()
  await expect(person).toHaveURL(/\/portal/)
  await expect(person.getByText(companyName).first()).toBeVisible()
  await context.close()
})
