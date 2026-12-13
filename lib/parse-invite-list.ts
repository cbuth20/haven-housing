/**
 * Parses a pasted list of people to invite, one per line.
 *
 * Accepted line shapes:
 *   jane@acme.com
 *   Jane Doe, jane@acme.com          (either order; comma, semicolon or tab)
 *   "Doe, Jane",jane@acme.com        (a quoted field keeps its commas)
 *   Jane Doe <jane@acme.com>         (or "Doe, Jane <jane@acme.com>")
 *   a@acme.com, b@acme.com           (several people on one line)
 *   Ann <a@acme.com>; Bob <b@acme.com>   (as copied from Outlook)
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

/** One person in "Name <email>" form, with any trailing separator Outlook adds. */
const SINGLE_ANGLE = /^([^<>]*)<([^<>]+)>[\s,;]*$/
const ANGLE_FIELD = /^([^<>]*)<([^<>]+)>$/

/** Splits on comma, semicolon or tab, but not inside double quotes or <...>. */
function splitFields(line: string): string[] {
  const fields: string[] = []
  let current = ''
  let inQuotes = false
  let inAngle = false
  for (const ch of line) {
    if (ch === '"') inQuotes = !inQuotes
    else if (ch === '<' && !inQuotes) inAngle = true
    else if (ch === '>' && !inQuotes) inAngle = false
    if (!inQuotes && !inAngle && (ch === ',' || ch === ';' || ch === '\t')) {
      fields.push(current)
      current = ''
    } else {
      current += ch
    }
  }
  fields.push(current)
  return fields.map((f) => f.trim()).filter(Boolean)
}

/**
 * The people on one line. A line with one address gives one person, named by
 * everything else on it (so first and last name columns are joined). A line
 * with several gives one person per address, each named by the text just
 * before it.
 */
function peopleOnLine(line: string): { email: string; name: string }[] {
  const single = line.match(SINGLE_ANGLE)
  if (single && EMAIL.test(single[2].trim())) {
    return [{ email: single[2].trim(), name: single[1].replace(/[\s,;]+$/, '') }]
  }

  const fields = splitFields(line).map((raw) => {
    // A spreadsheet export may quote any field.
    const field = raw.replace(/^"(.*)"$/, '$1').trim()
    const angle = field.match(ANGLE_FIELD)
    if (angle && EMAIL.test(angle[2].trim())) return { email: angle[2].trim(), name: angle[1] }
    if (EMAIL.test(field)) return { email: field, name: '' }
    return { email: '', name: field }
  })

  const withEmail = fields.filter((f) => f.email)
  if (withEmail.length === 0) return []
  if (withEmail.length === 1) {
    const [person] = withEmail
    const names = fields.filter((f) => !f.email).map((f) => f.name)
    return [{ email: person.email, name: [person.name, ...names].filter((n) => n.trim()).join(' ') }]
  }

  // Several addresses: plain text names the address that follows it.
  const people: { email: string; name: string }[] = []
  let pendingName = ''
  for (const field of fields) {
    if (!field.email) {
      pendingName = [pendingName, field.name].filter(Boolean).join(' ')
      continue
    }
    people.push({ email: field.email, name: field.name.trim() || pendingName })
    pendingName = ''
  }
  return people
}

export function parseInviteList(text: string): ParsedInviteList {
  const people: ParsedInvitee[] = []
  const invalid: string[] = []
  const duplicates: string[] = []
  const seen = new Set<string>()

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue

    const found = peopleOnLine(line)
    if (found.length === 0) {
      // A header row, such as "Name, Email" or "First Name<TAB>Last Name<TAB>Email",
      // is not a mistake worth reporting.
      const isHeader = people.length === 0 && invalid.length === 0 && /\be-?mail\b/i.test(line)
      if (!isHeader) invalid.push(line)
      continue
    }

    for (const person of found) {
      const email = person.email.toLowerCase()
      if (seen.has(email)) {
        duplicates.push(email)
        continue
      }
      seen.add(email)
      people.push({ email, full_name: cleanName(person.name) })
    }
  }

  return { people, invalid, duplicates }
}

/**
 * One line per person in a form parseInviteList reads back unchanged, for
 * putting people back in the box to retry.
 */
export function formatInvitee(person: ParsedInvitee): string {
  const name = person.full_name.replace(/[<>]/g, '').trim()
  return name ? `${name} <${person.email}>` : person.email
}
