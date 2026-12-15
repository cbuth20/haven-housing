# Partner portal: production launch checklist

Things to check or do outside the code before the partner portal goes live.
Tick each one off as it is done.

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
- [ ] Apply `supabase/migrations/20261203_partner_portal.sql` in one
  transaction, only once the branch is ready to deploy (the header and login
  read `partner_members`).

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

- [ ] Merrick's sandbox changes are deployed to production:
  `Rebate__c.Placement_Key__c`, the "Already Received" Referral status,
  `Contact.Partner_Portal_Role__c`, and the `HHS_Partner_Portal_Integration`
  permission set with Contact create and update.
- [ ] Each partner company in the portal is linked to its production Account
  id (sandbox ids differ).
- [ ] After the first sync, check the admin Partners page's "Sync with
  Salesforce" result for problems (for example, two Contacts with one email).
