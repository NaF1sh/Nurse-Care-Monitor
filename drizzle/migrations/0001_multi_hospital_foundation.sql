-- 0001 Multi-hospital (shared-schema multi-tenant) foundation.
-- Non-destructive: existing rows are kept. Rows without confirmed hospital ownership stay
-- quarantined (hospital_id IS NULL) and are invisible to every tenant policy until a platform
-- administrator maps them with public.map_legacy_nurse(). See docs/architecture/.
-- Never apply this file to production without the review steps in docs/architecture/migration.md.

-- ───────────────────────────── Enumerations ─────────────────────────────
CREATE TYPE public.hospital_status AS ENUM ('pending', 'active', 'suspended');
CREATE TYPE public.hospital_role AS ENUM ('hospital_admin', 'supervisor', 'nurse');
CREATE TYPE public.membership_status AS ENUM ('active', 'suspended', 'revoked');
CREATE TYPE public.department_status AS ENUM ('active', 'inactive', 'archived');
CREATE TYPE public.assignment_status AS ENUM ('active', 'revoked');
CREATE TYPE public.registration_status AS ENUM ('pending', 'approved', 'rejected', 'withdrawn');
CREATE TYPE public.shift_status AS ENUM ('scheduled', 'in_progress', 'completed', 'cancelled');
CREATE TYPE public.shift_assignment_kind AS ENUM ('primary', 'coverage', 'handover');
CREATE TYPE public.consent_purpose AS ENUM ('physiological_monitoring', 'wellbeing_summary_sharing');
CREATE TYPE public.audit_outcome AS ENUM ('success', 'denied', 'failure');

-- ───────────────────────────── Shared utilities ─────────────────────────────
CREATE OR REPLACE FUNCTION public.touch_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END;
$$;

CREATE OR REPLACE FUNCTION public.is_valid_timezone(_tz TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name = _tz)
$$;

-- ───────────────────────────── Platform administrators ─────────────────────────────
-- Separate from tenant roles. Granted only by trusted operators (SQL / service role).
CREATE TABLE public.platform_admins (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  granted_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ───────────────────────────── Hospitals ─────────────────────────────
CREATE TABLE public.hospitals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$'),
  name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 200),
  code TEXT NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9][A-Z0-9_-]{1,31}$'),
  address TEXT CHECK (address IS NULL OR length(address) <= 500),
  timezone TEXT NOT NULL DEFAULT 'UTC',
  status public.hospital_status NOT NULL DEFAULT 'pending',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT hospitals_timezone_valid CHECK (public.is_valid_timezone(timezone))
);
CREATE TRIGGER hospitals_touch BEFORE UPDATE ON public.hospitals
FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- ───────────────────────────── Registration requests ─────────────────────────────
CREATE TABLE public.hospital_registration_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  applicant_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  hospital_name TEXT NOT NULL CHECK (length(btrim(hospital_name)) BETWEEN 2 AND 200),
  proposed_slug TEXT NOT NULL CHECK (proposed_slug ~ '^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$'),
  proposed_code TEXT NOT NULL CHECK (proposed_code ~ '^[A-Z0-9][A-Z0-9_-]{1,31}$'),
  address TEXT CHECK (address IS NULL OR length(address) <= 500),
  timezone TEXT NOT NULL DEFAULT 'UTC' CHECK (public.is_valid_timezone(timezone)),
  official_contact_name TEXT NOT NULL CHECK (length(btrim(official_contact_name)) BETWEEN 2 AND 120),
  official_contact_email TEXT NOT NULL CHECK (official_contact_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  official_contact_phone TEXT CHECK (official_contact_phone IS NULL OR length(official_contact_phone) <= 40),
  status public.registration_status NOT NULL DEFAULT 'pending',
  reviewed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  review_reason TEXT CHECK (review_reason IS NULL OR length(review_reason) <= 1000),
  hospital_id UUID REFERENCES public.hospitals(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT registration_review_consistent CHECK (
    (status IN ('pending', 'withdrawn') AND reviewed_by IS NULL AND reviewed_at IS NULL)
    OR (status IN ('approved', 'rejected') AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)
  ),
  CONSTRAINT registration_approved_has_hospital CHECK ((status = 'approved') = (hospital_id IS NOT NULL))
);

-- ───────────────────────────── Memberships ─────────────────────────────
CREATE TABLE public.hospital_memberships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hospital_id UUID NOT NULL REFERENCES public.hospitals(id),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role public.hospital_role NOT NULL,
  status public.membership_status NOT NULL DEFAULT 'active',
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  UNIQUE (hospital_id, user_id),
  UNIQUE (id, hospital_id),
  CONSTRAINT membership_revocation_consistent CHECK ((status = 'revoked') = (revoked_at IS NOT NULL))
);
CREATE INDEX hospital_memberships_user_idx ON public.hospital_memberships(user_id) WHERE status = 'active';

-- ───────────────────────────── Departments ─────────────────────────────
CREATE TABLE public.departments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hospital_id UUID NOT NULL REFERENCES public.hospitals(id),
  code TEXT NOT NULL CHECK (code ~ '^[A-Z0-9][A-Z0-9_-]{0,31}$'),
  name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  department_type TEXT NOT NULL DEFAULT 'other'
    CHECK (department_type IN ('icu', 'emergency', 'general', 'pediatrics', 'surgery', 'maternity', 'outpatient', 'other')),
  status public.department_status NOT NULL DEFAULT 'active',
  parent_department_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (hospital_id, code),
  UNIQUE (id, hospital_id),
  CONSTRAINT departments_parent_same_hospital FOREIGN KEY (parent_department_id, hospital_id)
    REFERENCES public.departments(id, hospital_id),
  CONSTRAINT departments_not_own_parent CHECK (parent_department_id IS NULL OR parent_department_id <> id)
);
CREATE TRIGGER departments_touch BEFORE UPDATE ON public.departments
FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- ───────────────────────────── Staff (department) assignments ─────────────────────────────
CREATE TABLE public.staff_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hospital_id UUID NOT NULL REFERENCES public.hospitals(id),
  membership_id UUID NOT NULL,
  department_id UUID NOT NULL,
  valid_from TIMESTAMPTZ NOT NULL DEFAULT now(),
  valid_until TIMESTAMPTZ,
  status public.assignment_status NOT NULL DEFAULT 'active',
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ,
  CONSTRAINT staff_assignments_membership_fk FOREIGN KEY (membership_id, hospital_id)
    REFERENCES public.hospital_memberships(id, hospital_id) ON DELETE CASCADE,
  CONSTRAINT staff_assignments_department_fk FOREIGN KEY (department_id, hospital_id)
    REFERENCES public.departments(id, hospital_id),
  CONSTRAINT staff_assignments_period_valid CHECK (valid_until IS NULL OR valid_until > valid_from),
  CONSTRAINT staff_assignments_revocation_consistent CHECK ((status = 'revoked') = (revoked_at IS NOT NULL))
);
CREATE INDEX staff_assignments_lookup_idx ON public.staff_assignments(membership_id, department_id) WHERE status = 'active';

-- ───────────────────────────── Shifts ─────────────────────────────
CREATE TABLE public.shifts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hospital_id UUID NOT NULL REFERENCES public.hospitals(id),
  department_id UUID NOT NULL,
  name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  status public.shift_status NOT NULL DEFAULT 'scheduled',
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, hospital_id),
  CONSTRAINT shifts_department_fk FOREIGN KEY (department_id, hospital_id)
    REFERENCES public.departments(id, hospital_id),
  CONSTRAINT shifts_end_after_start CHECK (ends_at > starts_at),
  CONSTRAINT shifts_max_length CHECK (ends_at - starts_at <= interval '36 hours')
);
CREATE INDEX shifts_department_time_idx ON public.shifts(department_id, starts_at, ends_at);

CREATE TABLE public.shift_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hospital_id UUID NOT NULL REFERENCES public.hospitals(id),
  shift_id UUID NOT NULL,
  membership_id UUID NOT NULL,
  kind public.shift_assignment_kind NOT NULL DEFAULT 'primary',
  handover_from_membership_id UUID,
  approved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  status public.assignment_status NOT NULL DEFAULT 'active',
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ,
  CONSTRAINT shift_assignments_shift_fk FOREIGN KEY (shift_id, hospital_id)
    REFERENCES public.shifts(id, hospital_id),
  CONSTRAINT shift_assignments_membership_fk FOREIGN KEY (membership_id, hospital_id)
    REFERENCES public.hospital_memberships(id, hospital_id) ON DELETE CASCADE,
  CONSTRAINT shift_assignments_handover_from_fk FOREIGN KEY (handover_from_membership_id, hospital_id)
    REFERENCES public.hospital_memberships(id, hospital_id) ON DELETE SET NULL (handover_from_membership_id),
  CONSTRAINT shift_assignments_handover_shape CHECK (
    (kind = 'handover') = (handover_from_membership_id IS NOT NULL)
  ),
  CONSTRAINT shift_assignments_not_self_handover CHECK (handover_from_membership_id IS NULL OR handover_from_membership_id <> membership_id),
  CONSTRAINT shift_assignments_revocation_consistent CHECK ((status = 'revoked') = (revoked_at IS NOT NULL))
);
CREATE INDEX shift_assignments_membership_idx ON public.shift_assignments(membership_id) WHERE status = 'active';

-- ───────────────────────────── Invitations ─────────────────────────────
-- Only a SHA-256 hash of the token is stored; the plaintext is returned once to the inviter.
CREATE TABLE public.invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hospital_id UUID NOT NULL REFERENCES public.hospitals(id),
  email TEXT NOT NULL CHECK (email = lower(email) AND email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  invited_role public.hospital_role NOT NULL,
  department_id UUID,
  invited_by UUID NOT NULL REFERENCES auth.users(id),
  token_hash BYTEA NOT NULL UNIQUE CHECK (length(token_hash) = 32),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  accepted_at TIMESTAMPTZ,
  accepted_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  revoked_at TIMESTAMPTZ,
  revoked_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  CONSTRAINT invitations_department_fk FOREIGN KEY (department_id, hospital_id)
    REFERENCES public.departments(id, hospital_id),
  CONSTRAINT invitations_expiry_valid CHECK (expires_at > created_at AND expires_at <= created_at + interval '14 days'),
  CONSTRAINT invitations_single_outcome CHECK (NOT (accepted_at IS NOT NULL AND revoked_at IS NOT NULL)),
  CONSTRAINT invitations_acceptance_consistent CHECK ((accepted_at IS NULL) = (accepted_by IS NULL))
);
CREATE INDEX invitations_hospital_idx ON public.invitations(hospital_id, created_at DESC);

-- ───────────────────────────── Existing tables: tenant ownership ─────────────────────────────
-- nurses
ALTER TABLE public.nurses
  ADD COLUMN hospital_id UUID REFERENCES public.hospitals(id),
  ADD COLUMN department_id UUID,
  ADD COLUMN membership_id UUID,
  ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE public.nurses DROP CONSTRAINT nurses_nurse_code_key;
ALTER TABLE public.nurses ADD CONSTRAINT nurses_hospital_code_key UNIQUE (hospital_id, nurse_code);
-- Legacy (unmapped) rows keep their former global uniqueness.
CREATE UNIQUE INDEX nurses_legacy_code_key ON public.nurses(nurse_code) WHERE hospital_id IS NULL;
ALTER TABLE public.nurses ADD CONSTRAINT nurses_id_hospital_key UNIQUE (id, hospital_id);
ALTER TABLE public.nurses ADD CONSTRAINT nurses_department_fk FOREIGN KEY (department_id, hospital_id)
  REFERENCES public.departments(id, hospital_id);
ALTER TABLE public.nurses ADD CONSTRAINT nurses_membership_fk FOREIGN KEY (membership_id, hospital_id)
  REFERENCES public.hospital_memberships(id, hospital_id) ON DELETE SET NULL (membership_id);
ALTER TABLE public.nurses ADD CONSTRAINT nurses_membership_unique UNIQUE (membership_id);
-- New and updated rows need an owner; existing rows are not validated (quarantine). VALIDATE later.
ALTER TABLE public.nurses ADD CONSTRAINT nurses_hospital_required CHECK (hospital_id IS NOT NULL) NOT VALID;
CREATE INDEX nurses_hospital_department_idx ON public.nurses(hospital_id, department_id);
CREATE TRIGGER nurses_touch BEFORE UPDATE ON public.nurses
FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- sensor_readings / predictions / manual_actions
ALTER TABLE public.sensor_readings ADD COLUMN hospital_id UUID REFERENCES public.hospitals(id);
ALTER TABLE public.sensor_readings ADD CONSTRAINT sensor_readings_nurse_tenant_fk FOREIGN KEY (nurse_id, hospital_id)
  REFERENCES public.nurses(id, hospital_id);
ALTER TABLE public.sensor_readings ADD CONSTRAINT sensor_readings_hospital_required CHECK (hospital_id IS NOT NULL) NOT VALID;

ALTER TABLE public.predictions ADD COLUMN hospital_id UUID REFERENCES public.hospitals(id);
ALTER TABLE public.predictions ADD CONSTRAINT predictions_id_hospital_key UNIQUE (id, hospital_id);
ALTER TABLE public.predictions ADD CONSTRAINT predictions_nurse_tenant_fk FOREIGN KEY (nurse_id, hospital_id)
  REFERENCES public.nurses(id, hospital_id);
ALTER TABLE public.predictions ADD CONSTRAINT predictions_hospital_required CHECK (hospital_id IS NOT NULL) NOT VALID;

ALTER TABLE public.manual_actions ADD COLUMN hospital_id UUID REFERENCES public.hospitals(id);
ALTER TABLE public.manual_actions ADD CONSTRAINT manual_actions_nurse_tenant_fk FOREIGN KEY (nurse_id, hospital_id)
  REFERENCES public.nurses(id, hospital_id);
ALTER TABLE public.manual_actions ADD CONSTRAINT manual_actions_prediction_tenant_fk FOREIGN KEY (prediction_id, hospital_id)
  REFERENCES public.predictions(id, hospital_id);
ALTER TABLE public.manual_actions ADD CONSTRAINT manual_actions_hospital_required CHECK (hospital_id IS NOT NULL) NOT VALID;
CREATE INDEX sensor_readings_hospital_idx ON public.sensor_readings(hospital_id);
CREATE INDEX predictions_hospital_idx ON public.predictions(hospital_id);
CREATE INDEX manual_actions_hospital_idx ON public.manual_actions(hospital_id);

-- ───────────────────────────── Consent ─────────────────────────────
CREATE TABLE public.consent_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hospital_id UUID NOT NULL REFERENCES public.hospitals(id),
  nurse_id UUID NOT NULL,
  purpose public.consent_purpose NOT NULL,
  consent_version TEXT NOT NULL CHECK (consent_version ~ '^[A-Za-z0-9._-]{1,32}$'),
  granted_by UUID NOT NULL REFERENCES auth.users(id),
  granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  effective_from TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ,
  revoked_by UUID REFERENCES auth.users(id),
  CONSTRAINT consent_nurse_tenant_fk FOREIGN KEY (nurse_id, hospital_id) REFERENCES public.nurses(id, hospital_id),
  CONSTRAINT consent_revocation_consistent CHECK ((revoked_at IS NULL) = (revoked_by IS NULL)),
  CONSTRAINT consent_revoked_after_grant CHECK (revoked_at IS NULL OR revoked_at >= granted_at)
);
CREATE UNIQUE INDEX consent_one_active_per_purpose ON public.consent_records(nurse_id, purpose) WHERE revoked_at IS NULL;

-- ───────────────────────────── Hospital policies (versioned) ─────────────────────────────
CREATE TABLE public.hospital_policies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hospital_id UUID NOT NULL REFERENCES public.hospitals(id),
  version INTEGER NOT NULL CHECK (version > 0),
  settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (hospital_id, version)
);

-- ───────────────────────────── Audit log (append-only) ─────────────────────────────
CREATE TABLE public.audit_logs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  hospital_id UUID REFERENCES public.hospitals(id),
  actor_id UUID,
  action TEXT NOT NULL CHECK (length(action) BETWEEN 1 AND 80),
  resource_type TEXT NOT NULL CHECK (length(resource_type) BETWEEN 1 AND 80),
  resource_id TEXT,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  outcome public.audit_outcome NOT NULL DEFAULT 'success'
);
CREATE INDEX audit_logs_hospital_time_idx ON public.audit_logs(hospital_id, occurred_at DESC);

CREATE OR REPLACE FUNCTION public.audit_logs_immutable()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only' USING ERRCODE = '42501';
END;
$$;
CREATE TRIGGER audit_logs_no_update BEFORE UPDATE OR DELETE ON public.audit_logs
FOR EACH ROW EXECUTE FUNCTION public.audit_logs_immutable();
CREATE TRIGGER audit_logs_no_truncate BEFORE TRUNCATE ON public.audit_logs
FOR EACH STATEMENT EXECUTE FUNCTION public.audit_logs_immutable();

-- Drops any key that could carry secrets or physiological values, then bounds size.
CREATE OR REPLACE FUNCTION public.sanitize_audit_metadata(_meta JSONB)
RETURNS JSONB LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE WHEN length(s::text) > 2000 THEN jsonb_build_object('truncated', true) ELSE s END
  FROM (
    SELECT COALESCE(jsonb_object_agg(key, value), '{}'::jsonb) AS s
    FROM jsonb_each(COALESCE(_meta, '{}'::jsonb))
    WHERE key !~* '(token|password|secret|hash|key|heart|^hr$|eda|temp|accel|reading|email|phone|note)'
  ) t
$$;

-- Generic AFTER trigger: TG_ARGV lists the only columns whose values may be logged.
CREATE OR REPLACE FUNCTION public.audit_row_change()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  r JSONB; o JSONB; meta JSONB := '{}'::jsonb; k TEXT; hid UUID;
BEGIN
  IF TG_OP = 'DELETE' THEN r := to_jsonb(OLD); ELSE r := to_jsonb(NEW); END IF;
  FOREACH k IN ARRAY TG_ARGV LOOP
    IF r ? k THEN meta := meta || jsonb_build_object(k, r -> k); END IF;
  END LOOP;
  IF TG_OP = 'UPDATE' THEN
    o := to_jsonb(OLD);
    meta := meta || jsonb_build_object('changed_columns',
      (SELECT COALESCE(jsonb_agg(e.key ORDER BY e.key), '[]'::jsonb) FROM jsonb_each(r) e WHERE e.value IS DISTINCT FROM o -> e.key AND e.key <> 'updated_at'));
  END IF;
  meta := meta || jsonb_build_object('actor_role', current_setting('role', true));
  hid := CASE WHEN TG_TABLE_NAME = 'hospitals' THEN (r ->> 'id')::uuid ELSE (r ->> 'hospital_id')::uuid END;
  INSERT INTO public.audit_logs (hospital_id, actor_id, action, resource_type, resource_id, metadata, outcome)
  VALUES (hid, auth.uid(), lower(TG_OP), TG_TABLE_NAME, r ->> 'id', public.sanitize_audit_metadata(meta), 'success');
  RETURN NULL;
END;
$$;

-- ───────────────────────────── Authorization helpers ─────────────────────────────
-- All SECURITY DEFINER with an empty search_path; each derives identity from auth.uid() only.
CREATE OR REPLACE FUNCTION public.is_platform_admin()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT auth.uid() IS NOT NULL AND EXISTS (SELECT 1 FROM public.platform_admins WHERE user_id = auth.uid())
$$;

CREATE OR REPLACE FUNCTION public.current_user_email_verified()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = auth.uid() AND u.email_confirmed_at IS NOT NULL)
$$;

-- Caller's role in an ACTIVE hospital through an ACTIVE membership; NULL otherwise.
CREATE OR REPLACE FUNCTION public.hospital_role_of(_hospital_id UUID)
RETURNS public.hospital_role LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT m.role FROM public.hospital_memberships m
  JOIN public.hospitals h ON h.id = m.hospital_id
  WHERE m.hospital_id = _hospital_id AND m.user_id = auth.uid()
    AND m.status = 'active' AND h.status = 'active'
$$;

CREATE OR REPLACE FUNCTION public.has_hospital_role(_hospital_id UUID, _roles public.hospital_role[])
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(public.hospital_role_of(_hospital_id) = ANY(_roles), false)
$$;

CREATE OR REPLACE FUNCTION public.is_hospital_member(_hospital_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.hospital_role_of(_hospital_id) IS NOT NULL
$$;

CREATE OR REPLACE FUNCTION public.is_hospital_admin(_hospital_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.has_hospital_role(_hospital_id, ARRAY['hospital_admin']::public.hospital_role[])
$$;

-- Supervisor with a CURRENT (not expired, not revoked) assignment to an active department.
CREATE OR REPLACE FUNCTION public.supervises_department(_hospital_id UUID, _department_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT _department_id IS NOT NULL
    AND public.has_hospital_role(_hospital_id, ARRAY['supervisor']::public.hospital_role[])
    AND EXISTS (
      SELECT 1 FROM public.staff_assignments a
      JOIN public.hospital_memberships m ON m.id = a.membership_id
      JOIN public.departments d ON d.id = a.department_id
      WHERE a.hospital_id = _hospital_id AND a.department_id = _department_id
        AND m.user_id = auth.uid() AND a.status = 'active' AND d.status = 'active'
        AND a.valid_from <= now() AND (a.valid_until IS NULL OR a.valid_until > now())
    )
$$;

-- Supervisor on a shift of the department happening NOW (primary, coverage or APPROVED handover).
CREATE OR REPLACE FUNCTION public.has_current_shift_access(_hospital_id UUID, _department_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT _department_id IS NOT NULL
    AND public.has_hospital_role(_hospital_id, ARRAY['supervisor']::public.hospital_role[])
    AND EXISTS (
      SELECT 1 FROM public.shift_assignments sa
      JOIN public.shifts s ON s.id = sa.shift_id
      JOIN public.hospital_memberships m ON m.id = sa.membership_id
      WHERE sa.hospital_id = _hospital_id AND s.department_id = _department_id
        AND m.user_id = auth.uid() AND sa.status = 'active'
        AND s.status IN ('scheduled', 'in_progress')
        AND now() >= s.starts_at AND now() < s.ends_at
        AND (sa.kind <> 'handover' OR sa.approved_by IS NOT NULL)
    )
$$;

CREATE OR REPLACE FUNCTION public.has_active_consent(_nurse_id UUID, _purpose public.consent_purpose)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.consent_records c
    WHERE c.nurse_id = _nurse_id AND c.purpose = _purpose
      AND c.revoked_at IS NULL AND c.effective_from <= now()
  )
$$;

CREATE OR REPLACE FUNCTION public.is_nurse_self(_nurse_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.nurses n
    JOIN public.hospital_memberships m ON m.id = n.membership_id AND m.hospital_id = n.hospital_id
    JOIN public.hospitals h ON h.id = n.hospital_id
    WHERE n.id = _nurse_id AND m.user_id = auth.uid() AND m.role = 'nurse'
      AND m.status = 'active' AND h.status = 'active'
  )
$$;

-- Central resource policy (deny by default). Each action states only the attributes it needs.
CREATE OR REPLACE FUNCTION public.authorize_nurse_action(_nurse_id UUID, _action TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  n RECORD; self BOOLEAN; admin BOOLEAN; sup BOOLEAN; consented BOOLEAN;
BEGIN
  IF auth.uid() IS NULL OR _nurse_id IS NULL THEN RETURN false; END IF;
  SELECT id, hospital_id, department_id, is_active INTO n FROM public.nurses WHERE id = _nurse_id;
  IF NOT FOUND OR n.hospital_id IS NULL THEN RETURN false; END IF; -- unmapped legacy rows: quarantined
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
    ELSE false
  END;
END;
$$;

-- ───────────────────────────── Legacy functions: safely adapted ─────────────────────────────
-- Kept for compatibility; now tenant-aware. Global app_role no longer grants tenant data access.
CREATE OR REPLACE FUNCTION public.can_access_nurse(target_nurse_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.authorize_nurse_action(target_nurse_id, 'nurse.view_profile')
$$;

-- Signups get a profile only: no tenant role, no legacy supervisor role (restricted onboarding).
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.profiles (id, full_name, email)
  VALUES (NEW.id, COALESCE(NULLIF(NEW.raw_user_meta_data ->> 'full_name', ''), 'User'), NEW.email)
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.validate_nurse_supervisor()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.supervisor_id IS NOT NULL THEN
    IF NEW.hospital_id IS NULL THEN
      IF NOT public.has_role(NEW.supervisor_id, 'supervisor') THEN
        RAISE EXCEPTION 'Assigned user is not a supervisor';
      END IF;
    ELSIF NOT EXISTS (
      SELECT 1 FROM public.hospital_memberships m
      WHERE m.hospital_id = NEW.hospital_id AND m.user_id = NEW.supervisor_id
        AND m.role = 'supervisor' AND m.status = 'active'
    ) THEN
      RAISE EXCEPTION 'Assigned user is not an active supervisor of this hospital';
    END IF;
  END IF;
  IF NEW.membership_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.hospital_memberships m WHERE m.id = NEW.membership_id AND m.role = 'nurse'
  ) THEN
    RAISE EXCEPTION 'Linked membership is not a nurse membership';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.validate_manual_action()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.prediction_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.predictions p WHERE p.id = NEW.prediction_id AND p.nurse_id = NEW.nurse_id
  ) THEN
    RAISE EXCEPTION 'Prediction does not belong to this nurse';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.nurses n WHERE n.id = NEW.nurse_id AND n.is_active) THEN
    RAISE EXCEPTION 'Nurse is inactive';
  END IF;
  RETURN NEW;
END;
$$;

-- Supervisors in hospitals the caller administers (was: every user with the legacy role).
CREATE OR REPLACE FUNCTION public.list_supervisors()
RETURNS TABLE (id UUID, full_name TEXT, email TEXT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT DISTINCT p.id, p.full_name, p.email FROM public.profiles p
  JOIN public.hospital_memberships m ON m.user_id = p.id AND m.role = 'supervisor' AND m.status = 'active'
  WHERE public.is_hospital_admin(m.hospital_id)
  ORDER BY p.full_name
$$;

CREATE OR REPLACE FUNCTION public.list_hospital_supervisors(_hospital_id UUID)
RETURNS TABLE (id UUID, full_name TEXT, email TEXT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p.id, p.full_name, p.email FROM public.profiles p
  JOIN public.hospital_memberships m ON m.user_id = p.id AND m.hospital_id = _hospital_id
   AND m.role = 'supervisor' AND m.status = 'active'
  WHERE public.is_hospital_admin(_hospital_id)
  ORDER BY p.full_name
$$;

-- Names only for self or people sharing an active hospital with the caller (was: any user).
CREATE OR REPLACE FUNCTION public.profile_names(ids UUID[])
RETURNS TABLE (id UUID, full_name TEXT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p.id, p.full_name FROM public.profiles p
  WHERE p.id = ANY(ids) AND auth.uid() IS NOT NULL AND (
    p.id = auth.uid() OR EXISTS (
      SELECT 1 FROM public.hospital_memberships mine
      JOIN public.hospital_memberships theirs ON theirs.hospital_id = mine.hospital_id
      JOIN public.hospitals h ON h.id = mine.hospital_id
      WHERE mine.user_id = auth.uid() AND theirs.user_id = p.id
        AND mine.status = 'active' AND theirs.status <> 'revoked' AND h.status = 'active'
    )
  )
$$;

-- ───────────────────────────── Integrity triggers ─────────────────────────────
-- hospital_id is immutable once set; NULL→value only during an administrator legacy mapping.
CREATE OR REPLACE FUNCTION public.prevent_tenant_reassignment()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF OLD.hospital_id IS NOT NULL AND NEW.hospital_id IS DISTINCT FROM OLD.hospital_id THEN
    RAISE EXCEPTION 'Resource ownership cannot be changed' USING ERRCODE = '42501';
  END IF;
  IF OLD.hospital_id IS NULL AND NEW.hospital_id IS NOT NULL
     AND COALESCE(current_setting('nursecare.legacy_mapping', true), '') <> 'on' THEN
    RAISE EXCEPTION 'Legacy records can only be mapped by map_legacy_nurse()' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['nurses', 'sensor_readings', 'predictions', 'manual_actions', 'hospital_memberships',
    'departments', 'staff_assignments', 'shifts', 'shift_assignments', 'invitations', 'consent_records', 'hospital_policies']
  LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.prevent_tenant_reassignment()',
      t || '_tenant_immutable', t);
  END LOOP;
END $$;

-- Child rows inherit the nurse's hospital; nurse_id cannot be re-pointed.
CREATE OR REPLACE FUNCTION public.set_tenant_from_nurse()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE h UUID;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.nurse_id IS DISTINCT FROM OLD.nurse_id THEN
    RAISE EXCEPTION 'nurse_id cannot be changed' USING ERRCODE = '42501';
  END IF;
  SELECT hospital_id INTO h FROM public.nurses WHERE id = NEW.nurse_id;
  IF NEW.hospital_id IS NULL THEN
    NEW.hospital_id := h;
  ELSIF NEW.hospital_id IS DISTINCT FROM h THEN
    RAISE EXCEPTION 'Cross-tenant reference rejected' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sensor_readings_set_tenant BEFORE INSERT OR UPDATE ON public.sensor_readings
FOR EACH ROW EXECUTE FUNCTION public.set_tenant_from_nurse();
CREATE TRIGGER predictions_set_tenant BEFORE INSERT OR UPDATE ON public.predictions
FOR EACH ROW EXECUTE FUNCTION public.set_tenant_from_nurse();
CREATE TRIGGER manual_actions_set_tenant BEFORE INSERT OR UPDATE ON public.manual_actions
FOR EACH ROW EXECUTE FUNCTION public.set_tenant_from_nurse();
CREATE TRIGGER consent_records_set_tenant BEFORE INSERT OR UPDATE ON public.consent_records
FOR EACH ROW EXECUTE FUNCTION public.set_tenant_from_nurse();

-- Collection requires current monitoring consent. Applies to the service role too.
CREATE OR REPLACE FUNCTION public.require_monitoring_consent()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.has_active_consent(NEW.nurse_id, 'physiological_monitoring') THEN
    RAISE EXCEPTION 'No active monitoring consent for this nurse' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sensor_readings_require_consent BEFORE INSERT ON public.sensor_readings
FOR EACH ROW EXECUTE FUNCTION public.require_monitoring_consent();
CREATE TRIGGER predictions_require_consent BEFORE INSERT ON public.predictions
FOR EACH ROW EXECUTE FUNCTION public.require_monitoring_consent();

-- Assignments: only active members; shift handovers are approved by the inserting authority.
CREATE OR REPLACE FUNCTION public.validate_shift_assignment()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE recipient UUID;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT user_id INTO recipient FROM public.hospital_memberships
    WHERE id = NEW.membership_id AND status = 'active' AND role IN ('supervisor', 'nurse');
    IF recipient IS NULL THEN
      RAISE EXCEPTION 'Shift assignee must be an active supervisor or nurse membership';
    END IF;
    NEW.created_by := auth.uid();
    IF NEW.kind = 'handover' THEN
      IF auth.uid() IS NULL OR auth.uid() = recipient THEN
        NEW.approved_by := NULL; NEW.approved_at := NULL; -- service role or self: not approved
      ELSE
        NEW.approved_by := auth.uid(); NEW.approved_at := now();
      END IF;
    ELSE
      NEW.approved_by := NULL; NEW.approved_at := NULL;
    END IF;
  ELSIF NEW.approved_by IS DISTINCT FROM OLD.approved_by OR NEW.membership_id IS DISTINCT FROM OLD.membership_id
     OR NEW.shift_id IS DISTINCT FROM OLD.shift_id OR NEW.kind IS DISTINCT FROM OLD.kind THEN
    RAISE EXCEPTION 'Only the status of a shift assignment can change' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER shift_assignments_validate BEFORE INSERT OR UPDATE ON public.shift_assignments
FOR EACH ROW EXECUTE FUNCTION public.validate_shift_assignment();

CREATE OR REPLACE FUNCTION public.validate_staff_assignment()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.created_by := auth.uid();
    IF NOT EXISTS (SELECT 1 FROM public.hospital_memberships WHERE id = NEW.membership_id AND status = 'active') THEN
      RAISE EXCEPTION 'Assignee membership is not active';
    END IF;
  ELSIF NEW.membership_id IS DISTINCT FROM OLD.membership_id OR NEW.department_id IS DISTINCT FROM OLD.department_id
     OR NEW.valid_from IS DISTINCT FROM OLD.valid_from THEN
    RAISE EXCEPTION 'Create a new assignment instead of rewriting history' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER staff_assignments_validate BEFORE INSERT OR UPDATE ON public.staff_assignments
FOR EACH ROW EXECUTE FUNCTION public.validate_staff_assignment();

-- Policies are versioned and may never weaken mandatory protections.
CREATE OR REPLACE FUNCTION public.validate_hospital_policy()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  s JSONB := NEW.settings; k TEXT;
  allowed TEXT[] := ARRAY['timezone', 'default_shift_hours', 'handover_requires_approval', 'wearable_participation',
    'wearable_restricted_department_codes', 'support_escalation_minutes', 'raw_reading_retention_days',
    'summary_retention_days', 'supervisor_approval_required_for_coverage', 'require_monitoring_consent', 'audit_logging'];
BEGIN
  IF jsonb_typeof(s) <> 'object' THEN RAISE EXCEPTION 'settings must be an object'; END IF;
  FOR k IN SELECT jsonb_object_keys(s) LOOP
    IF NOT k = ANY(allowed) THEN RAISE EXCEPTION 'Unknown policy setting: %', k; END IF;
  END LOOP;
  -- Mandatory platform protections: may be stated, never disabled.
  IF s ? 'require_monitoring_consent' AND s -> 'require_monitoring_consent' <> 'true'::jsonb THEN
    RAISE EXCEPTION 'Monitoring consent is a mandatory platform protection';
  END IF;
  IF s ? 'audit_logging' AND s -> 'audit_logging' <> 'true'::jsonb THEN
    RAISE EXCEPTION 'Audit logging is a mandatory platform protection';
  END IF;
  IF s ? 'handover_requires_approval' AND s -> 'handover_requires_approval' <> 'true'::jsonb THEN
    RAISE EXCEPTION 'Handover approval is a mandatory platform protection';
  END IF;
  IF s ? 'timezone' AND NOT public.is_valid_timezone(s ->> 'timezone') THEN RAISE EXCEPTION 'Invalid timezone'; END IF;
  IF s ? 'default_shift_hours' AND NOT (jsonb_typeof(s -> 'default_shift_hours') = 'number' AND (s ->> 'default_shift_hours')::numeric BETWEEN 4 AND 24) THEN
    RAISE EXCEPTION 'default_shift_hours must be 4-24';
  END IF;
  IF s ? 'support_escalation_minutes' AND NOT (jsonb_typeof(s -> 'support_escalation_minutes') = 'number' AND (s ->> 'support_escalation_minutes')::numeric BETWEEN 5 AND 240) THEN
    RAISE EXCEPTION 'support_escalation_minutes must be 5-240';
  END IF;
  IF s ? 'raw_reading_retention_days' AND NOT (jsonb_typeof(s -> 'raw_reading_retention_days') = 'number' AND (s ->> 'raw_reading_retention_days')::numeric BETWEEN 1 AND 365) THEN
    RAISE EXCEPTION 'raw_reading_retention_days must be 1-365';
  END IF;
  IF s ? 'summary_retention_days' AND NOT (jsonb_typeof(s -> 'summary_retention_days') = 'number' AND (s ->> 'summary_retention_days')::numeric BETWEEN 30 AND 3650) THEN
    RAISE EXCEPTION 'summary_retention_days must be 30-3650';
  END IF;
  IF s ? 'wearable_participation' AND NOT (s ->> 'wearable_participation') IN ('voluntary', 'restricted_departments') THEN
    RAISE EXCEPTION 'wearable_participation must be voluntary or restricted_departments';
  END IF;
  IF s ? 'supervisor_approval_required_for_coverage' AND jsonb_typeof(s -> 'supervisor_approval_required_for_coverage') <> 'boolean' THEN
    RAISE EXCEPTION 'supervisor_approval_required_for_coverage must be boolean';
  END IF;
  IF s ? 'wearable_restricted_department_codes' AND jsonb_typeof(s -> 'wearable_restricted_department_codes') <> 'array' THEN
    RAISE EXCEPTION 'wearable_restricted_department_codes must be an array';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.hospital_id::text, 7311));
  NEW.version := COALESCE((SELECT max(version) FROM public.hospital_policies WHERE hospital_id = NEW.hospital_id), 0) + 1;
  NEW.created_by := auth.uid();
  NEW.created_at := now();
  RETURN NEW;
END;
$$;
CREATE TRIGGER hospital_policies_validate BEFORE INSERT ON public.hospital_policies
FOR EACH ROW EXECUTE FUNCTION public.validate_hospital_policy();

-- Audit triggers: only whitelisted, non-sensitive columns are copied into metadata.
CREATE TRIGGER audit_hospitals AFTER INSERT OR UPDATE ON public.hospitals
FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('status', 'slug');
CREATE TRIGGER audit_registration AFTER INSERT OR UPDATE ON public.hospital_registration_requests
FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('status', 'hospital_id');
CREATE TRIGGER audit_memberships AFTER INSERT OR UPDATE OR DELETE ON public.hospital_memberships
FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('user_id', 'role', 'status');
CREATE TRIGGER audit_departments AFTER INSERT OR UPDATE ON public.departments
FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('code', 'status');
CREATE TRIGGER audit_staff_assignments AFTER INSERT OR UPDATE ON public.staff_assignments
FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('membership_id', 'department_id', 'status', 'valid_until');
CREATE TRIGGER audit_shift_assignments AFTER INSERT OR UPDATE ON public.shift_assignments
FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('shift_id', 'membership_id', 'kind', 'status', 'approved_by');
CREATE TRIGGER audit_invitations AFTER INSERT OR UPDATE ON public.invitations
FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('invited_role', 'department_id', 'accepted_by');
CREATE TRIGGER audit_consent AFTER INSERT OR UPDATE ON public.consent_records
FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('nurse_id', 'purpose', 'consent_version');
CREATE TRIGGER audit_policies AFTER INSERT ON public.hospital_policies
FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('version');
CREATE TRIGGER audit_nurses AFTER INSERT OR UPDATE ON public.nurses
FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('department_id', 'is_active');
CREATE TRIGGER audit_manual_actions AFTER INSERT ON public.manual_actions
FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('nurse_id', 'action_type');
CREATE TRIGGER audit_platform_admins AFTER INSERT OR DELETE ON public.platform_admins
FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('user_id');

-- ───────────────────────────── Trusted RPCs ─────────────────────────────
CREATE OR REPLACE FUNCTION public.require_auth()
RETURNS UUID LANGUAGE plpgsql STABLE SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501'; END IF;
  RETURN auth.uid();
END;
$$;

CREATE OR REPLACE FUNCTION public.review_hospital_registration(_request_id UUID, _approve BOOLEAN, _reason TEXT)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE uid UUID := public.require_auth(); req RECORD; hid UUID;
BEGIN
  IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'Platform administrator required' USING ERRCODE = '42501'; END IF;
  SELECT * INTO req FROM public.hospital_registration_requests WHERE id = _request_id AND status = 'pending' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Request is not pending'; END IF;
  IF req.applicant_id = uid THEN RAISE EXCEPTION 'Reviewers cannot decide their own request' USING ERRCODE = '42501'; END IF;
  IF _approve THEN
    INSERT INTO public.hospitals (slug, name, code, address, timezone, status)
    VALUES (req.proposed_slug, req.hospital_name, req.proposed_code, req.address, req.timezone, 'active')
    RETURNING id INTO hid;
    INSERT INTO public.hospital_memberships (hospital_id, user_id, role, created_by)
    VALUES (hid, req.applicant_id, 'hospital_admin', uid);
  END IF;
  UPDATE public.hospital_registration_requests
  SET status = CASE WHEN _approve THEN 'approved' ELSE 'rejected' END::public.registration_status,
      reviewed_by = uid, reviewed_at = now(), review_reason = left(_reason, 1000), hospital_id = hid
  WHERE id = _request_id;
  RETURN hid;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_hospital_status(_hospital_id UUID, _status public.hospital_status)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.require_auth();
  IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'Platform administrator required' USING ERRCODE = '42501'; END IF;
  UPDATE public.hospitals SET status = _status WHERE id = _hospital_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Hospital not found'; END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_invitation(
  _hospital_id UUID, _email TEXT, _role public.hospital_role, _department_id UUID DEFAULT NULL, _ttl_hours INTEGER DEFAULT 72)
RETURNS TABLE (invitation_id UUID, token TEXT, expires_at TIMESTAMPTZ)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE uid UUID := public.require_auth(); tok TEXT; iid UUID; exp TIMESTAMPTZ;
BEGIN
  IF NOT (public.is_hospital_admin(_hospital_id)
          OR (_role = 'hospital_admin' AND public.is_platform_admin()
              AND EXISTS (SELECT 1 FROM public.hospitals WHERE id = _hospital_id AND status = 'active'))) THEN
    RAISE EXCEPTION 'Not allowed to invite to this hospital' USING ERRCODE = '42501';
  END IF;
  IF _ttl_hours IS NULL OR _ttl_hours NOT BETWEEN 1 AND 336 THEN RAISE EXCEPTION 'TTL must be 1-336 hours'; END IF;
  -- 244 bits from the server CSPRNG (gen_random_uuid uses pg_strong_random).
  tok := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  exp := now() + make_interval(hours => _ttl_hours);
  INSERT INTO public.invitations (hospital_id, email, invited_role, department_id, invited_by, token_hash, expires_at)
  VALUES (_hospital_id, lower(btrim(_email)), _role, _department_id, uid, sha256(convert_to(tok, 'UTF8')), exp)
  RETURNING id INTO iid;
  RETURN QUERY SELECT iid, tok, exp;
END;
$$;

CREATE OR REPLACE FUNCTION public.accept_invitation(_token TEXT)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE uid UUID := public.require_auth(); u RECORD; inv RECORD; mid UUID;
BEGIN
  SELECT email, email_confirmed_at INTO u FROM auth.users WHERE id = uid;
  IF u.email_confirmed_at IS NULL THEN RAISE EXCEPTION 'Verify your email address first' USING ERRCODE = '42501'; END IF;
  -- Single use: the conditional UPDATE consumes the invitation atomically.
  UPDATE public.invitations i SET accepted_at = now(), accepted_by = uid
  WHERE i.token_hash = sha256(convert_to(COALESCE(_token, ''), 'UTF8'))
    AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()
    AND i.email = lower(u.email)
    AND EXISTS (SELECT 1 FROM public.hospitals h WHERE h.id = i.hospital_id AND h.status = 'active')
  RETURNING i.* INTO inv;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation is invalid, expired, already used or addressed to someone else' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.hospital_memberships AS m (hospital_id, user_id, role, created_by)
  VALUES (inv.hospital_id, uid, inv.invited_role, inv.invited_by)
  ON CONFLICT (hospital_id, user_id) DO UPDATE
    SET role = EXCLUDED.role, status = 'active', revoked_at = NULL, joined_at = now(), created_by = EXCLUDED.created_by
    WHERE m.status = 'revoked'
  RETURNING m.id INTO mid;
  IF mid IS NULL THEN RAISE EXCEPTION 'You already have a membership in this hospital'; END IF;
  IF inv.department_id IS NOT NULL THEN
    INSERT INTO public.staff_assignments (hospital_id, membership_id, department_id) VALUES (inv.hospital_id, mid, inv.department_id);
  END IF;
  RETURN mid;
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_invitation(_invitation_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE uid UUID := public.require_auth();
BEGIN
  UPDATE public.invitations SET revoked_at = now(), revoked_by = uid
  WHERE id = _invitation_id AND accepted_at IS NULL AND revoked_at IS NULL AND public.is_hospital_admin(hospital_id);
  IF NOT FOUND THEN RAISE EXCEPTION 'Invitation not found or not revocable' USING ERRCODE = '42501'; END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.update_membership(
  _membership_id UUID, _role public.hospital_role DEFAULT NULL, _status public.membership_status DEFAULT NULL)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE uid UUID := public.require_auth(); m RECORD;
BEGIN
  SELECT * INTO m FROM public.hospital_memberships WHERE id = _membership_id FOR UPDATE;
  IF NOT FOUND OR NOT public.is_hospital_admin(m.hospital_id) THEN
    RAISE EXCEPTION 'Hospital administrator required' USING ERRCODE = '42501';
  END IF;
  IF m.user_id = uid THEN RAISE EXCEPTION 'You cannot change your own membership' USING ERRCODE = '42501'; END IF;
  IF m.status = 'revoked' THEN RAISE EXCEPTION 'Revoked memberships are re-granted by invitation only'; END IF;
  UPDATE public.hospital_memberships
  SET role = COALESCE(_role, role),
      status = COALESCE(_status, status),
      revoked_at = CASE WHEN _status = 'revoked' THEN now() ELSE revoked_at END
  WHERE id = _membership_id;
  IF _status = 'revoked' THEN
    UPDATE public.staff_assignments SET status = 'revoked', revoked_at = now() WHERE membership_id = _membership_id AND status = 'active';
    UPDATE public.shift_assignments SET status = 'revoked', revoked_at = now() WHERE membership_id = _membership_id AND status = 'active';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.grant_consent(_nurse_id UUID, _purpose public.consent_purpose, _version TEXT)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE uid UUID := public.require_auth(); cid UUID;
BEGIN
  IF NOT public.is_nurse_self(_nurse_id) THEN
    RAISE EXCEPTION 'Only the nurse can grant their own consent' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.consent_records (nurse_id, purpose, consent_version, granted_by)
  VALUES (_nurse_id, _purpose, _version, uid) RETURNING id INTO cid;
  RETURN cid;
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_consent(_nurse_id UUID, _purpose public.consent_purpose)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE uid UUID := public.require_auth();
BEGIN
  IF NOT public.is_nurse_self(_nurse_id) THEN
    RAISE EXCEPTION 'Only the nurse can withdraw their own consent' USING ERRCODE = '42501';
  END IF;
  UPDATE public.consent_records SET revoked_at = now(), revoked_by = uid
  WHERE nurse_id = _nurse_id AND purpose = _purpose AND revoked_at IS NULL;
END;
$$;

-- Everything the client needs to build its organization context, for the caller only.
CREATE OR REPLACE FUNCTION public.my_context()
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'user_id', auth.uid(),
    'is_platform_admin', public.is_platform_admin(),
    'email_verified', public.current_user_email_verified(),
    'memberships', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'membership_id', m.id, 'hospital_id', h.id, 'hospital_slug', h.slug, 'hospital_name', h.name,
        'hospital_status', h.status, 'timezone', h.timezone, 'role', m.role,
        'departments', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('id', d.id, 'code', d.code, 'name', d.name) ORDER BY d.code)
          FROM public.departments d
          WHERE d.hospital_id = h.id AND d.status = 'active' AND (
            m.role = 'hospital_admin' OR EXISTS (
              SELECT 1 FROM public.staff_assignments a
              WHERE a.membership_id = m.id AND a.department_id = d.id AND a.status = 'active'
                AND a.valid_from <= now() AND (a.valid_until IS NULL OR a.valid_until > now())))
        ), '[]'::jsonb)
      ) ORDER BY h.name)
      FROM public.hospital_memberships m JOIN public.hospitals h ON h.id = m.hospital_id
      WHERE m.user_id = auth.uid() AND m.status = 'active'
    ), '[]'::jsonb)
  )
  WHERE auth.uid() IS NOT NULL
$$;

-- ───────────────────────────── Legacy mapping (platform admin only) ─────────────────────────────
CREATE OR REPLACE FUNCTION public.legacy_unmapped_summary()
RETURNS TABLE (resource_type TEXT, unmapped_count BIGINT)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'Platform administrator required' USING ERRCODE = '42501'; END IF;
  RETURN QUERY
    SELECT 'nurses', count(*) FROM public.nurses WHERE hospital_id IS NULL
    UNION ALL SELECT 'sensor_readings', count(*) FROM public.sensor_readings WHERE hospital_id IS NULL
    UNION ALL SELECT 'predictions', count(*) FROM public.predictions WHERE hospital_id IS NULL
    UNION ALL SELECT 'manual_actions', count(*) FROM public.manual_actions WHERE hospital_id IS NULL;
END;
$$;

-- Explicit, audited ownership assignment for one legacy nurse and all of their child rows.
CREATE OR REPLACE FUNCTION public.map_legacy_nurse(_nurse_id UUID, _hospital_id UUID, _department_id UUID DEFAULT NULL)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.require_auth();
  IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'Platform administrator required' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.nurses WHERE id = _nurse_id AND hospital_id IS NULL) THEN
    RAISE EXCEPTION 'Nurse is not an unmapped legacy record';
  END IF;
  PERFORM set_config('nursecare.legacy_mapping', 'on', true);
  -- Legacy supervisor links are not carried over: they were global, not hospital-scoped.
  UPDATE public.nurses SET hospital_id = _hospital_id, department_id = _department_id, supervisor_id = NULL WHERE id = _nurse_id;
  UPDATE public.sensor_readings SET hospital_id = _hospital_id WHERE nurse_id = _nurse_id AND hospital_id IS NULL;
  UPDATE public.predictions SET hospital_id = _hospital_id WHERE nurse_id = _nurse_id AND hospital_id IS NULL;
  UPDATE public.manual_actions SET hospital_id = _hospital_id WHERE nurse_id = _nurse_id AND hospital_id IS NULL;
  PERFORM set_config('nursecare.legacy_mapping', 'off', true);
END;
$$;

-- ───────────────────────────── Grants ─────────────────────────────
-- Supabase grants new public objects to anon/authenticated by default: start from nothing.
REVOKE ALL ON public.platform_admins, public.hospitals, public.hospital_registration_requests,
  public.hospital_memberships, public.departments, public.staff_assignments, public.shifts,
  public.shift_assignments, public.invitations, public.consent_records, public.hospital_policies,
  public.audit_logs FROM PUBLIC, anon, authenticated;
-- Existing tables: Supabase default privileges also granted DELETE/TRUNCATE/INSERT beyond what 0000
-- intended (RLS blocked them). Reset to exactly the intended browser grants.
REVOKE ALL ON public.profiles, public.user_roles, public.nurses, public.sensor_readings,
  public.predictions, public.manual_actions FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE ON public.profiles TO authenticated;
GRANT SELECT ON public.user_roles, public.sensor_readings, public.predictions TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.nurses TO authenticated;
GRANT SELECT, INSERT ON public.manual_actions TO authenticated;

GRANT SELECT ON public.hospitals, public.hospital_registration_requests, public.hospital_memberships,
  public.departments, public.staff_assignments, public.shifts, public.shift_assignments,
  public.invitations, public.consent_records, public.hospital_policies, public.audit_logs TO authenticated;
GRANT UPDATE (name, address, timezone) ON public.hospitals TO authenticated;
GRANT INSERT (hospital_name, proposed_slug, proposed_code, address, timezone, official_contact_name,
  official_contact_email, official_contact_phone) ON public.hospital_registration_requests TO authenticated;
GRANT INSERT (hospital_id, code, name, department_type, status, parent_department_id),
  UPDATE (name, department_type, status, parent_department_id) ON public.departments TO authenticated;
GRANT INSERT (hospital_id, membership_id, department_id, valid_from, valid_until),
  UPDATE (valid_until, status, revoked_at) ON public.staff_assignments TO authenticated;
GRANT INSERT (hospital_id, department_id, name, starts_at, ends_at, status),
  UPDATE (name, starts_at, ends_at, status) ON public.shifts TO authenticated;
GRANT INSERT (hospital_id, shift_id, membership_id, kind, handover_from_membership_id),
  UPDATE (status, revoked_at) ON public.shift_assignments TO authenticated;
GRANT INSERT (hospital_id, settings) ON public.hospital_policies TO authenticated;
-- nurses: table INSERT/UPDATE stays granted (0000); ownership columns are guarded by RLS + triggers.
GRANT ALL ON public.platform_admins, public.hospitals, public.hospital_registration_requests,
  public.hospital_memberships, public.departments, public.staff_assignments, public.shifts,
  public.shift_assignments, public.invitations, public.consent_records, public.hospital_policies TO service_role;
GRANT SELECT, INSERT ON public.audit_logs TO service_role;

-- ───────────────────────────── Row-Level Security ─────────────────────────────
ALTER TABLE public.platform_admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hospitals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hospital_registration_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hospital_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shifts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shift_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.consent_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hospital_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

CREATE POLICY hospitals_select ON public.hospitals FOR SELECT TO authenticated
USING (public.is_hospital_member(id) OR public.is_platform_admin()
  OR EXISTS (SELECT 1 FROM public.hospital_memberships m WHERE m.hospital_id = hospitals.id AND m.user_id = auth.uid() AND m.status = 'active'));
CREATE POLICY hospitals_admin_update ON public.hospitals FOR UPDATE TO authenticated
USING (public.is_hospital_admin(id)) WITH CHECK (public.is_hospital_admin(id));

CREATE POLICY registration_select ON public.hospital_registration_requests FOR SELECT TO authenticated
USING (applicant_id = auth.uid() OR public.is_platform_admin());
CREATE POLICY registration_insert ON public.hospital_registration_requests FOR INSERT TO authenticated
WITH CHECK (applicant_id = auth.uid() AND status = 'pending' AND public.current_user_email_verified());

CREATE POLICY memberships_select ON public.hospital_memberships FOR SELECT TO authenticated
USING (user_id = auth.uid() OR public.is_hospital_admin(hospital_id));

CREATE POLICY departments_select ON public.departments FOR SELECT TO authenticated
USING (public.is_hospital_member(hospital_id));
CREATE POLICY departments_admin_insert ON public.departments FOR INSERT TO authenticated
WITH CHECK (public.is_hospital_admin(hospital_id));
CREATE POLICY departments_admin_update ON public.departments FOR UPDATE TO authenticated
USING (public.is_hospital_admin(hospital_id)) WITH CHECK (public.is_hospital_admin(hospital_id));

CREATE POLICY staff_assignments_select ON public.staff_assignments FOR SELECT TO authenticated
USING (public.is_hospital_admin(hospital_id) OR EXISTS (
  SELECT 1 FROM public.hospital_memberships m WHERE m.id = membership_id AND m.user_id = auth.uid()));
CREATE POLICY staff_assignments_admin_insert ON public.staff_assignments FOR INSERT TO authenticated
WITH CHECK (public.is_hospital_admin(hospital_id));
CREATE POLICY staff_assignments_admin_update ON public.staff_assignments FOR UPDATE TO authenticated
USING (public.is_hospital_admin(hospital_id)) WITH CHECK (public.is_hospital_admin(hospital_id));

CREATE OR REPLACE FUNCTION public.shift_department(_shift_id UUID)
RETURNS UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT department_id FROM public.shifts WHERE id = _shift_id
$$;

CREATE POLICY shifts_select ON public.shifts FOR SELECT TO authenticated
USING (public.is_hospital_admin(hospital_id) OR public.supervises_department(hospital_id, department_id)
  OR EXISTS (SELECT 1 FROM public.shift_assignments sa JOIN public.hospital_memberships m ON m.id = sa.membership_id
             WHERE sa.shift_id = shifts.id AND m.user_id = auth.uid() AND m.status = 'active'));
CREATE POLICY shifts_write ON public.shifts FOR INSERT TO authenticated
WITH CHECK (public.is_hospital_admin(hospital_id) OR public.supervises_department(hospital_id, department_id));
CREATE POLICY shifts_update ON public.shifts FOR UPDATE TO authenticated
USING (public.is_hospital_admin(hospital_id) OR public.supervises_department(hospital_id, department_id))
WITH CHECK (public.is_hospital_admin(hospital_id) OR public.supervises_department(hospital_id, department_id));

CREATE POLICY shift_assignments_select ON public.shift_assignments FOR SELECT TO authenticated
USING (public.is_hospital_admin(hospital_id)
  OR public.supervises_department(hospital_id, public.shift_department(shift_id))
  OR EXISTS (SELECT 1 FROM public.hospital_memberships m WHERE m.id = membership_id AND m.user_id = auth.uid()));
CREATE POLICY shift_assignments_insert ON public.shift_assignments FOR INSERT TO authenticated
WITH CHECK (public.is_hospital_admin(hospital_id)
  OR public.supervises_department(hospital_id, public.shift_department(shift_id)));
CREATE POLICY shift_assignments_update ON public.shift_assignments FOR UPDATE TO authenticated
USING (public.is_hospital_admin(hospital_id) OR public.supervises_department(hospital_id, public.shift_department(shift_id)))
WITH CHECK (public.is_hospital_admin(hospital_id) OR public.supervises_department(hospital_id, public.shift_department(shift_id)));

CREATE POLICY invitations_select ON public.invitations FOR SELECT TO authenticated
USING (public.is_hospital_admin(hospital_id));
-- token_hash never leaves the database for browser roles.
REVOKE SELECT ON public.invitations FROM authenticated;
GRANT SELECT (id, hospital_id, email, invited_role, department_id, invited_by, created_at, expires_at,
  accepted_at, accepted_by, revoked_at, revoked_by) ON public.invitations TO authenticated;

CREATE POLICY consent_select ON public.consent_records FOR SELECT TO authenticated
USING (public.is_nurse_self(nurse_id) OR public.authorize_nurse_action(nurse_id, 'nurse.view_profile'));

CREATE POLICY policies_select ON public.hospital_policies FOR SELECT TO authenticated
USING (public.is_hospital_member(hospital_id));
CREATE POLICY policies_admin_insert ON public.hospital_policies FOR INSERT TO authenticated
WITH CHECK (public.is_hospital_admin(hospital_id));

CREATE POLICY audit_select ON public.audit_logs FOR SELECT TO authenticated
USING ((hospital_id IS NOT NULL AND public.is_hospital_admin(hospital_id)) OR public.is_platform_admin());

-- Existing tables: replace legacy global-role policies (no permissive bypass remains).
DROP POLICY IF EXISTS nurses_select ON public.nurses;
DROP POLICY IF EXISTS nurses_admin_insert ON public.nurses;
DROP POLICY IF EXISTS nurses_admin_update ON public.nurses;
DROP POLICY IF EXISTS sensor_select ON public.sensor_readings;
DROP POLICY IF EXISTS predictions_select ON public.predictions;
DROP POLICY IF EXISTS actions_select ON public.manual_actions;
DROP POLICY IF EXISTS actions_insert ON public.manual_actions;

CREATE POLICY nurses_select ON public.nurses FOR SELECT TO authenticated
USING (hospital_id IS NOT NULL AND (public.is_hospital_admin(hospital_id) OR public.authorize_nurse_action(id, 'nurse.view_profile')));
CREATE POLICY nurses_admin_insert ON public.nurses FOR INSERT TO authenticated
WITH CHECK (hospital_id IS NOT NULL AND public.is_hospital_admin(hospital_id));
CREATE POLICY nurses_admin_update ON public.nurses FOR UPDATE TO authenticated
USING (hospital_id IS NOT NULL AND public.is_hospital_admin(hospital_id))
WITH CHECK (hospital_id IS NOT NULL AND public.is_hospital_admin(hospital_id));

-- Raw physiological readings: the nurse only. Supervisors use predictions (summaries).
CREATE POLICY sensor_select ON public.sensor_readings FOR SELECT TO authenticated
USING (hospital_id IS NOT NULL AND public.authorize_nurse_action(nurse_id, 'nurse.view_raw_readings'));
CREATE POLICY predictions_select ON public.predictions FOR SELECT TO authenticated
USING (hospital_id IS NOT NULL AND public.authorize_nurse_action(nurse_id, 'nurse.view_summary'));
CREATE POLICY actions_select ON public.manual_actions FOR SELECT TO authenticated
USING (hospital_id IS NOT NULL AND public.authorize_nurse_action(nurse_id, 'nurse.view_actions'));
CREATE POLICY actions_insert ON public.manual_actions FOR INSERT TO authenticated
WITH CHECK (created_by = auth.uid() AND public.authorize_nurse_action(nurse_id, 'nurse.record_action'));

-- ───────────────────────────── Function execution rights ─────────────────────────────
DO $$
DECLARE f TEXT;
BEGIN
  -- Internal (trigger / helper-only) functions: nobody calls them directly.
  FOREACH f IN ARRAY ARRAY[
    'public.touch_updated_at()', 'public.audit_logs_immutable()', 'public.audit_row_change()',
    'public.prevent_tenant_reassignment()', 'public.set_tenant_from_nurse()', 'public.require_monitoring_consent()',
    'public.validate_shift_assignment()', 'public.validate_staff_assignment()', 'public.validate_hospital_policy()',
    'public.handle_new_user()', 'public.validate_nurse_supervisor()', 'public.validate_manual_action()',
    'public.sanitize_audit_metadata(jsonb)']
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
  -- Caller-scoped helpers and RPCs: signed-in users only; each checks authorization itself.
  FOREACH f IN ARRAY ARRAY[
    'public.is_valid_timezone(text)', 'public.is_platform_admin()', 'public.current_user_email_verified()',
    'public.hospital_role_of(uuid)', 'public.has_hospital_role(uuid, public.hospital_role[])',
    'public.is_hospital_member(uuid)', 'public.is_hospital_admin(uuid)', 'public.supervises_department(uuid, uuid)',
    'public.has_current_shift_access(uuid, uuid)', 'public.has_active_consent(uuid, public.consent_purpose)',
    'public.is_nurse_self(uuid)', 'public.authorize_nurse_action(uuid, text)', 'public.can_access_nurse(uuid)',
    'public.list_supervisors()', 'public.list_hospital_supervisors(uuid)', 'public.profile_names(uuid[])',
    'public.require_auth()', 'public.shift_department(uuid)',
    'public.review_hospital_registration(uuid, boolean, text)', 'public.set_hospital_status(uuid, public.hospital_status)',
    'public.create_invitation(uuid, text, public.hospital_role, uuid, integer)', 'public.accept_invitation(text)',
    'public.revoke_invitation(uuid)', 'public.update_membership(uuid, public.hospital_role, public.membership_status)',
    'public.grant_consent(uuid, public.consent_purpose, text)', 'public.revoke_consent(uuid, public.consent_purpose)',
    'public.my_context()', 'public.legacy_unmapped_summary()', 'public.map_legacy_nurse(uuid, uuid, uuid)']
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
  END LOOP;
  -- has_role stays (legacy user_roles policy) but anonymous callers do not need it.
  REVOKE EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) FROM PUBLIC, anon;
  GRANT EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) TO authenticated, service_role;
END $$;
