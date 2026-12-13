import { randomUUID } from 'crypto'
import { supabaseAdmin } from './supabase-client'
import type { SalesforceClient } from './salesforce-client'
import {
  CONTACT_ROLE,
  contactLookupQuery,
  contactName,
  contactVerifyQuery,
  normalizeEmail,
  pickContact,
  verifiedContact,
  type SalesforceContactRecord,
} from './referral-sync-map'

/** Salesforce Email fields hold 80 characters. */
const EMAIL_MAX = 80
/** Ids or emails per Contact query, to keep the request URL short. */
const QUERY_CHUNK = 100
/** Rows read per request. PostgREST returns at most 1,000 at a time. */
const PAGE = 1000

export interface MemberContactInput {
  user_id: string
  company_id: string
  role: string
  salesforce_contact_id: string | null
  email: string
  full_name: string | null
  /** The company's Salesforce Account. */
  account_id: string
}

export interface MemberContactResult {
  linked: number
  created: number
  rolesUpdated: number
  /** Members that could not be linked, for someone at Haven to sort out. */
  problems: string[]
  /** Contact id of each member after this run, keyed by user id. */
  contactIds: Map<string, string>
}

function chunks<T>(items: T[], size = QUERY_CHUNK): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

async function saveContactId(userId: string, contactId: string | null) {
  const { error } = await supabaseAdmin
    .from('partner_members')
    .update({ salesforce_contact_id: contactId })
    .eq('user_id', userId)
  if (error) throw new Error(`Saving Contact for member ${userId}: ${error.message}`)
}

/**
 * Gives each member a Contact on their company's Salesforce Account, so
 * Haven's team can pick them as Submitted By on a referral phoned in, and
 * keeps the Contact's Partner_Portal_Role__c equal to their portal role.
 *
 * A linked Contact that was deleted, merged away or moved to another account
 * is found again by email. A member without one gets the Contact on the
 * account with their email, or a new one. Contacts are never deleted, so
 * removing someone from the team leaves their Contact and its history alone.
 *
 * Each link is saved as soon as it is made, so a run that runs out of time
 * keeps its progress.
 */
export async function syncMemberContacts(
  client: SalesforceClient,
  members: MemberContactInput[]
): Promise<MemberContactResult> {
  const result: MemberContactResult = {
    linked: 0,
    created: 0,
    rolesUpdated: 0,
    problems: [],
    contactIds: new Map(),
  }

  const setRole = async (member: MemberContactInput, contact: SalesforceContactRecord) => {
    const wanted = CONTACT_ROLE[member.role]
    if (!wanted || contact.Partner_Portal_Role__c === wanted) return
    await client.updateRecord('Contact', contact.Id, { Partner_Portal_Role__c: wanted })
    result.rolesUpdated++
  }

  // 1. Check the Contacts already linked.
  const linked = members.filter((m) => m.salesforce_contact_id)
  const found: SalesforceContactRecord[] = []
  for (const ids of chunks(linked.map((m) => m.salesforce_contact_id as string))) {
    found.push(...(await client.query<SalesforceContactRecord>(contactVerifyQuery(ids))))
  }

  // One member's failure (a bad account id, say) is reported, not fatal to the rest.
  const each = async (member: MemberContactInput, run: () => Promise<void>) => {
    try {
      await run()
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Unknown error'
      result.problems.push(`${member.email}: ${reason.slice(0, 200)}`)
    }
  }

  const unlinked = members.filter((m) => !m.salesforce_contact_id)
  for (const member of linked) {
    await each(member, async () => {
      const contact = verifiedContact(member.salesforce_contact_id as string, member.account_id, found)
      if (contact) {
        result.contactIds.set(member.user_id, contact.Id)
        await setRole(member, contact)
      } else {
        await saveContactId(member.user_id, null)
        unlinked.push({ ...member, salesforce_contact_id: null })
      }
    })
  }

  // 2. Link the rest by email, creating a Contact where there is none.
  const usable = unlinked.filter((m) => {
    const email = normalizeEmail(m.email)
    if (email && email.length <= EMAIL_MAX) return true
    result.problems.push(`${m.email || m.user_id}: email can't be stored on a Salesforce Contact`)
    return false
  })

  const candidates: SalesforceContactRecord[] = []
  const accounts = [...new Set(usable.map((m) => m.account_id))]
  for (const emails of chunks([...new Set(usable.map((m) => normalizeEmail(m.email)))])) {
    candidates.push(
      ...(await client.query<SalesforceContactRecord>(contactLookupQuery(accounts, emails)))
    )
  }

  for (const member of usable) {
    await each(member, async () => {
      const pick = pickContact(candidates, member.account_id, member.email)
      if (pick.kind === 'ambiguous') {
        result.problems.push(
          `${member.email}: ${pick.count} Contacts on account ${member.account_id} have this email; merge them in Salesforce`
        )
        return
      }

      let contactId: string
      if (pick.kind === 'found') {
        contactId = pick.contact.Id
      } else {
        contactId = await client.createRecord(
          'Contact',
          {
            ...contactName(member.full_name, member.email),
            Email: normalizeEmail(member.email),
            AccountId: member.account_id,
            Partner_Portal_Role__c: CONTACT_ROLE[member.role] ?? null,
          },
          // Haven's duplicate rules only alert; let the save through as they do in the app.
          { allowDuplicates: true }
        )
        result.created++
        // Another member on the account with the same email must not get a second one.
        candidates.push({
          Id: contactId,
          AccountId: member.account_id,
          Email: normalizeEmail(member.email),
          Partner_Portal_Role__c: CONTACT_ROLE[member.role] ?? null,
        })
      }

      // The link is saved before the role, so a failed role update is retried
      // next run rather than linking the Contact again.
      await saveContactId(member.user_id, contactId)
      result.contactIds.set(member.user_id, contactId)
      result.linked++
      if (pick.kind === 'found') await setRole(member, pick.contact)
    })
  }

  return result
}

/**
 * Members of active companies linked to a Salesforce account, who have set
 * up their account. Invitations not yet accepted get no Contact: the address
 * may be a typo, and Haven's team only needs people who use the portal.
 * Pass `userId` for one member.
 */
export async function loadMembersForContacts(userId?: string): Promise<MemberContactInput[]> {
  const rows = []
  for (let from = 0; ; from += PAGE) {
    let query = supabaseAdmin
      .from('partner_members')
      .select(
        'user_id, company_id, role, salesforce_contact_id, user_profiles!inner(email, full_name, is_onboarded), partner_companies!inner(salesforce_account_id, is_active)'
      )
      .eq('user_profiles.is_onboarded', true)
      .eq('partner_companies.is_active', true)
      .not('partner_companies.salesforce_account_id', 'is', null)
      .order('user_id')
      .range(from, from + PAGE - 1)
    if (userId) query = query.eq('user_id', userId)

    const { data, error } = await query
    if (error) throw new Error(`Loading members: ${error.message}`)
    rows.push(...(data ?? []))
    if (!data || data.length < PAGE) break
  }

  return rows.map((row) => {
    const profile = row.user_profiles as unknown as { email: string; full_name: string | null }
    const company = row.partner_companies as unknown as { salesforce_account_id: string }
    return {
      user_id: row.user_id,
      company_id: row.company_id,
      role: row.role,
      salesforce_contact_id: row.salesforce_contact_id,
      email: profile.email,
      full_name: profile.full_name,
      account_id: company.salesforce_account_id,
    }
  })
}

/**
 * Runs `run` while holding the Contact lease, so no other run creates
 * Contacts at the same time. Returns null without running when another run
 * holds it. `seconds` should outlast `run`; the lease frees itself after that.
 */
export async function withContactLease<T>(seconds: number, run: () => Promise<T>): Promise<T | null> {
  const holder = randomUUID()
  const { data: claimed, error } = await supabaseAdmin.rpc('claim_partner_contact_lease', {
    holder,
    seconds: Math.ceil(seconds),
  })
  if (error) throw new Error(`Claiming the Contact lease: ${error.message}`)
  if (!claimed) return null
  try {
    return await run()
  } finally {
    await supabaseAdmin.rpc('release_partner_contact_lease', { holder })
  }
}
