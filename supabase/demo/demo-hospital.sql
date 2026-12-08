-- Demo hospital for a SEPARATE TEST Supabase project (never the live project).
-- Prerequisites: migrations 0000-0002 applied, and these two users registered (with
-- "Confirm email" off in the test project, or created with "Auto Confirm User"):
--   supervisor@demo.nursecare.test   and   nurse@demo.nursecare.test
-- Their generated test passwords live in the git-ignored .env.test.local.
-- Then run this whole file in the SQL editor. Safe to re-run: it stops if the hospital exists.
DO $$
DECLARE
  sup UUID := (SELECT id FROM auth.users WHERE email = 'supervisor@demo.nursecare.test');
  nur UUID := (SELECT id FROM auth.users WHERE email = 'nurse@demo.nursecare.test');
  h UUID; icu UUID; sup_m UUID; nur_m UUID; n UUID;
BEGIN
  IF sup IS NULL OR nur IS NULL THEN
    RAISE EXCEPTION 'Create both demo users in Authentication first';
  END IF;
  IF EXISTS (SELECT 1 FROM public.hospitals WHERE slug = 'demo-general') THEN
    RAISE NOTICE 'Demo hospital already exists';
    RETURN;
  END IF;
  INSERT INTO public.hospitals (slug, name, code, timezone, status)
  VALUES ('demo-general', 'Demo General Hospital', 'DEMO-GH', 'Asia/Dhaka', 'active') RETURNING id INTO h;
  INSERT INTO public.departments (hospital_id, code, name, department_type)
  VALUES (h, 'ICU', 'Intensive Care Unit', 'icu') RETURNING id INTO icu;
  INSERT INTO public.hospital_memberships (hospital_id, user_id, role)
  VALUES (h, sup, 'supervisor') RETURNING id INTO sup_m;
  INSERT INTO public.hospital_memberships (hospital_id, user_id, role)
  VALUES (h, nur, 'nurse') RETURNING id INTO nur_m;
  INSERT INTO public.staff_assignments (hospital_id, membership_id, department_id) VALUES (h, sup_m, icu);
  INSERT INTO public.nurses (hospital_id, department_id, membership_id, nurse_code, full_name, ward)
  VALUES (h, icu, nur_m, 'N-001', 'Demo Nurse Ayesha', 'ICU') RETURNING id INTO n;
  -- The nurse's own consent, recorded as granted by the nurse for the demo.
  INSERT INTO public.consent_records (hospital_id, nurse_id, purpose, consent_version, granted_by)
  VALUES (h, n, 'physiological_monitoring', 'v1', nur), (h, n, 'wellbeing_summary_sharing', 'v1', nur);
  RAISE NOTICE 'Demo hospital ready';
END $$;
