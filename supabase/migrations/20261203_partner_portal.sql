-- Partner referral portal: companies, memberships and referrals.
--
-- Access model
--   * A partner company has members. Each member is a 'member' or an 'admin'
--     of exactly one company.
--   * Members see only the referrals they submitted. Company admins see every
--     referral for their company. Haven admins (user_profiles.role = 'admin')
--     see everything.
--   * Salesforce is the system of record. A referral is saved here first and
--     then pushed to Salesforce as a Referral record; Salesforce creates the
--     Placement Request itself. The website never reads or writes Cases.
--     Referrals Haven's team enters in Salesforce (phoned in) are copied
--     here by the partner sync, and each member is linked to a Contact on
--     the company's Salesforce Account.
--   * Browser clients are read-only on these tables. Every write goes through
--     a Netlify function using the service role, so company and role are
--     always decided server-side.
--
-- Membership lives in its own table rather than on user_profiles because the
-- "Users can update own profile" policy lets a user edit their own profile
-- row; a company_id column there could be changed by the user.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

CREATE TABLE partner_companies (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name TEXT NOT NULL,
  -- Salesforce Account this company maps to. Filled in once the Salesforce
  -- side exists. Unique by its first 15 characters (index below).
  salesforce_account_id TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX partner_companies_name_key ON partner_companies (lower(name));
-- The 15 and 18 character forms of one Salesforce id share their first 15
-- characters (case matters in those 15), so one account can't be linked to
-- two companies by pasting it in each form.
CREATE UNIQUE INDEX partner_companies_salesforce_account_key
  ON partner_companies (left(salesforce_account_id, 15));

CREATE TABLE partner_members (
  -- One company per user: the user id is the primary key.
  user_id UUID PRIMARY KEY REFERENCES user_profiles(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES partner_companies(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'admin')),
  -- The member's Contact on the company's Salesforce Account, found by email
  -- or created by the partner sync. Haven's team picks this Contact as
  -- Submitted By when the member phones a referral in.
  -- The sync keeps the Contact's Partner_Portal_Role__c equal to `role`, and
  -- relinks by email if the Contact is deleted, merged or moved.
  salesforce_contact_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX partner_members_company_id_idx ON partner_members (company_id);

CREATE TABLE referrals (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  company_id UUID NOT NULL REFERENCES partner_companies(id) ON DELETE RESTRICT,
  -- 'portal' when submitted here. 'phone' when Haven's team entered it in
  -- Salesforce (a Referral with no Portal_Referral_Id__c): the partner sync
  -- copies those in and never pushes them back.
  source TEXT NOT NULL DEFAULT 'portal' CHECK (source IN ('portal', 'phone')),
  -- Kept when the submitter's account is removed, so the company's history
  -- and referral fee totals stay intact. For a phoned-in referral, the member
  -- whose Contact (or email) Haven's team chose as Submitted By, if any.
  submitted_by UUID REFERENCES user_profiles(id) ON DELETE SET NULL,
  -- The submitter's name when they sent it, so the company admin still sees
  -- who it was after that person leaves the team or their account is removed.
  submitted_by_name TEXT,
  -- Form fields. Each maps to a field on the Salesforce Referral object.
  -- All optional: partners won't always have every detail. Salesforce
  -- creates the insured Contact only when a last name is given.
  claim_number TEXT,
  insured_first_name TEXT,
  insured_last_name TEXT,
  insured_phone TEXT,
  insured_email TEXT,
  loss_address TEXT,
  notes TEXT,
  -- Mirrors Referral__c.Status__c (Received, In Progress, Placed, Not Placed,
  -- Already Received).
  -- Not constrained here so Salesforce can add a value without a migration.
  status TEXT NOT NULL DEFAULT 'Received',
  -- Id of the Salesforce Referral record. This row's id is its
  -- Portal_Referral_Id__c, so a repeated push updates rather than duplicates.
  salesforce_referral_id TEXT UNIQUE,
  -- NULL until the first successful push to Salesforce.
  salesforce_synced_at TIMESTAMPTZ,
  salesforce_sync_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX referrals_company_id_idx ON referrals (company_id, created_at DESC);
CREATE INDEX referrals_submitted_by_idx ON referrals (submitted_by, created_at DESC);

CREATE TRIGGER update_partner_companies_updated_at BEFORE UPDATE ON partner_companies
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_referrals_updated_at BEFORE UPDATE ON referrals
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ---------------------------------------------------------------------------
-- Helper functions
-- SECURITY DEFINER so policies can read partner_members without recursing
-- into that table's own policies.
-- ---------------------------------------------------------------------------

-- True when the caller's session still exists. Signing someone out everywhere
-- deletes their sessions, but an access token already handed out stays valid
-- until it expires (an hour). The partner checks below also require a live
-- session, so accepting an invitation (which signs the account out
-- everywhere else) cuts off any other holder of the account at once.
CREATE OR REPLACE FUNCTION current_session_is_live()
RETURNS BOOLEAN AS $$
  SELECT EXISTS (
    SELECT 1 FROM auth.sessions s
    WHERE s.id = nullif(auth.jwt() ->> 'session_id', '')::uuid
  )
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '';

-- The caller's company, or NULL when they have none or it is deactivated.
CREATE OR REPLACE FUNCTION current_partner_company_id()
RETURNS UUID AS $$
  SELECT m.company_id
  FROM partner_members m
  JOIN partner_companies c ON c.id = m.company_id
  WHERE m.user_id = auth.uid() AND c.is_active AND current_session_is_live()
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

-- True when the caller is an admin of an active partner company.
CREATE OR REPLACE FUNCTION is_partner_admin()
RETURNS BOOLEAN AS $$
  SELECT EXISTS (
    SELECT 1
    FROM partner_members m
    JOIN partner_companies c ON c.id = m.company_id
    WHERE m.user_id = auth.uid() AND m.role = 'admin' AND c.is_active
      AND current_session_is_live()
  )
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

-- True when the caller is a partner admin and `profile_id` is on their team.
-- A function rather than an inline subquery because the policy that uses it
-- sits on user_profiles, which anonymous visitors can query: an inline
-- reference to partner_members would fail their permission check.
CREATE OR REPLACE FUNCTION is_partner_admin_of(profile_id UUID)
RETURNS BOOLEAN AS $$
  SELECT EXISTS (
    SELECT 1
    FROM partner_members me
    JOIN partner_companies c ON c.id = me.company_id
    JOIN partner_members them ON them.company_id = me.company_id
    WHERE me.user_id = auth.uid()
      AND me.role = 'admin'
      AND c.is_active
      AND them.user_id = profile_id
      AND current_session_is_live()
  )
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

-- The account id for a sign-in email, read from auth.users. Server code uses
-- this instead of user_profiles.email to decide whether someone already has
-- an account. Only the service role may call it.
CREATE OR REPLACE FUNCTION auth_user_id_by_email(lookup_email TEXT)
RETURNS UUID AS $$
  SELECT id FROM auth.users WHERE lower(email) = lower(lookup_email) LIMIT 1
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '';

REVOKE EXECUTE ON FUNCTION auth_user_id_by_email(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION auth_user_id_by_email(TEXT) TO service_role;

-- Profiles are changed only by server code (account setup, the admin Users
-- page). Before this, any signed-in user could rewrite their own email and
-- name through the browser key: changing the email let someone claim a
-- partner invitation meant for that address.
REVOKE UPDATE ON user_profiles FROM anon, authenticated;

-- Nor are profiles created or deleted from the browser: the signup trigger
-- (SECURITY DEFINER) creates them. The old insert policy let a signed-in user
-- whose profile row was missing create one with any role, including admin.
DROP POLICY IF EXISTS "Allow user creation on signup" ON user_profiles;
REVOKE INSERT, DELETE, TRUNCATE ON user_profiles FROM anon, authenticated;

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------

ALTER TABLE partner_companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE referrals ENABLE ROW LEVEL SECURITY;

-- The Netlify functions write through the service role. Granted explicitly
-- rather than relying on Supabase's default privileges, which newer projects
-- no longer apply to new tables.
GRANT SELECT, INSERT, UPDATE, DELETE ON partner_companies, partner_members, referrals TO service_role;

-- Read-only for browser clients; nothing at all for anonymous visitors.
-- REVOKE ALL first: older projects' default privileges give these roles every
-- privilege on new tables, and column grants below cannot take any away.
REVOKE ALL ON partner_companies, partner_members, referrals FROM anon, authenticated;
GRANT SELECT ON partner_companies, partner_members TO authenticated;

-- Referrals: every column except salesforce_sync_error, which can hold raw
-- Salesforce error text and is for server-side use only. Queries from the
-- browser must name their columns; SELECT * is refused.
GRANT SELECT (
  id, company_id, source, submitted_by, submitted_by_name, claim_number, insured_first_name, insured_last_name,
  insured_phone, insured_email, loss_address, notes, status, salesforce_referral_id,
  salesforce_synced_at, created_at, updated_at
) ON referrals TO authenticated;

-- Companies
CREATE POLICY "Haven admins can view all partner companies"
  ON partner_companies FOR SELECT
  USING (is_admin());

CREATE POLICY "Members can view own partner company"
  ON partner_companies FOR SELECT
  USING (id = current_partner_company_id());

-- Memberships
CREATE POLICY "Haven admins can view all partner members"
  ON partner_members FOR SELECT
  USING (is_admin());

CREATE POLICY "Users can view own partner membership"
  ON partner_members FOR SELECT
  USING (user_id = auth.uid());

CREATE POLICY "Partner admins can view own company members"
  ON partner_members FOR SELECT
  USING (is_partner_admin() AND company_id = current_partner_company_id());

-- Referrals
CREATE POLICY "Haven admins can view all referrals"
  ON referrals FOR SELECT
  USING (is_admin());

CREATE POLICY "Members can view own referrals"
  ON referrals FOR SELECT
  USING (submitted_by = auth.uid() AND company_id = current_partner_company_id());

CREATE POLICY "Partner admins can view own company referrals"
  ON referrals FOR SELECT
  USING (is_partner_admin() AND company_id = current_partner_company_id());

-- Company admins need their team's names and emails for the Team page.
CREATE POLICY "Partner admins can view own company profiles"
  ON user_profiles FOR SELECT
  USING (is_partner_admin_of(id));

-- ---------------------------------------------------------------------------
-- Referral fees
--
-- Copies of the Salesforce Rebate (Rebate__c) and Rebate Payment
-- (Rebate_Payment__c) records, refreshed by the partner sync. Salesforce
-- calculates every figure; nothing here is edited by hand. Partners see the
-- word "referral fee", never "rebate".
--
-- Only company admins and Haven admins can read these. Members never see
-- money.
-- ---------------------------------------------------------------------------

CREATE TABLE referral_fee_payments (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  company_id UUID NOT NULL REFERENCES partner_companies(id) ON DELETE RESTRICT,
  -- Id of the Salesforce Rebate Payment record.
  salesforce_id TEXT NOT NULL UNIQUE,
  payment_date DATE,
  -- First day of the month the payment covers.
  month_covered DATE,
  amount NUMERIC(12, 2),
  reference TEXT,
  -- Total and count of the lines Salesforce marked Paid with this payment.
  lines_total NUMERIC(12, 2),
  lines_paid INTEGER,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX referral_fee_payments_company_idx
  ON referral_fee_payments (company_id, payment_date DESC);

CREATE TABLE referral_fee_lines (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  company_id UUID NOT NULL REFERENCES partner_companies(id) ON DELETE RESTRICT,
  -- Id of the Salesforce Rebate record.
  salesforce_id TEXT NOT NULL UNIQUE,
  -- The portal referral this fee came from. NULL for a referral that was
  -- phoned in rather than submitted here.
  referral_id UUID REFERENCES referrals(id) ON DELETE SET NULL,
  -- Salesforce Placement Request id. Used only to group a placement's lines.
  salesforce_placement_id TEXT,
  insured_name TEXT,
  claim_number TEXT,
  -- One-Time or Recurring.
  fee_type TEXT,
  -- Open, Paid or Void. Not constrained so Salesforce can add a value; the
  -- partner policy below shows only the three known ones.
  status TEXT NOT NULL,
  -- Why Haven voided the fee, shown to the partner. Set only on Void lines.
  void_reason TEXT,
  -- First day of the month the fee is earned in.
  earned_month DATE,
  period_start DATE,
  period_end DATE,
  days INTEGER,
  rate NUMERIC(12, 2),
  amount NUMERIC(12, 2),
  paid_date DATE,
  payment_id UUID REFERENCES referral_fee_payments(id) ON DELETE SET NULL,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX referral_fee_lines_company_idx
  ON referral_fee_lines (company_id, earned_month DESC);
-- Lines are looked up by payment and by referral, and both foreign keys need
-- an index so deleting a payment or referral doesn't scan the table.
CREATE INDEX referral_fee_lines_payment_id_idx ON referral_fee_lines (payment_id);
CREATE INDEX referral_fee_lines_referral_id_idx ON referral_fee_lines (referral_id);

ALTER TABLE referral_fee_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE referral_fee_lines ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON referral_fee_payments, referral_fee_lines TO service_role;
REVOKE ALL ON referral_fee_payments, referral_fee_lines FROM anon, authenticated;
GRANT SELECT ON referral_fee_payments, referral_fee_lines TO authenticated;

CREATE POLICY "Haven admins can view all referral fee payments"
  ON referral_fee_payments FOR SELECT
  USING (is_admin());

CREATE POLICY "Partner admins can view own company referral fee payments"
  ON referral_fee_payments FOR SELECT
  USING (is_partner_admin() AND company_id = current_partner_company_id());

CREATE POLICY "Haven admins can view all referral fee lines"
  ON referral_fee_lines FOR SELECT
  USING (is_admin());

-- A status Salesforce adds later stays hidden from partners until the portal
-- is taught how to show it.
CREATE POLICY "Partner admins can view own company referral fee lines"
  ON referral_fee_lines FOR SELECT
  USING (
    is_partner_admin()
    AND company_id = current_partner_company_id()
    AND status IN ('Open', 'Paid', 'Void')
  );

-- ---------------------------------------------------------------------------
-- Salesforce Contact lock
--
-- Linking a member to a Contact may create one. Two runs at once (the hourly
-- sync, "Sync now", a referral push) could both find none and both create
-- one, so creating is done only while holding this lease. A lease that
-- outlives a crashed run simply expires.
-- ---------------------------------------------------------------------------

CREATE TABLE partner_contact_lease (
  -- One row at most.
  id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
  holder UUID NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);

ALTER TABLE partner_contact_lease ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON partner_contact_lease FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON partner_contact_lease TO service_role;

-- True when `holder` now holds the lease for `seconds`: it was free, expired,
-- or already theirs.
CREATE OR REPLACE FUNCTION claim_partner_contact_lease(holder UUID, seconds INTEGER)
RETURNS BOOLEAN AS $$
  WITH claimed AS (
    INSERT INTO partner_contact_lease AS l (id, holder, expires_at)
    VALUES (true, claim_partner_contact_lease.holder, NOW() + make_interval(secs => seconds))
    ON CONFLICT (id) DO UPDATE
      SET holder = EXCLUDED.holder, expires_at = EXCLUDED.expires_at
      WHERE l.expires_at < NOW() OR l.holder = EXCLUDED.holder
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM claimed)
$$ LANGUAGE sql VOLATILE SET search_path = public;

CREATE OR REPLACE FUNCTION release_partner_contact_lease(holder UUID)
RETURNS VOID AS $$
  DELETE FROM partner_contact_lease l WHERE l.holder = release_partner_contact_lease.holder
$$ LANGUAGE sql VOLATILE SET search_path = public;

REVOKE EXECUTE ON FUNCTION claim_partner_contact_lease(UUID, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION release_partner_contact_lease(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION claim_partner_contact_lease(UUID, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION release_partner_contact_lease(UUID) TO service_role;

-- ---------------------------------------------------------------------------
-- Invitations to existing accounts
--
-- Anyone can register on the website with an address they don't own, so an
-- existing account is not trusted to belong to the address's owner. When Haven
-- staff invite one, the owner gets an emailed link instead, and joins only by
-- following it and choosing a password; that signs the account out
-- everywhere else, so someone who registered the address loses it.
-- ---------------------------------------------------------------------------

CREATE TABLE partner_invites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- One waiting invitation per person; inviting again replaces it.
  user_id UUID NOT NULL UNIQUE REFERENCES user_profiles(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES partner_companies(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('member', 'admin')),
  -- SHA-256 of the secret in the emailed link; the secret itself is not kept.
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX partner_invites_company_id_idx ON partner_invites (company_id);

ALTER TABLE partner_invites ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON partner_invites FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON partner_invites TO service_role;
-- Haven staff see who is waiting to accept; never the token hash.
GRANT SELECT (id, user_id, company_id, role, expires_at, created_at) ON partner_invites TO authenticated;

CREATE POLICY "Haven admins can view partner invites"
  ON partner_invites FOR SELECT
  USING (is_admin());

-- ---------------------------------------------------------------------------
-- Account setup links for new people
--
-- A new person's invitation email links to /setup?token=…, which lasts
-- INVITE_LINK_DAYS. Following it asks for a fresh one-time sign-in link at
-- that moment, so Supabase's short sign-in link lifetime doesn't cut the
-- invitation short. The row is removed once the account is set up or the
-- person leaves the team; resending replaces it.
-- ---------------------------------------------------------------------------

CREATE TABLE partner_setup_links (
  user_id UUID PRIMARY KEY REFERENCES user_profiles(id) ON DELETE CASCADE,
  -- SHA-256 of the secret in the emailed link; the secret itself is not kept.
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE partner_setup_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON partner_setup_links FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON partner_setup_links TO service_role;

-- ---------------------------------------------------------------------------
-- Referral fee program
--
-- Each linked company's program, copied from its Salesforce Account
-- (Rebate_Type__c, Rebate_Amount__c) by the partner sync. Salesforce is where
-- it is changed. Kept apart from partner_companies because every member can
-- read their own company row, and members never see money.
-- ---------------------------------------------------------------------------

CREATE TABLE partner_fee_programs (
  company_id UUID PRIMARY KEY REFERENCES partner_companies(id) ON DELETE CASCADE,
  -- One-Time or Recurring. Not constrained so Salesforce can add a value.
  fee_type TEXT,
  amount NUMERIC(12, 2),
  synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE partner_fee_programs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON partner_fee_programs FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON partner_fee_programs TO service_role;
GRANT SELECT ON partner_fee_programs TO authenticated;

CREATE POLICY "Haven admins can view all fee programs"
  ON partner_fee_programs FOR SELECT
  USING (is_admin());

CREATE POLICY "Partner admins can view own company fee program"
  ON partner_fee_programs FOR SELECT
  USING (is_partner_admin() AND company_id = current_partner_company_id());

-- Signs an account out on every device. Server code calls it when someone
-- accepts an invitation.
CREATE OR REPLACE FUNCTION revoke_user_sessions(target UUID)
RETURNS VOID AS $$
  DELETE FROM auth.sessions WHERE user_id = target
$$ LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = '';

REVOKE EXECUTE ON FUNCTION revoke_user_sessions(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION revoke_user_sessions(UUID) TO service_role;
