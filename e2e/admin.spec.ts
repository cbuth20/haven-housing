import { test, expect } from '@playwright/test'
import { makeUser, signInAs } from './support'

test('Haven staff can open every admin page', async ({ page }) => {
  const staff = await makeUser({ staff: true })
  const errors: string[] = []
  page.on('pageerror', (err) => errors.push(err.message))
  await signInAs(page, staff.email, staff.password)

  for (const [path, heading] of [
    ['/admin', /dashboard/i],
    ['/admin/properties', /properties/i],
    ['/admin/submissions', /submissions/i],
    ['/admin/users', /user/i],
    ['/admin/partners', /partners/i],
  ] as const) {
    await page.goto(path)
    await expect(page.getByRole('heading', { level: 1, name: heading }), path).toBeVisible()
  }
  expect(errors).toEqual([])
})

test('a website account is kept out of the admin pages', async ({ page }) => {
  const client = await makeUser()
  await signInAs(page, client.email, client.password)
  await page.goto('/admin/users')
  await expect(page).not.toHaveURL(/\/admin/)
})
