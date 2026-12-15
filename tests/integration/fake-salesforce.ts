/**
 * An in-memory Salesforce org for integration tests. It replaces the
 * SalesforceClient methods the portal uses, so no request leaves the machine.
 *
 * It understands only the SOQL the portal sends (compared without regard to
 * case, as Salesforce does): SELECT … FROM Object WHERE
 * conditions joined by AND, each `Field IN (…)`, `Field = '…'` or
 * `Field != null`. Records are returned whole (extra fields don't matter to
 * the portal), so relationship fields such as Submitted_By__r are stored on
 * the record by the test.
 */
import { randomBytes } from 'crypto'
import { vi } from 'vitest'
import { SalesforceClient } from '../../netlify/functions/utils/salesforce-client'

type SObject = Record<string, unknown> & { Id: string }

export interface FakeSalesforce {
  records: Map<string, SObject[]>
  add(object: string, record: Partial<SObject>): SObject
  all(object: string): SObject[]
  find(object: string, id: string): SObject | undefined
  /** The next call to `method` throws this message. */
  failNext(method: 'createRecord' | 'updateRecord' | 'upsertByExternalId' | 'query', message: string): void
  calls: { method: string; args: unknown[] }[]
  restore(): void
}

const PREFIX: Record<string, string> = {
  Contact: '003',
  Account: '001',
  Referral__c: 'a0t',
  Rebate__c: 'a0r',
  Rebate_Payment__c: 'a0p',
}

/** A random 18-character id with the object's prefix, unique across runs. */
export function fakeId(object: string): string {
  return `${PREFIX[object] ?? 'a00'}${randomBytes(6).toString('hex').toUpperCase()}AAA`
}

function splitList(list: string): string[] {
  return list.split(',').map((v) => v.trim().replace(/^'|'$/g, '').replace(/\\'/g, "'"))
}

/** SOQL compares text without regard to case. */
const lower = (value: unknown) => String(value ?? '').toLowerCase()

function matches(record: SObject, where: string): boolean {
  if (!where) return true
  return where.split(/\s+AND\s+/i).every((cond) => {
    let m = cond.match(/^(\w+)\s+IN\s+\((.*)\)$/i)
    if (m) return splitList(m[2]).map(lower).includes(lower(record[m[1]]))
    m = cond.match(/^(\w+)\s*=\s*'(.*)'$/)
    if (m) return lower(record[m[1]]) === lower(m[2].replace(/\\'/g, "'"))
    m = cond.match(/^(\w+)\s*!=\s*null$/i)
    if (m) return record[m[1]] != null
    throw new Error(`Fake Salesforce can't evaluate: ${cond}`)
  })
}

export function installFakeSalesforce(): FakeSalesforce {
  const records = new Map<string, SObject[]>()
  const failures = new Map<string, string>()
  const calls: { method: string; args: unknown[] }[] = []
  const table = (object: string) => {
    if (!records.has(object)) records.set(object, [])
    return records.get(object)!
  }
  const maybeFail = (method: string) => {
    const message = failures.get(method)
    if (message) {
      failures.delete(method)
      throw new Error(message)
    }
  }

  const spies = [
    vi.spyOn(SalesforceClient.prototype, 'authenticate').mockResolvedValue(undefined),
    vi.spyOn(SalesforceClient.prototype, 'query').mockImplementation(async function <T>(soql: string) {
      calls.push({ method: 'query', args: [soql] })
      maybeFail('query')
      const m = soql.replace(/\s+/g, ' ').match(/ FROM (\w+)(?: WHERE (.*))?$/i)
      if (!m) throw new Error(`Fake Salesforce can't parse: ${soql}`)
      return table(m[1]).filter((r) => matches(r, (m[2] ?? '').trim())).map((r) => ({ ...r })) as T[]
    } as SalesforceClient['query']),
    vi.spyOn(SalesforceClient.prototype, 'createRecord').mockImplementation(async (object, fields, options) => {
      calls.push({ method: 'createRecord', args: [object, fields, options] })
      maybeFail('createRecord')
      const record = { ...fields, Id: fakeId(object) } as SObject
      table(object).push(record)
      return record.Id
    }),
    vi.spyOn(SalesforceClient.prototype, 'updateRecord').mockImplementation(async (object, id, fields) => {
      calls.push({ method: 'updateRecord', args: [object, id, fields] })
      maybeFail('updateRecord')
      const record = table(object).find((r) => r.Id === id)
      if (!record) throw new Error(`ENTITY_IS_DELETED: ${object} ${id} not found`)
      Object.assign(record, fields)
    }),
    vi.spyOn(SalesforceClient.prototype, 'upsertByExternalId').mockImplementation(
      async (object, field, externalId, fields) => {
        calls.push({ method: 'upsertByExternalId', args: [object, field, externalId, fields] })
        maybeFail('upsertByExternalId')
        let record = table(object).find((r) => r[field] === externalId)
        if (!record) {
          record = { Id: fakeId(object), [field]: externalId } as SObject
          table(object).push(record)
        }
        Object.assign(record, fields)
        return record.Id
      }
    ),
  ]

  return {
    records,
    add(object, record) {
      // Salesforce always sets CreatedDate.
      const full = { Id: fakeId(object), CreatedDate: new Date().toISOString(), ...record } as SObject
      table(object).push(full)
      return full
    },
    all: (object) => table(object),
    find: (object, id) => table(object).find((r) => r.Id === id),
    failNext: (method, message) => failures.set(method, message),
    calls,
    restore: () => spies.forEach((s) => s.mockRestore()),
  }
}
