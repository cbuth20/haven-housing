-- Sample data for LOCAL development only (`supabase start` / `supabase db reset`).
-- Never run against the hosted project.
--
-- Sign-ins (password for all three: portal-preview-1):
--   admin@acme.test    company admin at Acme Restoration
--   member@acme.test   member at Acme Restoration
--   staff@haven.test   Haven admin

-- The hosted project grants the API roles full access to tables by default;
-- newer local stacks do not. Grant it here for the tables created before the
-- partner portal so the local site behaves like the hosted one. The partner
-- tables set their own grants in their migration and are left alone.
GRANT SELECT, INSERT, UPDATE, DELETE ON
  properties, form_submissions, property_submissions, points_of_contact, property_pocs
TO anon, authenticated, service_role;

INSERT INTO auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change, email_change_token_new
)
SELECT
  '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated', u.email,
  crypt('portal-preview-1', gen_salt('bf')), now(),
  '{"provider":"email","providers":["email"]}', jsonb_build_object('full_name', u.full_name),
  now(), now(), '', '', '', ''
FROM (VALUES
  ('a0000000-0000-4000-8000-000000000001'::uuid, 'admin@acme.test', 'Avery Admin'),
  ('a0000000-0000-4000-8000-000000000002'::uuid, 'member@acme.test', 'Morgan Member'),
  ('a0000000-0000-4000-8000-000000000003'::uuid, 'staff@haven.test', 'Haven Staff'),
  ('a0000000-0000-4000-8000-000000000004'::uuid, 'admin@other.test', 'Other Admin')
) AS u(id, email, full_name);

INSERT INTO auth.identities (id, user_id, provider_id, identity_data, provider, created_at, updated_at, last_sign_in_at)
SELECT gen_random_uuid(), id, id::text, jsonb_build_object('sub', id::text, 'email', email), 'email', now(), now(), now()
FROM auth.users WHERE email LIKE '%.test';

-- Profiles are created by the handle_new_user trigger.
UPDATE user_profiles SET is_onboarded = true, full_name = COALESCE(full_name, split_part(email, '@', 1))
WHERE email LIKE '%.test';
UPDATE user_profiles SET full_name = 'Avery Admin' WHERE email = 'admin@acme.test';
UPDATE user_profiles SET full_name = 'Morgan Member' WHERE email = 'member@acme.test';
UPDATE user_profiles SET full_name = 'Haven Staff', role = 'admin' WHERE email = 'staff@haven.test';
UPDATE user_profiles SET full_name = 'Other Admin' WHERE email = 'admin@other.test';

INSERT INTO partner_companies (id, name, salesforce_account_id) VALUES
  ('c0000000-0000-4000-8000-000000000001', 'Acme Restoration', '001000000000001AAA'),
  ('c0000000-0000-4000-8000-000000000002', 'Other Adjusters', NULL);

INSERT INTO partner_members (user_id, company_id, role) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001', 'admin'),
  ('a0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000001', 'member'),
  ('a0000000-0000-4000-8000-000000000004', 'c0000000-0000-4000-8000-000000000002', 'admin');

INSERT INTO referrals (id, company_id, submitted_by, claim_number, insured_first_name, insured_last_name,
  insured_phone, insured_email, loss_address, status, salesforce_synced_at, created_at) VALUES
  ('b0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000002',
   'CLM-20418', 'Jane', 'Doe', '302-555-0100', 'jane@example.com', '1 Main St, Wilmington, DE 19801', 'Placed', now(), '2026-10-20 15:00+00'),
  ('b0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001',
   'CLM-20455', 'Robert', 'Nguyen', '302-555-0111', NULL, '88 Harbor Rd, Dover, DE 19901', 'Placed', now(), '2026-11-02 18:30+00'),
  ('b0000000-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000002',
   NULL, 'Maria', 'Alvarez-Whitfield', NULL, 'maria@example.com', NULL, 'In Progress', now(), '2026-11-28 14:10+00'),
  ('b0000000-0000-4000-8000-000000000004', 'c0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001',
   'CLM-20502', 'Tom', 'Becker', '302-555-0144', NULL, NULL, 'Not Placed', now(), '2026-11-30 20:45+00'),
  ('b0000000-0000-4000-8000-000000000005', 'c0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000002',
   'CLM-20533', 'Priya', 'Shah', '302-555-0177', 'priya@example.com', '402 Elm Ct, Newark, DE 19711', 'Received', NULL, '2026-12-07 16:20+00'),
  ('b0000000-0000-4000-8000-000000000006', 'c0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000004',
   'OTH-1', 'Someone', 'Else', '302-555-0199', NULL, NULL, 'Received', now(), '2026-12-01 12:00+00');

INSERT INTO referral_fee_payments (id, company_id, salesforce_id, payment_date, month_covered, amount, reference, lines_total, lines_paid) VALUES
  ('d0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001', 'a03000000000001AAA',
   '2026-12-04', '2026-11-01', 510.00, 'ACH 1182', 510.00, 2),
  -- A partial payment: less was paid than the fees marked paid with it.
  ('d0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000001', 'a03000000000002AAA',
   '2026-11-06', '2026-10-01', 250.00, 'ACH 1120', 300.00, 1);

-- Jane Doe: recurring $300 a month, lease Nov 20 2026 to Apr 10 2027.
-- Robert Nguyen: one-time $400.
-- Phoned-in placement: recurring, ended early (two voided months).
INSERT INTO referral_fee_lines (company_id, salesforce_id, referral_id, salesforce_placement_id, insured_name, claim_number,
  fee_type, status, earned_month, period_start, period_end, days, rate, amount, paid_date, payment_id) VALUES
  ('c0000000-0000-4000-8000-000000000001', 'a01000000000001AAA', 'b0000000-0000-4000-8000-000000000001', '500000000000001AAA', 'Jane Doe', 'CLM-20418',
   'Recurring', 'Paid', '2026-11-01', '2026-11-20', '2026-11-30', 11, 300, 110.00, '2026-12-04', 'd0000000-0000-4000-8000-000000000001'),
  ('c0000000-0000-4000-8000-000000000001', 'a01000000000002AAA', 'b0000000-0000-4000-8000-000000000001', '500000000000001AAA', 'Jane Doe', 'CLM-20418',
   'Recurring', 'Open', '2026-12-01', '2026-12-01', '2026-12-31', 31, 300, 300.00, NULL, NULL),
  ('c0000000-0000-4000-8000-000000000001', 'a01000000000003AAA', 'b0000000-0000-4000-8000-000000000001', '500000000000001AAA', 'Jane Doe', 'CLM-20418',
   'Recurring', 'Open', '2027-01-01', '2027-01-01', '2027-01-31', 31, 300, 300.00, NULL, NULL),
  ('c0000000-0000-4000-8000-000000000001', 'a01000000000004AAA', 'b0000000-0000-4000-8000-000000000001', '500000000000001AAA', 'Jane Doe', 'CLM-20418',
   'Recurring', 'Open', '2027-02-01', '2027-02-01', '2027-02-28', 28, 300, 300.00, NULL, NULL),
  ('c0000000-0000-4000-8000-000000000001', 'a01000000000005AAA', 'b0000000-0000-4000-8000-000000000001', '500000000000001AAA', 'Jane Doe', 'CLM-20418',
   'Recurring', 'Open', '2027-03-01', '2027-03-01', '2027-03-31', 31, 300, 300.00, NULL, NULL),
  ('c0000000-0000-4000-8000-000000000001', 'a01000000000006AAA', 'b0000000-0000-4000-8000-000000000001', '500000000000001AAA', 'Jane Doe', 'CLM-20418',
   'Recurring', 'Open', '2027-04-01', '2027-04-01', '2027-04-10', 10, 300, 100.00, NULL, NULL),
  ('c0000000-0000-4000-8000-000000000001', 'a01000000000007AAA', 'b0000000-0000-4000-8000-000000000002', '500000000000002AAA', 'Robert Nguyen', 'CLM-20455',
   'One-Time', 'Paid', '2026-11-01', NULL, NULL, NULL, 400, 400.00, '2026-12-04', 'd0000000-0000-4000-8000-000000000001'),
  ('c0000000-0000-4000-8000-000000000001', 'a01000000000008AAA', NULL, '500000000000003AAA', NULL, NULL,
   'Recurring', 'Open', '2026-12-01', '2026-12-05', '2026-12-31', 27, 200, 180.00, NULL, NULL),
  ('c0000000-0000-4000-8000-000000000001', 'a01000000000009AAA', NULL, '500000000000003AAA', NULL, NULL,
   'Recurring', 'Void', '2027-01-01', '2027-01-01', '2027-01-31', 31, 200, 200.00, NULL, NULL),
  ('c0000000-0000-4000-8000-000000000001', 'a01000000000010AAA', NULL, '500000000000003AAA', NULL, NULL,
   'Recurring', 'Void', '2027-02-01', '2027-02-01', '2027-02-14', 14, 200, 93.33, NULL, NULL),
  -- A status the portal does not know: must stay hidden from partners.
  ('c0000000-0000-4000-8000-000000000001', 'a01000000000011AAA', NULL, '500000000000004AAA', 'Hidden Person', 'CLM-HOLD',
   'One-Time', 'On Hold', '2026-12-01', NULL, NULL, NULL, 400, 400.00, NULL, NULL),
  -- Another company's line: must never show for Acme.
  ('c0000000-0000-4000-8000-000000000002', 'a01000000000012AAA', NULL, '500000000000005AAA', 'Other Company Insured', 'OTH-1',
   'One-Time', 'Open', '2026-12-01', NULL, NULL, NULL, 400, 400.00, NULL, NULL);

UPDATE referral_fee_lines SET void_reason = 'Lease ended early' WHERE status = 'Void';
