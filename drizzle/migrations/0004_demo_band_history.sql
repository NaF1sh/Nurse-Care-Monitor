-- Minute-by-minute history of the always-on demo band simulation, for graphs.
-- FICTIONAL demo nurses only; written by the service role from /api/demo-band-tick,
-- readable by anyone. Rows older than 2 days are pruned by the tick.

CREATE TABLE IF NOT EXISTS public.demo_band_history (
  id            BIGSERIAL PRIMARY KEY,
  code          TEXT NOT NULL REFERENCES public.demo_band_state(code) ON DELETE CASCADE,
  at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  phase         TEXT NOT NULL CHECK (phase IN ('calibrating', 'prediction')),
  stress_level  TEXT CHECK (stress_level IN ('normal', 'moderate', 'high')),
  high_stress_probability REAL,
  -- The model's own state label (e.g. NORMAL, HIGH_STRESS, or an in-between label).
  model_state   TEXT,
  -- Averages of the minute of simulated readings sent (model inputs, not results).
  avg_hr        REAL,
  avg_eda       REAL,
  avg_temp      REAL
);
CREATE INDEX IF NOT EXISTS demo_band_history_code_at ON public.demo_band_history (code, at DESC);

REVOKE ALL ON public.demo_band_history FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.demo_band_history TO anon, authenticated;
GRANT ALL ON public.demo_band_history TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.demo_band_history_id_seq TO service_role;
ALTER TABLE public.demo_band_history ENABLE ROW LEVEL SECURITY;
CREATE POLICY demo_band_history_read ON public.demo_band_history FOR SELECT TO anon, authenticated USING (true);

-- Latest model state label on the live row too, for display.
ALTER TABLE public.demo_band_state ADD COLUMN IF NOT EXISTS model_state TEXT;
GRANT SELECT (model_state) ON public.demo_band_state TO anon, authenticated;
