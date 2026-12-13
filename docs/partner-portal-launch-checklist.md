# Partner portal: production launch checklist

Things to check or do outside the code before the partner portal goes live.
Tick each one off as it is done.

## Supabase (production project)

- [ ] **Authentication → Sign In / Providers → Email → "Confirm email" is on.**
  With it off, anyone can register on the website with someone else's
  address and the account counts as confirmed. If Haven staff later invite
  that address to a partner company, the impostor's account is added to the
  company and can sign in to it. If it has to stay off, build an
  accept-by-emailed-link step for existing accounts before launch.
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
  invitations and password resets are not emailed (the portal says so).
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
