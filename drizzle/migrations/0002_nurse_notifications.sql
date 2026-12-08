-- 0002 Nurse notifications and mobile push devices. Depends on 0001.
-- Messages are stored and authorized in the database; push payloads carry no message content.

CREATE TYPE public.notification_category AS ENUM ('check_in', 'assistance', 'break_coverage', 'announcement', 'supervisor_msg');
CREATE TYPE public.notification_priority AS ENUM ('normal', 'urgent', 'critical');
CREATE TYPE public.notification_response AS ENUM ('acknowledged', 'accepted', 'declined');

CREATE TABLE public.nurse_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hospital_id UUID NOT NULL REFERENCES public.hospitals(id),
  nurse_id UUID NOT NULL,
  sender_id UUID NOT NULL REFERENCES auth.users(id),
  category public.notification_category NOT NULL,
  priority public.notification_priority NOT NULL DEFAULT 'normal',
  subject TEXT NOT NULL CHECK (length(btrim(subject)) BETWEEN 1 AND 120),
  message TEXT NOT NULL CHECK (length(btrim(message)) BETWEEN 1 AND 1000),
  requires_ack BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  read_at TIMESTAMPTZ,
  acknowledged_at TIMESTAMPTZ,
  response public.notification_response,
  CONSTRAINT nurse_notifications_nurse_tenant_fk FOREIGN KEY (nurse_id, hospital_id) REFERENCES public.nurses(id, hospital_id),
  CONSTRAINT nurse_notifications_response_consistent CHECK ((acknowledged_at IS NULL) = (response IS NULL))
);
CREATE INDEX nurse_notifications_nurse_time_idx ON public.nurse_notifications(nurse_id, created_at DESC);
CREATE INDEX nurse_notifications_sender_idx ON public.nurse_notifications(sender_id, created_at DESC);

-- One row per device token (Firebase Cloud Messaging; iOS is delivered via FCM -> APNs).
-- The most recent signed-in user on a device owns its token.
CREATE TABLE public.push_devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL DEFAULT 'fcm' CHECK (provider IN ('fcm')),
  push_token TEXT NOT NULL UNIQUE CHECK (push_token ~ '^[A-Za-z0-9:_-]+$' AND length(push_token) BETWEEN 20 AND 4096),
  platform TEXT NOT NULL CHECK (platform IN ('ios', 'android')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ
);
CREATE INDEX push_devices_user_idx ON public.push_devices(user_id) WHERE revoked_at IS NULL;

CREATE TRIGGER nurse_notifications_set_tenant BEFORE INSERT OR UPDATE ON public.nurse_notifications
FOR EACH ROW EXECUTE FUNCTION public.set_tenant_from_nurse();
CREATE TRIGGER nurse_notifications_tenant_immutable BEFORE UPDATE ON public.nurse_notifications
FOR EACH ROW EXECUTE FUNCTION public.prevent_tenant_reassignment();
-- Message text is never copied into the audit log.
CREATE TRIGGER audit_nurse_notifications AFTER INSERT OR UPDATE ON public.nurse_notifications
FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('nurse_id', 'category', 'priority', 'response');

-- Adds 'nurse.notify'; all other actions are unchanged from 0001.
CREATE OR REPLACE FUNCTION public.authorize_nurse_action(_nurse_id UUID, _action TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  n RECORD; self BOOLEAN; admin BOOLEAN; sup BOOLEAN; consented BOOLEAN;
BEGIN
  IF auth.uid() IS NULL OR _nurse_id IS NULL THEN RETURN false; END IF;
  SELECT id, hospital_id, department_id, is_active INTO n FROM public.nurses WHERE id = _nurse_id;
  IF NOT FOUND OR n.hospital_id IS NULL THEN RETURN false; END IF;
  self := public.is_nurse_self(n.id);
  admin := public.is_hospital_admin(n.hospital_id);
  sup := public.supervises_department(n.hospital_id, n.department_id)
      OR public.has_current_shift_access(n.hospital_id, n.department_id);
  consented := public.has_active_consent(n.id, 'physiological_monitoring')
           AND public.has_active_consent(n.id, 'wellbeing_summary_sharing');
  RETURN CASE _action
    WHEN 'nurse.view_profile'      THEN self OR admin OR sup
    WHEN 'nurse.manage'            THEN admin
    WHEN 'nurse.view_summary'      THEN self OR ((admin OR sup) AND consented)
    WHEN 'nurse.view_raw_readings' THEN self
    WHEN 'nurse.record_action'     THEN n.is_active AND sup AND consented
    WHEN 'nurse.view_actions'      THEN self OR admin OR sup
    -- Operational messages need no physiological consent, only a current working relationship.
    WHEN 'nurse.notify'            THEN n.is_active AND (admin OR sup)
    ELSE false
  END;
END;
$$;

CREATE OR REPLACE FUNCTION public.send_nurse_notification(
  _nurse_id UUID, _category public.notification_category, _priority public.notification_priority,
  _subject TEXT, _message TEXT, _requires_ack BOOLEAN DEFAULT true)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE uid UUID := public.require_auth(); nid UUID;
BEGIN
  IF NOT public.authorize_nurse_action(_nurse_id, 'nurse.notify') THEN
    RAISE EXCEPTION 'Not allowed to message this nurse' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.nurse_notifications (nurse_id, sender_id, category, priority, subject, message, requires_ack)
  VALUES (_nurse_id, uid, _category, _priority, btrim(_subject), btrim(_message), COALESCE(_requires_ack, true))
  RETURNING id INTO nid;
  RETURN nid;
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_notification_read(_notification_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.require_auth();
  UPDATE public.nurse_notifications SET read_at = COALESCE(read_at, now())
  WHERE id = _notification_id AND public.is_nurse_self(nurse_id);
  IF NOT FOUND THEN RAISE EXCEPTION 'Notification not found' USING ERRCODE = '42501'; END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.respond_to_notification(_notification_id UUID, _response public.notification_response)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.require_auth();
  UPDATE public.nurse_notifications
  SET response = _response, acknowledged_at = now(), read_at = COALESCE(read_at, now())
  WHERE id = _notification_id AND public.is_nurse_self(nurse_id) AND acknowledged_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Notification not found or already answered' USING ERRCODE = '42501'; END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.register_push_device(_token TEXT, _platform TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE uid UUID := public.require_auth();
BEGIN
  INSERT INTO public.push_devices (user_id, push_token, platform)
  VALUES (uid, _token, _platform)
  ON CONFLICT (push_token) DO UPDATE
    SET user_id = uid, platform = EXCLUDED.platform, last_seen_at = now(), revoked_at = NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.unregister_push_device(_token TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE uid UUID := public.require_auth();
BEGIN
  UPDATE public.push_devices SET revoked_at = now() WHERE push_token = _token AND user_id = uid;
END;
$$;

-- Server-only: tokens for the recipient of a notification that this sender just created.
CREATE OR REPLACE FUNCTION public.notification_push_targets(_notification_id UUID, _sender_id UUID)
RETURNS TABLE (push_token TEXT, priority public.notification_priority)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT d.push_token, nn.priority
  FROM public.nurse_notifications nn
  JOIN public.nurses n ON n.id = nn.nurse_id AND n.hospital_id = nn.hospital_id
  JOIN public.hospital_memberships m ON m.id = n.membership_id AND m.status = 'active' AND m.role = 'nurse'
  JOIN public.hospitals h ON h.id = nn.hospital_id AND h.status = 'active'
  JOIN public.push_devices d ON d.user_id = m.user_id AND d.revoked_at IS NULL
  WHERE nn.id = _notification_id AND nn.sender_id = _sender_id
    AND nn.created_at > now() - interval '10 minutes'
$$;

CREATE OR REPLACE FUNCTION public.revoke_push_tokens(_tokens TEXT[])
RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  UPDATE public.push_devices SET revoked_at = now() WHERE push_token = ANY(_tokens) AND revoked_at IS NULL
$$;

-- Grants and RLS
REVOKE ALL ON public.nurse_notifications, public.push_devices FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.nurse_notifications TO authenticated;
GRANT SELECT (id, provider, platform, created_at, last_seen_at, revoked_at) ON public.push_devices TO authenticated;
GRANT ALL ON public.nurse_notifications, public.push_devices TO service_role;
ALTER TABLE public.nurse_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_devices ENABLE ROW LEVEL SECURITY;

CREATE POLICY notifications_select ON public.nurse_notifications FOR SELECT TO authenticated
USING (public.is_nurse_self(nurse_id) OR public.is_hospital_admin(hospital_id)
  OR (sender_id = auth.uid() AND public.is_hospital_member(hospital_id)));
CREATE POLICY push_devices_select ON public.push_devices FOR SELECT TO authenticated
USING (user_id = auth.uid());

REVOKE EXECUTE ON FUNCTION public.notification_push_targets(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.revoke_push_tokens(text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.notification_push_targets(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.revoke_push_tokens(text[]) TO service_role;
DO $$
DECLARE f TEXT;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.send_nurse_notification(uuid, public.notification_category, public.notification_priority, text, text, boolean)',
    'public.mark_notification_read(uuid)', 'public.respond_to_notification(uuid, public.notification_response)',
    'public.register_push_device(text, text)', 'public.unregister_push_device(text)']
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
  END LOOP;
END $$;
