import { describe, it, expect } from 'vitest'
import { formatInvitee, parseInviteList } from './parse-invite-list'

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

  it('invites everyone when several addresses share a line', () => {
    expect(parseInviteList('a@x.com, b@x.com').people).toEqual([
      { email: 'a@x.com', full_name: '' },
      { email: 'b@x.com', full_name: '' },
    ])
    expect(parseInviteList('Ann, a@x.com, Bob Lee, b@x.com').people).toEqual([
      { email: 'a@x.com', full_name: 'Ann' },
      { email: 'b@x.com', full_name: 'Bob Lee' },
    ])
  })

  it('reads an address list copied from Outlook', () => {
    expect(parseInviteList('Ann Ames <a@x.com>; Bob <b@x.com>;').people).toEqual([
      { email: 'a@x.com', full_name: 'Ann Ames' },
      { email: 'b@x.com', full_name: 'Bob' },
    ])
    expect(parseInviteList('Ann <a@x.com>;').people).toEqual([{ email: 'a@x.com', full_name: 'Ann' }])
  })

  it('keeps commas inside quoted names and in the angle form', () => {
    expect(parseInviteList('"Doe, Jane","jane@x.com"').people).toEqual([
      { email: 'jane@x.com', full_name: 'Doe, Jane' },
    ])
    expect(parseInviteList('Doe, Jane <jane@x.com>').people).toEqual([
      { email: 'jane@x.com', full_name: 'Doe, Jane' },
    ])
  })

  it('skips a spreadsheet header row with separate name columns', () => {
    const result = parseInviteList('First Name\tLast Name\tEmail\nJo\tLee\tjo@x.com')
    expect(result.invalid).toEqual([])
    expect(result.people).toEqual([{ email: 'jo@x.com', full_name: 'Jo Lee' }])
  })

  it('formats people so they parse back the same, for a retry', () => {
    const people = [
      { email: 'jane@x.com', full_name: 'Doe, Jane' },
      { email: 'b@x.com', full_name: '' },
    ]
    expect(parseInviteList(people.map(formatInvitee).join('\n')).people).toEqual(people)
  })
})
