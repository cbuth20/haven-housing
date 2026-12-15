/**
 * Shared helpers for integration tests: make people and companies in the
 * local database, sign them in, and call Netlify functions directly.
 *
 * Every test makes its own data with unique addresses, so tests don't depend
 * on each other or on the seed, and the suite can run on a database that
 * already has data in it.
 */
import { randomBytes, randomUUID } from 'crypto'
import { readdirSync, readFileSync } from 'fs'
import { join } from 'path'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { Handler, HandlerResponse } from '@netlify/functions'

export const admin: SupabaseClient = createClient(
  process.env.SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { persistSession: false, autoRefreshToken: false } }
)

/** Short random tag for unique names and addresses. */
export function tag(): string {
  return randomBytes(4).toString('hex')
}

/** A throwaway password that meets the site's rules. Test value only. */
export function testPassword(): string {
  return `Test-${randomBytes(6).toString('hex')}-9a`
}

export interface TestUser {
  id: string
  email: string
  password: string
  token: string
}

/** Signs in with a password and returns the access token. */
export async function signIn(email: string, password: string): Promise<string> {
  const client = createClient(process.env.SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data, error } = await client.auth.signInWithPassword({ email, password })
  if (error || !data.session) throw new Error(`Sign-in failed for ${email}: ${error?.message}`)
  return data.session.access_token
}

/**
 * A confirmed, onboarded account. `staff` makes it a Haven admin; `company`
 * adds it to a partner company with the given role.
 */
export async function makeUser(
  options: {
    staff?: boolean
    company?: string
    partnerRole?: 'member' | 'admin'
    name?: string
    onboarded?: boolean
    email?: string
  } = {}
): Promise<TestUser> {
  const email = options.email ?? `user-${tag()}@example.test`
  const password = testPassword()
  const name = options.name ?? `Test ${tag()}`
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: name },
  })
  if (error || !data.user) throw new Error(`createUser failed: ${error?.message}`)
  const id = data.user.id

  // The signup trigger makes the profile; wait for it, then set role and setup.
  for (let i = 0; i < 20; i++) {
    const { data: row } = await admin
      .from('user_profiles')
      .update({ role: options.staff ? 'admin' : 'client', is_onboarded: options.onboarded ?? true, full_name: name })
      .eq('id', id)
      .select('id')
      .maybeSingle()
    if (row) break
    await new Promise((r) => setTimeout(r, 100))
  }

  if (options.company) {
    const { error: memberError } = await admin
      .from('partner_members')
      .insert({ user_id: id, company_id: options.company, role: options.partnerRole ?? 'member' })
    if (memberError) throw new Error(`membership failed: ${memberError.message}`)
  }

  return { id, email, password, token: await signIn(email, password) }
}

export async function makeCompany(
  options: { name?: string; salesforceAccountId?: string | null; active?: boolean } = {}
): Promise<{ id: string; name: string; salesforce_account_id: string | null }> {
  const { data, error } = await admin
    .from('partner_companies')
    .insert({
      name: options.name ?? `Company ${tag()}`,
      salesforce_account_id: options.salesforceAccountId ?? null,
      is_active: options.active ?? true,
    })
    .select('id, name, salesforce_account_id')
    .single()
  if (error) throw new Error(`company failed: ${error.message}`)
  return data
}

export async function makeReferral(fields: Record<string, unknown>): Promise<{ id: string }> {
  const { data, error } = await admin
    .from('referrals')
    .insert({ insured_first_name: 'Ivy', insured_last_name: `Insured${tag()}`, ...fields })
    .select('id')
    .single()
  if (error) throw new Error(`referral failed: ${error.message}`)
  return data
}

/** A database client acting as a browser would: anon key plus the user's token. */
export function browser(token?: string): SupabaseClient {
  return createClient(process.env.SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: token ? { headers: { Authorization: `Bearer ${token}` } } : {},
  })
}

export interface Called {
  status: number
  body: any
}

/** Calls a Netlify function handler the way Netlify would. */
export async function call(
  handler: Handler,
  options: { method?: string; body?: unknown; token?: string; query?: Record<string, string> } = {}
): Promise<Called> {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (options.token) headers.authorization = `Bearer ${options.token}`
  const response = (await handler(
    {
      httpMethod: options.method ?? 'POST',
      headers,
      multiValueHeaders: {},
      body: options.body === undefined ? null : JSON.stringify(options.body),
      isBase64Encoded: false,
      path: '/.netlify/functions/test',
      rawUrl: 'http://localhost:8888/.netlify/functions/test',
      rawQuery: '',
      queryStringParameters: options.query ?? null,
      multiValueQueryStringParameters: null,
    },
    { functionName: 'test', awsRequestId: randomUUID() } as never
  )) as HandlerResponse
  let body: unknown = response.body
  try {
    body = response.body ? JSON.parse(response.body) : null
  } catch {
    // Some functions answer in plain text.
  }
  return { status: response.statusCode, body }
}

/** Emails "sent" to an address, oldest first (see email-outbox.ts). */
export function emailsTo(address: string): { Subject: string; TextBody?: string; HtmlBody?: string }[] {
  const dir = process.env.EMAIL_OUTBOX_DIR!
  let files: string[] = []
  try {
    files = readdirSync(dir).sort()
  } catch {
    return []
  }
  return files
    .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')))
    .filter((m) => String(m.To).toLowerCase() === address.toLowerCase())
}

/** The first link in an email's text that contains `fragment`. */
export function linkIn(email: { TextBody?: string; HtmlBody?: string }, fragment: string): string {
  const text = email.TextBody ?? email.HtmlBody ?? ''
  const link = text.match(/https?:\/\/[^\s"<]+/g)?.find((l) => l.includes(fragment))
  if (!link) throw new Error(`No link containing ${fragment} in email`)
  return link.replace(/&amp;/g, '&')
}
