-- Pre-migration (0000-only) data, applied BEFORE 0001 to prove the upgrade is non-destructive.
-- Synthetic. Never apply to production.
INSERT INTO auth.users (id, email, email_confirmed_at) VALUES
  ('00000000-0000-4000-8000-000000000019', 'legacy.supervisor@example.test', now());
INSERT INTO public.nurses (id, nurse_code, full_name, ward, supervisor_id) VALUES
  ('40000000-0000-4000-8000-000000000099', 'N-001', 'Legacy Nurse', 'ICU', '00000000-0000-4000-8000-000000000019');
INSERT INTO public.sensor_readings (nurse_id, heart_rate, source) VALUES
  ('40000000-0000-4000-8000-000000000099', 88, 'simulator');
INSERT INTO public.predictions (id, nurse_id, stress_level, confidence) VALUES
  ('50000000-0000-4000-8000-000000000099', '40000000-0000-4000-8000-000000000099', 'moderate', 0.7);
