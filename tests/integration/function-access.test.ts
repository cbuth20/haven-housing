/**
 * Every Netlify function refuses callers it isn't for. A table, so a new
 * function that forgets its check shows up here.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import type { Handler } from '@netlify/functions'
import { call, makeCompany, makeUser, type TestUser } from './helpers'

async function handlerOf(name: string): Promise<Handler> {
  const mod = await import(`../../netlify/functions/${name}.ts`)
  return mod.handler as Handler
}

/** Haven staff only. [function, HTTP method] */
const STAFF_ONLY: [string, string][] = [
  ['partner-companies-create', 'POST'],
  ['partner-companies-update', 'POST'],
  ['partner-sync', 'POST'],
  ['properties-bulk-create', 'POST'],
  ['properties-bulk-validate', 'POST'],
  ['properties-create', 'POST'],
  ['properties-delete', 'POST'],
  ['properties-update', 'POST'],
  ['property-submission-approve', 'POST'],
  ['property-submission-reject', 'POST'],
  ['salesforce-sync', 'POST'],
  ['users-create', 'POST'],
  ['users-delete', 'DELETE'],
  ['users-list', 'GET'],
  ['users-resend-invite', 'POST'],
]

/** Any signed-in account; the function decides the rest. */
const SIGNED_IN: string[] = [
  'partner-members-invite',
  'partner-members-remove',
  'partner-members-resend',
  'partner-members-role',
  'partner-referrals-create',
  'users-onboard',
]

/** Partner-company functions that someone with no company may not use. */
const PARTNER_ONLY: string[] = [
  'partner-members-invite',
  'partner-members-remove',
  'partner-members-resend',
  'partner-members-role',
  'partner-referrals-create',
]

let client: TestUser
let member: TestUser

beforeAll(async () => {
  const company = await makeCompany()
  client = await makeUser()
  member = await makeUser({ company: company.id, partnerRole: 'member' })
})

describe.each(STAFF_ONLY)('%s (staff only)', (name, method) => {
  it('refuses visitors who are not signed in', async () => {
    const res = await call(await handlerOf(name), { method, body: {} })
    expect(res.status).toBe(401)
  })

  it('refuses a signed-in website account', async () => {
    const res = await call(await handlerOf(name), { method, body: {}, token: client.token })
    expect(res.status).toBe(403)
  })

  it('refuses a partner member', async () => {
    const res = await call(await handlerOf(name), { method, body: {}, token: member.token })
    expect(res.status).toBe(403)
  })
})

describe.each(SIGNED_IN)('%s (signed in)', (name) => {
  it('refuses visitors who are not signed in', async () => {
    const res = await call(await handlerOf(name), { body: {} })
    expect(res.status).toBe(401)
  })

  it('refuses a made-up token', async () => {
    const res = await call(await handlerOf(name), { body: {}, token: 'not-a-real-token' })
    expect(res.status).toBe(401)
  })
})

describe.each(PARTNER_ONLY)('%s (partner companies only)', (name) => {
  it('refuses an account with no partner company', async () => {
    const res = await call(await handlerOf(name), {
      body: { members: [{ email: 'x@example.test' }], user_id: client.id, role: 'admin' },
      token: client.token,
    })
    expect(res.status).toBe(403)
  })
})
