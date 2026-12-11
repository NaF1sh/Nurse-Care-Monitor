-- Public demo control: "Raise stress" for the fictional band nurses. It only raises the simulated
-- band INPUTS for 15 minutes; the AI model still decides the stress level. Never touches tenant
-- nurses, readings or predictions. Requires 0006_demo_band_rest.sql.
ALTER TABLE public.demo_band_state ADD COLUMN IF NOT EXISTS boost_started_at timestamptz;
ALTER TABLE public.demo_band_state ADD COLUMN IF NOT EXISTS boost_until timestamptz;
GRANT SELECT (boost_started_at, boost_until) ON public.demo_band_state TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.set_demo_band_stress(_code text, _on boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.demo_band_state; t timestamptz;
BEGIN
  SELECT * INTO r FROM public.demo_band_state WHERE code = _code FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown demo band'; END IF;
  t := greatest(now(), coalesce(r.sent_through, now()));
  IF _on THEN
    -- Repeated clicks never extend an active boost.
    IF r.boost_until > t THEN RETURN; END IF;
    -- Raising stress ends any rest in progress.
    UPDATE public.demo_band_state
       SET boost_started_at = t, boost_until = t + interval '15 minutes',
           rest_until = CASE WHEN rest_until > t THEN t ELSE rest_until END
     WHERE code = _code;
  ELSIF r.boost_until > t THEN
    UPDATE public.demo_band_state SET boost_until = t WHERE code = _code;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.set_demo_band_stress(text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_demo_band_stress(text, boolean) TO anon, authenticated;

-- Starting rest now also ends a raised-stress period (otherwise unchanged from 0006).
CREATE OR REPLACE FUNCTION public.set_demo_band_rest(_code text, _rest boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.demo_band_state; t timestamptz;
BEGIN
  SELECT * INTO r FROM public.demo_band_state WHERE code = _code FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown demo band'; END IF;
  t := greatest(now(), coalesce(r.sent_through, now()));
  IF _rest THEN
    IF r.rest_until > t THEN RETURN; END IF;
    UPDATE public.demo_band_state
       SET rest_started_at = t, rest_until = t + interval '30 minutes',
           boost_until = CASE WHEN boost_until > t THEN t ELSE boost_until END
     WHERE code = _code;
  ELSIF r.rest_until > t THEN
    UPDATE public.demo_band_state SET rest_until = t WHERE code = _code;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.set_demo_band_rest(text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_demo_band_rest(text, boolean) TO anon, authenticated;
