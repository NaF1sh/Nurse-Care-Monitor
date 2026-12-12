-- Simulated wearable monitoring inside an authorized TEST hospital.
-- Depends on 0001 (hospitals, nurses, membership/consent helpers) and 0003 (demo_band_state).
--
-- Design: the existing always-on band simulation (demo_band_state / demo_band_history, written only by
-- /api/demo-band-tick with the service role) is REUSED. A test hospital links its existing test nurse
-- records to simulated bands. Simulated readings and model results stay in the demo band tables and are
-- never written to sensor_readings, predictions or any other hospital record.
--
-- Safety:
--   * hospitals.is_simulation_sandbox defaults to false and is NOT in the authenticated UPDATE column
--     grant (0001 grants only name, address, timezone), so only an operator (SQL editor / service role)
--     can mark a hospital as a test hospital.
--   * Links are visible only to callers allowed to view that nurse's summary (membership + consent,
--     via authorize_nurse_action), and created/removed only by that hospital's admin or supervisor.
--   * A trigger rejects links for non-test hospitals, so real hospitals can never receive simulated data.

ALTER TABLE public.hospitals ADD COLUMN IF NOT EXISTS is_simulation_sandbox BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.simulated_band_links (
  hospital_id UUID NOT NULL REFERENCES public.hospitals(id) ON DELETE CASCADE,
  band_code   TEXT NOT NULL REFERENCES public.demo_band_state(code),
  nurse_id    UUID NOT NULL,
  created_by  UUID NOT NULL DEFAULT auth.uid(),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (hospital_id, band_code),
  CONSTRAINT simulated_band_links_one_per_nurse UNIQUE (nurse_id),
  CONSTRAINT simulated_band_links_nurse_tenant_fk FOREIGN KEY (nurse_id, hospital_id)
    REFERENCES public.nurses(id, hospital_id) ON DELETE CASCADE
);

CREATE OR REPLACE FUNCTION public.simulated_band_links_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.hospitals h WHERE h.id = NEW.hospital_id AND h.is_simulation_sandbox) THEN
    RAISE EXCEPTION 'Simulated bands are only allowed in a test hospital' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS simulated_band_links_guard ON public.simulated_band_links;
CREATE TRIGGER simulated_band_links_guard BEFORE INSERT OR UPDATE ON public.simulated_band_links
FOR EACH ROW EXECUTE FUNCTION public.simulated_band_links_guard();

REVOKE ALL ON public.simulated_band_links FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.simulated_band_links TO authenticated;
GRANT ALL ON public.simulated_band_links TO service_role;
ALTER TABLE public.simulated_band_links ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS simulated_band_links_read ON public.simulated_band_links;
CREATE POLICY simulated_band_links_read ON public.simulated_band_links FOR SELECT TO authenticated
  USING (public.authorize_nurse_action(nurse_id, 'nurse.view_summary'));

-- Whether the caller's hospital is a test hospital (members only; false otherwise).
CREATE OR REPLACE FUNCTION public.hospital_simulation_enabled(_hospital_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_hospital_member(_hospital_id)
     AND EXISTS (SELECT 1 FROM public.hospitals h WHERE h.id = _hospital_id AND h.is_simulation_sandbox);
$$;

-- Link (or move) a test nurse to a simulated band; _band_code NULL removes the nurse's link.
CREATE OR REPLACE FUNCTION public.set_simulated_band_link(_nurse_id UUID, _band_code TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE h UUID;
BEGIN
  SELECT n.hospital_id INTO h FROM public.nurses n WHERE n.id = _nurse_id;
  IF h IS NULL OR NOT public.hospital_simulation_enabled(h)
     OR NOT public.has_hospital_role(h, ARRAY['hospital_admin', 'supervisor']::public.hospital_role[])
     OR NOT public.authorize_nurse_action(_nurse_id, 'nurse.view_summary') THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.simulated_band_links WHERE nurse_id = _nurse_id;
  IF _band_code IS NOT NULL THEN
    INSERT INTO public.simulated_band_links (hospital_id, band_code, nurse_id, created_by)
    VALUES (h, _band_code, _nurse_id, auth.uid())
    ON CONFLICT (hospital_id, band_code) DO UPDATE SET nurse_id = EXCLUDED.nurse_id, created_by = EXCLUDED.created_by, created_at = now();
  END IF;
END $$;

-- Read-only roster for the assistant: linked nurses visible to the caller in one test hospital.
CREATE OR REPLACE FUNCTION public.simulated_band_roster(_hospital_id UUID)
RETURNS TABLE (band_code TEXT, nurse_id UUID, full_name TEXT, ward TEXT)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT l.band_code, n.id, n.full_name, n.ward
  FROM public.simulated_band_links l JOIN public.nurses n ON n.id = l.nurse_id AND n.hospital_id = l.hospital_id
  WHERE l.hospital_id = _hospital_id AND public.hospital_simulation_enabled(_hospital_id) AND n.is_active;
$$;

REVOKE ALL ON FUNCTION public.hospital_simulation_enabled(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_simulated_band_link(UUID, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.simulated_band_roster(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.hospital_simulation_enabled(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_simulated_band_link(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.simulated_band_roster(UUID) TO authenticated;

-- Operator step (SQL editor), for the test hospital only:
--   UPDATE public.hospitals SET is_simulation_sandbox = true WHERE slug = '<test-hospital-slug>';
