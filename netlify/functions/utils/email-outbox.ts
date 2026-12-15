import { mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import { randomUUID } from 'crypto'

/** The part of Postmark's client the site uses. */
export interface EmailSender {
  sendEmail(message: {
    From: string
    To: string
    Subject: string
    HtmlBody?: string
    TextBody?: string
    MessageStream?: string
  }): Promise<unknown>
}

/**
 * For automated tests only: when EMAIL_OUTBOX_DIR is set, emails are written
 * to that folder as JSON instead of being sent, so tests can read the links
 * in them. Never active on a Netlify production deploy, even if the variable
 * is set by mistake.
 */
export function outboxSender(): EmailSender | null {
  const dir = process.env.EMAIL_OUTBOX_DIR
  if (!dir || process.env.CONTEXT === 'production') return null
  return {
    async sendEmail(message) {
      mkdirSync(dir, { recursive: true })
      const file = join(dir, `${Date.now()}-${randomUUID()}.json`)
      writeFileSync(file, JSON.stringify({ ...message, sentAt: new Date().toISOString() }, null, 2))
      return { MessageID: randomUUID() }
    },
  }
}
