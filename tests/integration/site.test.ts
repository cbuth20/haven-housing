/**
 * The public website and the admin side outside the partner portal:
 * property listings, the contact form, password reset and staff user
 * management.
 */
import { describe, expect, it } from 'vitest'
import { handler as createProperty } from '../../netlify/functions/properties-create'
import { handler as updateProperty } from '../../netlify/functions/properties-update'
import { handler as deleteProperty } from '../../netlify/functions/properties-delete'
import { handler as searchProperties } from '../../netlify/functions/properties-search'
import { handler as contactForm } from '../../netlify/functions/form-submit-contact'
import { handler as resetRequest } from '../../netlify/functions/auth-reset-request'
import { handler as createUser } from '../../netlify/functions/users-create'
import { handler as listUsers } from '../../netlify/functions/users-list'
import { handler as deleteUser } from '../../netlify/functions/users-delete'
import { admin, call, emailsTo, linkIn, makeUser, tag } from './helpers'

describe('property listings', () => {
  it('a draft stays hidden until published; visitors never see the rent', async () => {
    const staff = await makeUser({ staff: true })
    const title = `Test Home ${tag()}`
    const created = await call(createProperty, {
      token: staff.token,
      body: { title, street_address: '1 Main St', city: 'Austin', state: 'TX', zip_code: '78701', monthly_rent: 2500, beds: 2 },
    })
    expect(created.status).toBe(201)
    const id = created.body.property?.id ?? created.body.id
    const find = async (token?: string) =>
      (await call(searchProperties, { token, body: { search: title } })).body.properties as Record<string, unknown>[]

    expect(await find()).toEqual([])

    expect((await call(updateProperty, { token: staff.token, body: { id, status: 'published' } })).status).toBe(200)
    const [publicView] = await find()
    expect(publicView.title).toBe(title)
    expect(publicView).not.toHaveProperty('monthly_rent')
    const [signedInView] = await find(staff.token)
    expect(Number(signedInView.monthly_rent)).toBe(2500)

    expect((await call(deleteProperty, { token: staff.token, body: { id } })).status).toBe(200)
    expect(await find()).toEqual([])
  })

  it('refuses a property without its required fields', async () => {
    const staff = await makeUser({ staff: true })
    const res = await call(createProperty, { token: staff.token, body: { title: 'Missing address' } })
    expect(res.status).toBe(400)
  })
})

describe('contact form', () => {
  it('saves a submission', async () => {
    const email = `visitor-${tag()}@example.test`
    const res = await call(contactForm, {
      body: { fullName: 'Vera Visitor', email, subject: 'Hello', message: 'Need housing' },
    })
    expect(res.status).toBe(201)
    const { data } = await admin.from('form_submissions').select('form_type').eq('submitter_email', email)
    expect(data).toEqual([{ form_type: 'contact' }])
  })

  it('quietly drops a bot that fills the hidden field', async () => {
    const email = `bot-${tag()}@example.test`
    const res = await call(contactForm, {
      body: { fullName: 'Bot', email, subject: 'x', message: 'x', company_website: 'http://spam.example' },
    })
    expect(res.status).toBe(201)
    const { data } = await admin.from('form_submissions').select('id').eq('submitter_email', email)
    expect(data).toEqual([])
  })
})

describe('password reset', () => {
  it('emails a reset link, answers the same for unknown addresses, and throttles repeats', async () => {
    const user = await makeUser()
    const known = await call(resetRequest, { body: { email: user.email } })
    const unknown = await call(resetRequest, { body: { email: `nobody-${tag()}@example.test` } })
    expect(known).toEqual(unknown)
    expect(known.status).toBe(200)

    const [message] = emailsTo(user.email)
    expect(linkIn(message, '/auth/callback')).toContain('type=recovery')

    await call(resetRequest, { body: { email: user.email } })
    expect(emailsTo(user.email)).toHaveLength(1)
  })
})

describe('staff user management', () => {
  it('creates, lists and deletes an account, but not their own', async () => {
    const staff = await makeUser({ staff: true })
    const email = `made-${tag()}@example.test`
    const created = await call(createUser, { token: staff.token, body: { email, full_name: 'Made Up', role: 'client' } })
    expect(created.status).toBe(201)

    const listed = await call(listUsers, { method: 'GET', token: staff.token })
    const made = (listed.body.users as { id: string; email: string }[]).find((u) => u.email === email)!
    expect(made).toBeTruthy()

    expect((await call(deleteUser, { method: 'DELETE', token: staff.token, body: { userId: staff.id } })).status).toBe(400)
    expect((await call(deleteUser, { method: 'DELETE', token: staff.token, body: { userId: made.id } })).status).toBe(200)
    const { data } = await admin.from('user_profiles').select('id').eq('id', made.id)
    expect(data).toEqual([])
  })
})
