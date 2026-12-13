// Salesforce OAuth2 Client Credentials integration

interface SalesforceTokenResponse {
  access_token: string
  instance_url: string
  token_type: string
}

export interface SalesforceCredentials {
  clientId: string
  clientSecret: string
  loginUrl: string
}

/**
 * Longest wait for any one Salesforce call. Netlify stops a function after
 * about 10 seconds (30 for scheduled ones), so a hung call must give up first.
 */
const REQUEST_TIMEOUT_MS = 8000

export class SalesforceClient {
  private clientId: string
  private clientSecret: string
  private loginUrl: string
  private accessToken: string | null = null
  private instanceUrl: string | null = null
  /** Epoch ms after which no call is started or waited on; null for none. */
  private deadline: number | null = null

  /**
   * Stop every call by this time (epoch ms), on top of the per-call limit.
   * A call that would run past it fails with a timeout instead.
   */
  setDeadline(deadline: number | null): this {
    this.deadline = deadline
    return this
  }

  /** fetch that gives up after REQUEST_TIMEOUT_MS or at the deadline, whichever is first. */
  private fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
    let wait = REQUEST_TIMEOUT_MS
    if (this.deadline !== null) {
      wait = Math.min(wait, this.deadline - Date.now())
      if (wait <= 0) return Promise.reject(new Error('Salesforce call skipped: out of time'))
    }
    // AbortSignal.timeout throws on a fractional delay, and a shared time
    // budget (a third of the sync's, say) is often fractional.
    return fetch(url, { ...init, signal: AbortSignal.timeout(Math.max(1, Math.floor(wait))) })
  }

  /** With no argument, uses the main site's credentials (contact form leads). */
  constructor(credentials?: SalesforceCredentials) {
    this.clientId = credentials?.clientId ?? process.env.SALESFORCE_CLIENT_ID ?? ''
    this.clientSecret = credentials?.clientSecret ?? process.env.SALESFORCE_CLIENT_SECRET ?? ''
    this.loginUrl =
      credentials?.loginUrl ?? process.env.SALESFORCE_LOGIN_URL ?? 'https://login.salesforce.com'
  }

  private get isConfigured(): boolean {
    return !!(this.clientId && this.clientSecret)
  }

  async authenticate(): Promise<void> {
    if (!this.isConfigured) {
      throw new Error('Salesforce credentials not configured')
    }

    // Accept a bare host ("my-org.my.salesforce.com") as well as a full URL.
    const base = this.loginUrl.trim().replace(/\/+$/, '')
    const origin = /^https?:\/\//i.test(base) ? base : `https://${base}`
    const tokenUrl = `${origin}/services/oauth2/token`
    console.log('Salesforce auth attempt:', tokenUrl)

    const params = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: this.clientId,
      client_secret: this.clientSecret,
    })

    let response: Response
    try {
      response = await this.fetchWithTimeout(tokenUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params.toString(),
      })
    } catch (fetchError: any) {
      console.error('Salesforce fetch error:', fetchError.message, '| URL:', tokenUrl)
      throw new Error(`Salesforce fetch failed for ${tokenUrl}: ${fetchError.message}`)
    }

    if (!response.ok) {
      const errorBody = await response.text()
      console.error('Salesforce auth failed:', response.status, errorBody)
      throw new Error(`Salesforce authentication failed: ${response.status} ${errorBody}`)
    }

    const data: SalesforceTokenResponse = await response.json()
    this.accessToken = data.access_token
    this.instanceUrl = data.instance_url
    console.log('Salesforce authenticated, instance:', this.instanceUrl)
  }

  private async request(
    path: string,
    method: string,
    body?: any,
    extraHeaders: Record<string, string> = {}
  ): Promise<any> {
    if (!this.accessToken || !this.instanceUrl) {
      await this.authenticate()
    }

    const send = () =>
      this.fetchWithTimeout(`${this.instanceUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          'Content-Type': 'application/json',
          ...extraHeaders,
        },
        body: body ? JSON.stringify(body) : undefined,
      })

    const response = await send()

    if (response.status === 401) {
      // Token expired — re-authenticate and retry once
      await this.authenticate()
      const retry = await send()
      if (!retry.ok) {
        const errorBody = await retry.text()
        throw new Error(`Salesforce API error (retry): ${retry.status} ${errorBody}`)
      }
      return retry.status === 204 ? null : retry.json()
    }

    if (!response.ok) {
      const errorBody = await response.text()
      throw new Error(`Salesforce API error: ${response.status} ${errorBody}`)
    }

    return response.status === 204 ? null : response.json()
  }

  /**
   * Create a Lead in Salesforce from a contact form submission.
   * Returns the new Lead's Salesforce ID.
   */
  async createLead(data: {
    fullName: string
    email: string
    phone?: string
    subject?: string
    message?: string
    source?: string
  }): Promise<string> {
    const nameParts = data.fullName.trim().split(/\s+/)
    const firstName = nameParts.length > 1 ? nameParts.slice(0, -1).join(' ') : ''
    const lastName = nameParts.length > 1 ? nameParts[nameParts.length - 1] : nameParts[0]

    const leadPayload: Record<string, any> = {
      LastName: lastName,
      Email: data.email,
      LeadSource: data.source || 'Website - Contact Form',
      Company: '[Individual]',
    }

    if (firstName) leadPayload.FirstName = firstName
    if (data.phone) leadPayload.Phone = data.phone
    if (data.subject) leadPayload.Title = data.subject

    const result = await this.request(
      '/services/data/v62.0/sobjects/Lead',
      'POST',
      leadPayload
    )

    return result.id
  }

  /**
   * Create a Contact in Salesforce.
   * Returns the new Contact's Salesforce ID.
   */
  async createContact(data: {
    fullName: string
    email: string
    phone?: string
    description?: string
    accountId?: string
  }): Promise<string> {
    const nameParts = data.fullName.trim().split(/\s+/)
    const firstName = nameParts.length > 1 ? nameParts.slice(0, -1).join(' ') : ''
    const lastName = nameParts.length > 1 ? nameParts[nameParts.length - 1] : nameParts[0]

    const contactPayload: Record<string, any> = {
      LastName: lastName,
    }

    if (firstName) contactPayload.FirstName = firstName
    if (data.email) contactPayload.Email = data.email
    if (data.phone) contactPayload.Phone = data.phone
    if (data.description) contactPayload.Description = data.description
    if (data.accountId) contactPayload.AccountId = data.accountId

    const result = await this.request(
      '/services/data/v62.0/sobjects/Contact',
      'POST',
      contactPayload
    )

    return result.id
  }

  /**
   * Create a record and return its id.
   *
   * `allowDuplicates` sends the header that lets a save through a duplicate
   * rule set to "Allow" with an alert. Without it, Salesforce rejects such a
   * save from the API with DUPLICATES_DETECTED; the rule still reports it.
   */
  async createRecord(
    objectName: string,
    fields: Record<string, unknown>,
    options: { allowDuplicates?: boolean } = {}
  ): Promise<string> {
    const result = await this.request(
      `/services/data/v62.0/sobjects/${objectName}`,
      'POST',
      fields,
      options.allowDuplicates ? { 'Sforce-Duplicate-Rule-Header': 'allowSave=true' } : {}
    )
    if (!result?.id) {
      throw new Error(`Salesforce create of ${objectName} returned no record ID`)
    }
    return result.id
  }

  /** Update fields on one record by its id. */
  async updateRecord(objectName: string, id: string, fields: Record<string, unknown>): Promise<void> {
    await this.request(
      `/services/data/v62.0/sobjects/${objectName}/${encodeURIComponent(id)}`,
      'PATCH',
      fields,
      { 'Sforce-Duplicate-Rule-Header': 'allowSave=true' }
    )
  }

  /**
   * Run a SOQL query and return every record, following Salesforce's paging.
   */
  async query<T>(soql: string): Promise<T[]> {
    const records: T[] = []
    let path: string | null = `/services/data/v62.0/query?q=${encodeURIComponent(soql)}`
    while (path) {
      const page: { records?: T[]; done?: boolean; nextRecordsUrl?: string } =
        await this.request(path, 'GET')
      records.push(...(page.records ?? []))
      path = page.done === false && page.nextRecordsUrl ? page.nextRecordsUrl : null
    }
    return records
  }

  /**
   * Create or update a record, matched on an external ID field.
   * Returns the record's Salesforce ID.
   *
   * Safe to repeat: the same external ID always lands on the same record.
   * `fields` must not include the external ID field itself.
   */
  async upsertByExternalId(
    objectName: string,
    externalIdField: string,
    externalId: string,
    fields: Record<string, unknown>
  ): Promise<string> {
    const result = await this.request(
      `/services/data/v62.0/sobjects/${objectName}/${externalIdField}/${encodeURIComponent(externalId)}`,
      'PATCH',
      fields
    )

    if (!result?.id) {
      throw new Error(`Salesforce upsert of ${objectName} returned no record ID`)
    }
    return result.id
  }
}

/**
 * Client for the partner portal's own Salesforce login.
 *
 * The portal has separate credentials from the main site on purpose: its
 * login is limited to the portal permission set, and while the portal is in
 * development it points at the sandbox. It never falls back to the main
 * site's credentials. Returns null when the portal credentials are not set.
 */
export function createPortalSalesforceClient(): SalesforceClient | null {
  const clientId = process.env.SALESFORCE_PORTAL_CLIENT_ID
  const clientSecret = process.env.SALESFORCE_PORTAL_CLIENT_SECRET
  const loginUrl = process.env.SALESFORCE_PORTAL_LOGIN_URL
  if (!clientId || !clientSecret || !loginUrl) {
    return null
  }
  return new SalesforceClient({ clientId, clientSecret, loginUrl })
}

export function createSalesforceClient(): SalesforceClient | null {
  const clientId = process.env.SALESFORCE_CLIENT_ID
  const clientSecret = process.env.SALESFORCE_CLIENT_SECRET
  if (!clientId || !clientSecret) {
    return null
  }
  return new SalesforceClient()
}
