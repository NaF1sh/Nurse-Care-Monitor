-- Always-on band simulation for the public demo.
-- Five FICTIONAL demo nurses only; no hospital_id, no real people, no link to tenant tables.
-- Written only by trusted server code (service role) from /api/demo-band-tick, called every
-- minute by Supabase pg_cron (see docs/demo-band-scheduler.md). Anyone may read it: it is demo data.

CREATE TABLE IF NOT EXISTS public.demo_band_state (
  code               TEXT PRIMARY KEY CHECK (code ~ '^N-00[1-5]$'),
  name               TEXT NOT NULL,
  ward               TEXT NOT NULL,
  -- Model subject for the current run; a new run gets a fresh ID (fresh calibration, no reset call).
  subject_id         TEXT,
  run_started_at     TIMESTAMPTZ,
  calibration_ms     INTEGER,
  calibration_status TEXT,
  elevated_since     TIMESTAMPTZ,
  -- Timestamp of the last sample the model acknowledged; the next batch continues after it.
  sent_through       TIMESTAMPTZ,
  phase              TEXT NOT NULL DEFAULT 'idle' CHECK (phase IN ('idle', 'calibrating', 'prediction', 'error')),
  stress_level       TEXT CHECK (stress_level IN ('normal', 'moderate', 'high')),
  high_stress_probability REAL,
  result_at          TIMESTAMPTZ,
  minutes_date       DATE,
  minutes_normal     REAL NOT NULL DEFAULT 0,
  minutes_moderate   REAL NOT NULL DEFAULT 0,
  minutes_high       REAL NOT NULL DEFAULT 0,
  last_error         TEXT,
  lock_until         TIMESTAMPTZ NOT NULL DEFAULT 'epoch',
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.demo_band_state (code, name, ward) VALUES
  ('N-001', 'Demo Nurse Ayesha', 'ICU'),
  ('N-002', 'Demo Nurse Rahim', 'Emergency'),
  ('N-003', 'Demo Nurse Fatema', 'Pediatrics'),
  ('N-004', 'Demo Nurse Karim', 'Surgery'),
  ('N-005', 'Demo Nurse Salma', 'General')
ON CONFLICT (code) DO NOTHING;

REVOKE ALL ON public.demo_band_state FROM PUBLIC, anon, authenticated;
-- Browsers read only the display columns, never subject IDs or locks.
GRANT SELECT (code, name, ward, phase, stress_level, high_stress_probability, result_at, calibration_status,
              minutes_date, minutes_normal, minutes_moderate, minutes_high, updated_at)
  ON public.demo_band_state TO anon, authenticated;
GRANT ALL ON public.demo_band_state TO service_role;
ALTER TABLE public.demo_band_state ENABLE ROW LEVEL SECURITY;
CREATE POLICY demo_band_state_read ON public.demo_band_state FOR SELECT TO anon, authenticated USING (true);
