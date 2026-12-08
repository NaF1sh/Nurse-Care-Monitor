-- Synthetic multi-hospital security fixtures. Applied after 0001 in an isolated database.
-- NEVER apply to production. All identities, emails and values are fictional.
-- Users 00..NN:  01 A admin | 02 A ICU sup | 03 A ER sup | 04 A nurse (consent) | 05 A nurse (consent revoked)
--   06 A ER nurse | 07 B admin | 08 B ICU sup | 09 B nurse N-001 | 10 multi-hospital | 11 revoked member
--   12 expired assignment | 13 approved handover | 14 unverified | 15 platform admin | 16 outsider (legacy admin role)
--   17 B General sup | 18 self-claimed (unapproved) handover
INSERT INTO auth.users (id, email, email_confirmed_at) VALUES
  ('00000000-0000-4000-8000-000000000001', 'a.admin@example.test', now()),
  ('00000000-0000-4000-8000-000000000002', 'a.icu.sup@example.test', now()),
  ('00000000-0000-4000-8000-000000000003', 'a.er.sup@example.test', now()),
  ('00000000-0000-4000-8000-000000000004', 'a.nurse1@example.test', now()),
  ('00000000-0000-4000-8000-000000000005', 'a.nurse2@example.test', now()),
  ('00000000-0000-4000-8000-000000000006', 'a.nurse3@example.test', now()),
  ('00000000-0000-4000-8000-000000000007', 'b.admin@example.test', now()),
  ('00000000-0000-4000-8000-000000000008', 'b.icu.sup@example.test', now()),
  ('00000000-0000-4000-8000-000000000009', 'b.nurse1@example.test', now()),
  ('00000000-0000-4000-8000-000000000010', 'multi@example.test', now()),
  ('00000000-0000-4000-8000-000000000011', 'revoked@example.test', now()),
  ('00000000-0000-4000-8000-000000000012', 'expired@example.test', now()),
  ('00000000-0000-4000-8000-000000000013', 'handover@example.test', now()),
  ('00000000-0000-4000-8000-000000000014', 'unverified@example.test', NULL),
  ('00000000-0000-4000-8000-000000000015', 'platform@example.test', now()),
  ('00000000-0000-4000-8000-000000000016', 'outsider@example.test', now()),
  ('00000000-0000-4000-8000-000000000017', 'b.gen.sup@example.test', now()),
  ('00000000-0000-4000-8000-000000000018', 'selfhandover@example.test', now());

INSERT INTO public.user_roles (user_id, role) VALUES ('00000000-0000-4000-8000-000000000016', 'admin');
INSERT INTO public.platform_admins (user_id) VALUES ('00000000-0000-4000-8000-000000000015');

INSERT INTO public.hospitals (id, slug, name, code, timezone, status) VALUES
  ('10000000-0000-4000-8000-00000000000a', 'hospital-a', 'Synthetic Hospital A', 'HOSP-A', 'Asia/Dhaka', 'active'),
  ('10000000-0000-4000-8000-00000000000b', 'hospital-b', 'Synthetic Hospital B', 'HOSP-B', 'UTC', 'active');

INSERT INTO public.departments (id, hospital_id, code, name, department_type) VALUES
  ('20000000-0000-4000-8000-0000000000a1', '10000000-0000-4000-8000-00000000000a', 'ICU', 'Intensive Care', 'icu'),
  ('20000000-0000-4000-8000-0000000000a2', '10000000-0000-4000-8000-00000000000a', 'ER', 'Emergency', 'emergency'),
  ('20000000-0000-4000-8000-0000000000b1', '10000000-0000-4000-8000-00000000000b', 'ICU', 'Intensive Care', 'icu'),
  ('20000000-0000-4000-8000-0000000000b2', '10000000-0000-4000-8000-00000000000b', 'GEN', 'General Ward', 'general');

INSERT INTO public.hospital_memberships (id, hospital_id, user_id, role, status, revoked_at) VALUES
  ('30000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-000000000001', 'hospital_admin', 'active', NULL),
  ('30000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-000000000002', 'supervisor', 'active', NULL),
  ('30000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-000000000003', 'supervisor', 'active', NULL),
  ('30000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-000000000004', 'nurse', 'active', NULL),
  ('30000000-0000-4000-8000-000000000005', '10000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-000000000005', 'nurse', 'active', NULL),
  ('30000000-0000-4000-8000-000000000006', '10000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-000000000006', 'nurse', 'active', NULL),
  ('30000000-0000-4000-8000-000000000007', '10000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-000000000007', 'hospital_admin', 'active', NULL),
  ('30000000-0000-4000-8000-000000000008', '10000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-000000000008', 'supervisor', 'active', NULL),
  ('30000000-0000-4000-8000-000000000009', '10000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-000000000009', 'nurse', 'active', NULL),
  ('30000000-0000-4000-8000-000000000010', '10000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-000000000010', 'supervisor', 'active', NULL),
  ('30000000-0000-4000-8000-000000000020', '10000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-000000000010', 'supervisor', 'active', NULL),
  ('30000000-0000-4000-8000-000000000011', '10000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-000000000011', 'supervisor', 'revoked', now() - interval '1 day'),
  ('30000000-0000-4000-8000-000000000012', '10000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-000000000012', 'supervisor', 'active', NULL),
  ('30000000-0000-4000-8000-000000000013', '10000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-000000000013', 'supervisor', 'active', NULL),
  ('30000000-0000-4000-8000-000000000017', '10000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-000000000017', 'supervisor', 'active', NULL),
  ('30000000-0000-4000-8000-000000000018', '10000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-000000000018', 'supervisor', 'active', NULL);

INSERT INTO public.staff_assignments (hospital_id, membership_id, department_id, valid_from, valid_until, status, revoked_at) VALUES
  ('10000000-0000-4000-8000-00000000000a', '30000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-0000000000a1', now() - interval '30 days', NULL, 'active', NULL),
  ('10000000-0000-4000-8000-00000000000a', '30000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-0000000000a2', now() - interval '30 days', NULL, 'active', NULL),
  ('10000000-0000-4000-8000-00000000000a', '30000000-0000-4000-8000-000000000010', '20000000-0000-4000-8000-0000000000a2', now() - interval '30 days', NULL, 'active', NULL),
  ('10000000-0000-4000-8000-00000000000b', '30000000-0000-4000-8000-000000000020', '20000000-0000-4000-8000-0000000000b2', now() - interval '30 days', NULL, 'active', NULL),
  ('10000000-0000-4000-8000-00000000000b', '30000000-0000-4000-8000-000000000008', '20000000-0000-4000-8000-0000000000b1', now() - interval '30 days', NULL, 'active', NULL),
  ('10000000-0000-4000-8000-00000000000b', '30000000-0000-4000-8000-000000000017', '20000000-0000-4000-8000-0000000000b2', now() - interval '30 days', NULL, 'active', NULL),
  ('10000000-0000-4000-8000-00000000000a', '30000000-0000-4000-8000-000000000012', '20000000-0000-4000-8000-0000000000a1', now() - interval '30 days', now() - interval '1 day', 'active', NULL);
-- The revoked member's former assignment (inserted while active, then revoked).
UPDATE public.hospital_memberships SET status = 'active', revoked_at = NULL WHERE id = '30000000-0000-4000-8000-000000000011';
INSERT INTO public.staff_assignments (hospital_id, membership_id, department_id, valid_from)
VALUES ('10000000-0000-4000-8000-00000000000a', '30000000-0000-4000-8000-000000000011', '20000000-0000-4000-8000-0000000000a1', now() - interval '30 days');
UPDATE public.hospital_memberships SET status = 'revoked', revoked_at = now() - interval '1 day' WHERE id = '30000000-0000-4000-8000-000000000011';

INSERT INTO public.nurses (id, hospital_id, department_id, membership_id, nurse_code, full_name, ward) VALUES
  ('40000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-00000000000a', '20000000-0000-4000-8000-0000000000a1', '30000000-0000-4000-8000-000000000004', 'N-001', 'Synthetic Nurse A1', 'ICU'),
  ('40000000-0000-4000-8000-000000000005', '10000000-0000-4000-8000-00000000000a', '20000000-0000-4000-8000-0000000000a1', '30000000-0000-4000-8000-000000000005', 'N-002', 'Synthetic Nurse A2', 'ICU'),
  ('40000000-0000-4000-8000-000000000006', '10000000-0000-4000-8000-00000000000a', '20000000-0000-4000-8000-0000000000a2', '30000000-0000-4000-8000-000000000006', 'N-003', 'Synthetic Nurse A3', 'Emergency'),
  ('40000000-0000-4000-8000-000000000009', '10000000-0000-4000-8000-00000000000b', '20000000-0000-4000-8000-0000000000b1', '30000000-0000-4000-8000-000000000009', 'N-001', 'Synthetic Nurse B1', 'ICU'),
  ('40000000-0000-4000-8000-000000000019', '10000000-0000-4000-8000-00000000000b', '20000000-0000-4000-8000-0000000000b2', NULL, 'N-002', 'Synthetic Nurse B2', 'General');

INSERT INTO public.consent_records (nurse_id, purpose, consent_version, granted_by) VALUES
  ('40000000-0000-4000-8000-000000000004', 'physiological_monitoring', 'v1', '00000000-0000-4000-8000-000000000004'),
  ('40000000-0000-4000-8000-000000000004', 'wellbeing_summary_sharing', 'v1', '00000000-0000-4000-8000-000000000004'),
  ('40000000-0000-4000-8000-000000000005', 'physiological_monitoring', 'v1', '00000000-0000-4000-8000-000000000005'),
  ('40000000-0000-4000-8000-000000000005', 'wellbeing_summary_sharing', 'v1', '00000000-0000-4000-8000-000000000005'),
  ('40000000-0000-4000-8000-000000000006', 'physiological_monitoring', 'v1', '00000000-0000-4000-8000-000000000006'),
  ('40000000-0000-4000-8000-000000000006', 'wellbeing_summary_sharing', 'v1', '00000000-0000-4000-8000-000000000006'),
  ('40000000-0000-4000-8000-000000000009', 'physiological_monitoring', 'v1', '00000000-0000-4000-8000-000000000009'),
  ('40000000-0000-4000-8000-000000000009', 'wellbeing_summary_sharing', 'v1', '00000000-0000-4000-8000-000000000009');

-- Trusted (service-role equivalent) writes of synthetic readings and AI summaries.
INSERT INTO public.sensor_readings (nurse_id, heart_rate, temperature, source)
SELECT id, 80, 36.6, 'simulator' FROM public.nurses
WHERE id IN ('40000000-0000-4000-8000-000000000004', '40000000-0000-4000-8000-000000000005',
             '40000000-0000-4000-8000-000000000006', '40000000-0000-4000-8000-000000000009');
INSERT INTO public.predictions (id, nurse_id, stress_level, confidence) VALUES
  ('50000000-0000-4000-8000-000000000004', '40000000-0000-4000-8000-000000000004', 'high', 0.9),
  ('50000000-0000-4000-8000-000000000005', '40000000-0000-4000-8000-000000000005', 'normal', 0.8),
  ('50000000-0000-4000-8000-000000000006', '40000000-0000-4000-8000-000000000006', 'moderate', 0.7),
  ('50000000-0000-4000-8000-000000000009', '40000000-0000-4000-8000-000000000009', 'high', 0.85);
INSERT INTO public.manual_actions (id, nurse_id, prediction_id, action_type, note, created_by) VALUES
  ('60000000-0000-4000-8000-000000000004', '40000000-0000-4000-8000-000000000004', '50000000-0000-4000-8000-000000000004',
   'checked', 'Synthetic note', '00000000-0000-4000-8000-000000000002');

-- Nurse A2 withdraws both consents after earlier collection.
UPDATE public.consent_records SET revoked_at = now(), revoked_by = '00000000-0000-4000-8000-000000000005'
WHERE nurse_id = '40000000-0000-4000-8000-000000000005';

-- Active ICU shift in hospital A; handovers are approved by whoever inserts them (auth.uid()).
INSERT INTO public.shifts (id, hospital_id, department_id, name, starts_at, ends_at, status) VALUES
  ('70000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-00000000000a', '20000000-0000-4000-8000-0000000000a1',
   'ICU Day', now() - interval '2 hours', now() + interval '6 hours', 'in_progress');
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000001', false); -- A admin approves
INSERT INTO public.shift_assignments (hospital_id, shift_id, membership_id, kind, handover_from_membership_id) VALUES
  ('10000000-0000-4000-8000-00000000000a', '70000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000002', 'primary', NULL),
  ('10000000-0000-4000-8000-00000000000a', '70000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000013', 'handover', '30000000-0000-4000-8000-000000000002');
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000018', false); -- self-claimed: not approved
INSERT INTO public.shift_assignments (hospital_id, shift_id, membership_id, kind, handover_from_membership_id) VALUES
  ('10000000-0000-4000-8000-00000000000a', '70000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000018', 'handover', '30000000-0000-4000-8000-000000000002');
SELECT set_config('request.jwt.claim.sub', '', false);
