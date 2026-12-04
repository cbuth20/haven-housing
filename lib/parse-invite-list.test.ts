import { describe, it, expect } from 'vitest'
import { parseInviteList } from './parse-invite-list'

describe('parseInviteList', () => {
  it('reads a bare email address', () => {
    expect(parseInviteList('jane@acme.com').people).toEqual([
      { email: 'jane@acme.com', full_name: '' },
    ])
  })

  it('reads name and email in either order with comma, semicolon or tab', () => {
    const { people } = parseInviteList(
      ['Jane Doe, jane@acme.com', 'bob@acme.com; Bob Ray', 'Ann Lee\tann@acme.com'].join('\n')
    )
    expect(people).toEqual([
      { email: 'jane@acme.com', full_name: 'Jane Doe' },
      { email: 'bob@acme.com', full_name: 'Bob Ray' },
      { email: 'ann@acme.com', full_name: 'Ann Lee' },
    ])
  })

  it('joins separate first and last name columns', () => {
    expect(parseInviteList('Jane\tDoe\tjane@acme.com').people).toEqual([
      { email: 'jane@acme.com', full_name: 'Jane Doe' },
    ])
  })

  it('reads the "Name <email>" form and strips quotes', () => {
    expect(parseInviteList('"Jane Doe" <Jane@Acme.com>').people).toEqual([
      { email: 'jane@acme.com', full_name: 'Jane Doe' },
    ])
  })

  it('lowercases addresses and keeps only the first of a duplicate', () => {
    const result = parseInviteList('Jane, JANE@acme.com\njane@acme.com')
    expect(result.people).toHaveLength(1)
    expect(result.duplicates).toEqual(['jane@acme.com'])
  })

  it('reports lines without a usable address', () => {
    const result = parseInviteList('Jane Doe\njane@acme\nbob@acme.com')
    expect(result.people.map((p) => p.email)).toEqual(['bob@acme.com'])
    expect(result.invalid).toEqual(['Jane Doe', 'jane@acme'])
  })

  it('ignores blank lines, Windows line endings and a header row', () => {
    const result = parseInviteList('Name, Email\r\n\r\nJane Doe, jane@acme.com\r\n')
    expect(result.people).toEqual([{ email: 'jane@acme.com', full_name: 'Jane Doe' }])
    expect(result.invalid).toEqual([])
  })

  it('returns nothing for empty input', () => {
    expect(parseInviteList('  \n ')).toEqual({ people: [], invalid: [], duplicates: [] })
  })
})
