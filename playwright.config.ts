import { defineConfig, devices } from '@playwright/test'
import { execSync } from 'child_process'
import { mkdirSync, rmSync } from 'fs'
import path from 'path'

/**
 * Browser smoke tests. They run the site with `netlify dev` against the LOCAL
 * Supabase stack (`supabase start`), never the hosted project. Emails are
 * written to e2e/.outbox instead of being sent, and Salesforce is switched
 * off. Run with `npm run test:e2e`.
 */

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
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = stack.ANON_KEY
}
process.env.NEXT_PUBLIC_SUPABASE_URL ||= process.env.SUPABASE_URL
if (!['127.0.0.1', 'localhost'].includes(new URL(process.env.SUPABASE_URL!).hostname)) {
  throw new Error('Browser tests only run against a local Supabase stack')
}

const outbox = path.join(__dirname, 'e2e', '.outbox')
rmSync(outbox, { recursive: true, force: true })
mkdirSync(outbox, { recursive: true })
process.env.EMAIL_OUTBOX_DIR = outbox

const PORT = 8888

export default defineConfig({
  testDir: './e2e',
  // One database and one dev server: run tests one at a time.
  workers: 1,
  fullyParallel: false,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `npx netlify dev --offline --port ${PORT} --target-port 3000 --command "npx next dev -p 3000"`,
    url: `http://localhost:${PORT}`,
    // Always a fresh server: one started by hand wouldn't write emails to the outbox.
    reuseExistingServer: false,
    timeout: 240_000,
    env: {
      SUPABASE_URL: process.env.SUPABASE_URL!,
      SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY!,
      NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL!,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      NEXT_PUBLIC_APP_URL: `http://localhost:${PORT}`,
      EMAIL_OUTBOX_DIR: outbox,
      // Off: no test may reach a real Salesforce org.
      SALESFORCE_PORTAL_LOGIN_URL: 'http://127.0.0.1:9',
      SALESFORCE_PORTAL_CLIENT_ID: 'off',
      SALESFORCE_PORTAL_CLIENT_SECRET: 'off',
      SALESFORCE_CLIENT_ID: '',
      SALESFORCE_CLIENT_SECRET: '',
      POSTMARK_API_KEY: '',
      TURNSTILE_SECRET_KEY: '',
      NEXT_PUBLIC_TURNSTILE_SITE_KEY: '',
    },
  },
})
