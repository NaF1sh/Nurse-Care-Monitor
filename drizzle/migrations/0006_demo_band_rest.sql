-- Public demo controls only: never touches tenant nurses, readings or predictions.
ALTER TABLE public.demo_band_state ADD COLUMN IF NOT EXISTS rest_started_at timestamptz;
ALTER TABLE public.demo_band_state ADD COLUMN IF NOT EXISTS rest_until timestamptz;
GRANT SELECT (rest_started_at, rest_until) ON public.demo_band_state TO anon, authenticated;
CREATE OR REPLACE FUNCTION public.set_demo_band_rest(_code text, _rest boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.demo_band_state; t timestamptz;
BEGIN
  SELECT * INTO r FROM public.demo_band_state WHERE code = _code FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown demo band'; END IF;
  t := greatest(now(), coalesce(r.sent_through, now()));
  IF _rest THEN
    -- Repeated clicks never extend an active rest or restart its recovery ramp.
    IF r.rest_until > t THEN RETURN; END IF;
    UPDATE public.demo_band_state SET rest_started_at=t, rest_until=t+interval '30 minutes' WHERE code=_code;
  ELSE
    IF r.rest_until > t THEN
      UPDATE public.demo_band_state SET rest_until=t WHERE code=_code;
    END IF;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.set_demo_band_rest(text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_demo_band_rest(text,boolean) TO anon, authenticated;
