import { afterEach, describe, expect, it, vi } from 'vitest'
import { SalesforceClient } from './salesforce-client'

const credentials = { clientId: 'id', clientSecret: 'secret', loginUrl: 'my-org.my.salesforce.com' }

function stubFetch() {
  const fetchMock = vi.fn(async (url: string) => {
    if (url.endsWith('/services/oauth2/token')) {
      return new Response(
        JSON.stringify({ access_token: 'token', instance_url: 'https://my-org.my.salesforce.com' }),
        { status: 200 },
      )
    }
    return new Response(JSON.stringify({ records: [{ Id: '001' }], done: true }), { status: 200 })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('SalesforceClient', () => {
  it('adds https:// to a login URL given as a bare host', async () => {
    const fetchMock = stubFetch()
    await new SalesforceClient(credentials).authenticate()
    expect(fetchMock.mock.calls[0][0]).toBe('https://my-org.my.salesforce.com/services/oauth2/token')
  })

  it('accepts a fractional deadline (a share of a time budget)', async () => {
    stubFetch()
    const client = new SalesforceClient(credentials).setDeadline(Date.now() + 25000 / 3)
    await expect(client.query('SELECT Id FROM Account')).resolves.toEqual([{ Id: '001' }])
  })
})
