# Partner portal: production launch checklist

Things to check or do outside the code before the partner portal goes live.
Tick each one off as it is done. Target launch: 2027-01-01.

Last updated 2026-12-22: the portal is built on the `partner-portal` branch
and CI passes. Unticked items are not confirmed yet.

## Supabase (production project)

- [x] **"Confirm email" setting checked (2026-12-15): it is off in production.**
  So anyone can register on the website with an address they don't own.
  The portal no longer trusts existing accounts: when staff invite one, the
  address is emailed a link to join, and following it sets a new password and
  signs the account out everywhere else. Turning "Confirm email" on is still
  worthwhile for the public site, but needs custom SMTP set up first
  (Authentication → Emails → SMTP Settings), or sign-up emails stall.
- [ ] **Authentication → "Secure password change" is on**, so a signed-in
  session alone can't change the password without the current one.
- [ ] Back up the production database right before the migration.
- [ ] Apply `supabase/migrations/20261203_partner_portal.sql` in one
  transaction, only once the branch is ready to deploy. It must be in place
  before the deploy goes live (the header and login read `partner_members`).

## Netlify environment variables (production)

- [ ] `SALESFORCE_PORTAL_LOGIN_URL`, `SALESFORCE_PORTAL_CLIENT_ID`,
  `SALESFORCE_PORTAL_CLIENT_SECRET` point at the **production** Salesforce
  org and its portal integration login (not the sandbox).
- [ ] `POSTMARK_API_KEY` and `POSTMARK_FROM_EMAIL` are set. Without them,
  invitations, join links and password resets are not emailed (the portal
  says so; inviting an existing account fails outright).
- [ ] `TURNSTILE_SECRET_KEY` is set, so the password reset form can't be
  used to send reset emails to arbitrary addresses.
- [ ] The scheduled function `partner-sync-scheduled` (hourly) shows as
  scheduled in the Netlify dashboard after deploy.

## Salesforce (production org)

Merrick's sandbox setup is deployed to production:

- [ ] The `Referral__c`, `Rebate__c` and `Rebate_Payment__c` objects with
  their fields, including `Rebate__c.Placement_Key__c` and the "Already
  Received" Referral status.
- [ ] The flows, including the one that creates rebates when a lease is
  executed ("Case (After Save) - Create Rebates on Lease Executed").
- [ ] The Account fields: Referral Partner, `Rebate_Type__c` and
  `Rebate_Amount__c`; and `Contact.Partner_Portal_Role__c`.
- [ ] The `HHS_Partner_Portal_Integration` permission set, with Contact
  create and update.
- [ ] A production integration login (External Client App with the client
  credentials flow, run as the integration user). Its keys are shared through
  1Password, never by email.

Then:

- [ ] Each launch partner's Account is ticked Referral Partner and has its
  Rebate Type and Rebate Amount filled in. The portal only reads these.
- [ ] Each partner company in the portal is linked to its production Account
  id (sandbox ids differ).
- [ ] After the first sync, check the admin Partners page's "Sync with
  Salesforce" result for problems (for example, two Contacts with one email).

## Launch day, in order

1. Everything above is ticked, apart from the first-sync check.
2. Back up the database and apply the migration.
3. Merge `partner-portal` into `main`. That deploys the site.
4. Test with one company from start to finish: create it, link its Salesforce
   account, invite an admin, submit a referral, sync, and check its status and
   referral fees.
5. Haven staff add the real partner companies on the admin Partners page and
   invite each one's first admin.

## Not needed for launch

- An optional reason on voided fees. It waits on a Void Reason field on
  `Rebate__c` that the integration login can read (not there in the sandbox
  as of 2026-12-22), then needs adding to the sync and the fees page.
- Invitations for non-partner accounts, sent from the admin Users page, still
  use a sign-in link that expires after 1 hour. Partner invitations last
  7 days.
