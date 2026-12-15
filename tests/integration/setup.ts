/**
 * Runs before every integration test file. Points the site's server code at
 * the LOCAL Supabase stack and nowhere else.
 *
 * Local values come from `supabase status -o env` unless SUPABASE_URL is
 * already set (CI sets it the same way). .env.local is deliberately not
 * read: it holds the Salesforce sandbox login, which tests must never use.
 */
import { execSync } from 'child_process'
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

function localStack(): Record<string, string> {
  const out = execSync('supabase status -o env', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  const values: Record<string, string> = {}
  for (const line of out.split(/\r?\n/)) {
    const match = line.match(/^([A-Z0-9_]+)="?(.*?)"?$/)
    if (match) values[match[1]] = match[2]
  }
  return values
}

if (!process.env.SUPABASE_URL) {
  const stack = localStack()
  process.env.SUPABASE_URL = stack.API_URL
  process.env.SUPABASE_SERVICE_ROLE_KEY = stack.SERVICE_ROLE_KEY
  process.env.NEXT_PUBLIC_SUPABASE_URL = stack.API_URL
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = stack.ANON_KEY
}
process.env.NEXT_PUBLIC_SUPABASE_URL ||= process.env.SUPABASE_URL

// Never the hosted project.
const host = new URL(process.env.SUPABASE_URL!).hostname
if (!['127.0.0.1', 'localhost'].includes(host)) {
  throw new Error(`Integration tests only run against a local Supabase stack, not ${host}`)
}

// Outside services: email goes to a folder, Salesforce calls go to the fake
// org (tests/integration/fake-salesforce.ts). The login URL points at a port
// nothing listens on, so a call the fake doesn't cover fails instead of
// reaching a real org.
process.env.EMAIL_OUTBOX_DIR ||= mkdtempSync(join(tmpdir(), 'haven-outbox-'))
process.env.SALESFORCE_PORTAL_LOGIN_URL = 'http://127.0.0.1:9'
process.env.SALESFORCE_PORTAL_CLIENT_ID = 'test-client'
process.env.SALESFORCE_PORTAL_CLIENT_SECRET = 'test-secret'
delete process.env.SALESFORCE_CLIENT_ID
delete process.env.SALESFORCE_CLIENT_SECRET
delete process.env.POSTMARK_API_KEY
delete process.env.TURNSTILE_SECRET_KEY
process.env.URL = 'http://localhost:8888'
