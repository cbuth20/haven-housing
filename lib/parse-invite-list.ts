/**
 * Parses a pasted list of people to invite, one per line.
 *
 * Accepted line shapes:
 *   jane@acme.com
 *   Jane Doe, jane@acme.com          (either order; comma, semicolon or tab)
 *   Jane Doe <jane@acme.com>
 *
 * Tabs are accepted so rows can be pasted straight from a spreadsheet.
 */

export interface ParsedInvitee {
  email: string
  full_name: string
}

export interface ParsedInviteList {
  people: ParsedInvitee[]
  /** Lines with no usable email address, as typed. */
  invalid: string[]
  /** Addresses that appeared more than once; only the first is kept. */
  duplicates: string[]
}

const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/

function cleanName(value: string): string {
  return value.trim().replace(/^["']+|["']+$/g, '').replace(/\s+/g, ' ').trim()
}

export function parseInviteList(text: string): ParsedInviteList {
  const people: ParsedInvitee[] = []
  const invalid: string[] = []
  const duplicates: string[] = []
  const seen = new Set<string>()

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue

    let email = ''
    let name = ''

    const angle = line.match(/^(.*)<([^<>]+)>\s*$/)
    if (angle) {
      name = angle[1]
      email = angle[2].trim()
    } else {
      const parts = line.split(/[,;\t]/).map((p) => p.trim()).filter(Boolean)
      const emailIndex = parts.findIndex((p) => EMAIL.test(p))
      if (emailIndex !== -1) {
        email = parts[emailIndex]
        name = parts.filter((_, i) => i !== emailIndex).join(' ')
      }
    }

    email = email.toLowerCase()

    if (!EMAIL.test(email)) {
      // A header row such as "Name, Email" is not a mistake worth reporting.
      if (!/^(full[ _]?name|name|email)\b/i.test(line) || people.length > 0) {
        invalid.push(line)
      }
      continue
    }

    if (seen.has(email)) {
      duplicates.push(email)
      continue
    }

    seen.add(email)
    people.push({ email, full_name: cleanName(name) })
  }

  return { people, invalid, duplicates }
}
