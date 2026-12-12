-- Additive, optional support workflow. Apply only after review to a test database first.
ALTER TABLE public.manual_actions ADD COLUMN intervention_request_id UUID;
ALTER TABLE public.manual_actions ADD COLUMN notification_id UUID;
CREATE UNIQUE INDEX manual_actions_intervention_request_idx
  ON public.manual_actions(created_by, intervention_request_id)
  WHERE intervention_request_id IS NOT NULL;
ALTER TABLE public.nurse_notifications ADD CONSTRAINT notification_subject_tenant_unique
  UNIQUE (id, nurse_id, hospital_id);
ALTER TABLE public.manual_actions ADD CONSTRAINT action_notification_subject_tenant_fk
  FOREIGN KEY (notification_id, nurse_id, hospital_id)
  REFERENCES public.nurse_notifications(id, nurse_id, hospital_id);

-- Existing manual inserts keep every original column. Only the approved RPC may
-- set the new linkage/idempotency fields; table-level INSERT would bypass this.
REVOKE INSERT ON public.manual_actions FROM authenticated;
GRANT INSERT (id, nurse_id, prediction_id, action_type, note, created_by, created_at, hospital_id)
  ON public.manual_actions TO authenticated;
ALTER TABLE public.manual_actions ADD CONSTRAINT intervention_link_complete
  CHECK ((intervention_request_id IS NULL) = (notification_id IS NULL));

CREATE FUNCTION public.approve_support_intervention(
  _request_id UUID, _nurse_id UUID, _prediction_id UUID, _action_type TEXT, _note TEXT)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE uid UUID := public.require_auth(); previous public.manual_actions%ROWTYPE; nid UUID;
BEGIN
  IF _request_id IS NULL OR _action_type IS NULL OR
     _action_type NOT IN ('checked', 'recommend_rest', 'follow_up', 'other') OR
     _note IS NULL OR length(btrim(_note)) NOT BETWEEN 1 AND 800 THEN
    RAISE EXCEPTION 'A request id, valid action and 1-800 character nurse-facing note are required';
  END IF;
  -- Serialize retries before authorization so a waiter uses current permissions.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(uid::text || _request_id::text, 0));
  IF NOT public.authorize_nurse_action(_nurse_id, 'nurse.record_action') OR
     NOT public.authorize_nurse_action(_nurse_id, 'nurse.notify') THEN
    RAISE EXCEPTION 'Not allowed to approve support for this nurse' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO previous FROM public.manual_actions
    WHERE created_by = uid AND intervention_request_id = _request_id;
  IF FOUND THEN
    IF previous.nurse_id IS DISTINCT FROM _nurse_id OR
       previous.prediction_id IS DISTINCT FROM _prediction_id OR
       previous.action_type IS DISTINCT FROM _action_type OR
       previous.note IS DISTINCT FROM btrim(_note) OR previous.notification_id IS NULL THEN
      RAISE EXCEPTION 'Request id already used for different support details';
    END IF;
    RETURN previous.notification_id;
  END IF;
  IF _prediction_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.predictions p WHERE p.id = _prediction_id AND p.nurse_id = _nurse_id
      AND p.api_status = 'ok' AND p.created_at BETWEEN now() - interval '5 minutes' AND now()
      AND NOT EXISTS (SELECT 1 FROM public.predictions newer WHERE newer.nurse_id = p.nurse_id AND newer.created_at > p.created_at)
  ) THEN
    RAISE EXCEPTION 'Prediction is stale, superseded or unavailable; refresh and review before approval';
  END IF;
  nid := public.send_nurse_notification(_nurse_id, 'check_in', 'normal',
    CASE WHEN _action_type = 'recommend_rest' THEN 'Supervisor rest discussion' ELSE 'Supervisor wellbeing follow-up' END,
    btrim(_note), true);
  INSERT INTO public.manual_actions(nurse_id, prediction_id, action_type, note, created_by, intervention_request_id, notification_id)
    VALUES (_nurse_id, _prediction_id, _action_type, btrim(_note), uid, _request_id, nid);
  RETURN nid;
END;
$$;
REVOKE ALL ON FUNCTION public.approve_support_intervention(UUID, UUID, UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_support_intervention(UUID, UUID, UUID, TEXT, TEXT) TO authenticated;
