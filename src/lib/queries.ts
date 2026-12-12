import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { ActionType, StressLevel } from "./store";
import { useStore } from "./store";
import { canQueryData, orgScopeKey } from "./org-context";
import { untypedRpc } from "./rpc";
import type { SimulatedBandLink } from "./simulated-bands";

export interface Nurse {
  id: string;
  nurse_code: string;
  full_name: string;
  ward: string | null;
  supervisor_id: string | null;
  device_code: string | null;
  is_active: boolean;
}

export interface Prediction {
  id: string;
  nurse_id: string;
  stress_level: StressLevel;
  confidence: number | null;
  model_version: string | null;
  api_status: string;
  created_at: string;
}

export const FALLBACK_NURSES: Nurse[] = [
  { id: "nurse-001", nurse_code: "N-001", full_name: "Demo Nurse Ayesha", ward: "ICU", supervisor_id: "demo-supervisor-01", device_code: "GALAXY-W4-01", is_active: true },
  { id: "nurse-002", nurse_code: "N-002", full_name: "Demo Nurse Rahim", ward: "Emergency", supervisor_id: "demo-supervisor-01", device_code: "GALAXY-W4-02", is_active: true },
  { id: "nurse-003", nurse_code: "N-003", full_name: "Demo Nurse Fatema", ward: "Pediatrics", supervisor_id: "demo-supervisor-01", device_code: "GALAXY-W4-03", is_active: true },
  { id: "nurse-004", nurse_code: "N-004", full_name: "Demo Nurse Karim", ward: "Surgery", supervisor_id: "demo-supervisor-01", device_code: "GALAXY-W4-04", is_active: true },
  { id: "nurse-005", nurse_code: "N-005", full_name: "Demo Nurse Salma", ward: "General", supervisor_id: "demo-supervisor-01", device_code: "GALAXY-W4-05", is_active: true },
];

export const FALLBACK_PREDICTIONS: Prediction[] = [
  { id: "pred-001", nurse_id: "nurse-001", stress_level: "high", confidence: 0.89, model_version: "v1.2-classical", api_status: "ok", created_at: new Date(Date.now() - 4 * 60 * 1000).toISOString() },
  { id: "pred-002", nurse_id: "nurse-002", stress_level: "normal", confidence: 0.94, model_version: "v1.2-classical", api_status: "ok", created_at: new Date(Date.now() - 2 * 60 * 1000).toISOString() },
  { id: "pred-003", nurse_id: "nurse-003", stress_level: "normal", confidence: 0.91, model_version: "v1.2-classical", api_status: "ok", created_at: new Date(Date.now() - 7 * 60 * 1000).toISOString() },
  { id: "pred-004", nurse_id: "nurse-004", stress_level: "moderate", confidence: 0.78, model_version: "v1.2-classical", api_status: "ok", created_at: new Date(Date.now() - 11 * 60 * 1000).toISOString() },
  { id: "pred-005", nurse_id: "nurse-005", stress_level: "normal", confidence: 0.88, model_version: "v1.2-classical", api_status: "ok", created_at: new Date(Date.now() - 9 * 60 * 1000).toISOString() },
];

const DEMO_SUPERVISORS = [
  { id: "demo-supervisor-01", full_name: "Dr. Anika Rahman (Lead)", email: "supervisor@wecare.hospital" },
  { id: "demo-supervisor-02", full_name: "Dr. Tariq Hasan", email: "tariq@wecare.hospital" },
];

const DEMO_ACTIONS = [
  {
    id: "act-01",
    nurse_id: "nurse-001",
    prediction_id: "pred-001",
    action_type: "checked",
    note: "Spoke with Nurse Ayesha. Confirmed fatigue during ICU shift, break coverage arranged.",
    created_by: "demo-supervisor-01",
    created_at: new Date(Date.now() - 25 * 60 * 1000).toISOString(),
  },
  {
    id: "act-02",
    nurse_id: "nurse-004",
    prediction_id: "pred-004",
    action_type: "recommend_rest",
    note: "Recommended 20-minute rest after continuous surgical assistance.",
    created_by: "demo-supervisor-01",
    created_at: new Date(Date.now() - 65 * 60 * 1000).toISOString(),
  },
];

/**
 * Shared scope for every data query: account + demo flag + active hospital in the key, the hospital
 * filter for requests, and whether data may be requested at all. Fictional records are used ONLY in
 * the demo workspace; signed-in users get real (possibly empty) results or a real error.
 */
export function useDataScope() {
  const { user, isDemoMode, org } = useStore();
  const hospitalId = !isDemoMode && org.status === "ready" ? org.activeHospitalId : null;
  return {
    key: orgScopeKey(user?.id, isDemoMode, org),
    enabled: !!user && canQueryData(isDemoMode, org),
    isDemo: isDemoMode,
    hospitalId,
    role: org.activeRole,
  };
}

// Columns added by migration 0001 are not in the generated types yet, so filter by name.
type Filterable<T> = { filter: (column: string, operator: string, value: unknown) => T };
function scoped<T extends Filterable<T>>(query: T, hospitalId: string | null): T {
  return hospitalId ? query.filter("hospital_id", "eq", hospitalId) : query;
}

export function useNurses() {
  const scope = useDataScope();
  return useQuery({
    queryKey: [...scope.key, "nurses"],
    enabled: scope.enabled,
    queryFn: async () => {
      if (scope.isDemo) return FALLBACK_NURSES;
      const { data, error } = await scoped(supabase.from("nurses").select("*"), scope.hospitalId).order("nurse_code");
      if (error) throw new Error("Could not load nurses.");
      return (data ?? []) as Nurse[];
    },
  });
}

/** Latest prediction per nurse (RLS limits rows to accessible nurses). */
export function useLatestPredictions() {
  const scope = useDataScope();
  return useQuery({
    queryKey: [...scope.key, "latest-predictions"],
    enabled: scope.enabled,
    queryFn: async () => {
      const map = new Map<string, Prediction>();
      if (scope.isDemo) {
        for (const p of FALLBACK_PREDICTIONS) map.set(p.nurse_id, p);
        return map;
      }
      const { data, error } = await scoped(supabase.from("predictions").select("*"), scope.hospitalId)
        .order("created_at", { ascending: false })
        .limit(1000);
      if (error) throw new Error("Could not load predictions.");
      for (const p of (data ?? []) as Prediction[]) {
        if (!map.has(p.nurse_id)) map.set(p.nurse_id, p);
      }
      return map;
    },
  });
}

/** Recent predictions across all accessible nurses, newest first (RLS limits rows). */
export function useAllPredictions() {
  const scope = useDataScope();
  return useQuery({
    queryKey: [...scope.key, "all-predictions"],
    enabled: scope.enabled,
    queryFn: async () => {
      if (scope.isDemo) return FALLBACK_PREDICTIONS;
      const { data, error } = await scoped(supabase.from("predictions").select("*"), scope.hospitalId)
        .order("created_at", { ascending: false })
        .limit(500);
      if (error) throw new Error("Could not load predictions.");
      return (data ?? []) as Prediction[];
    },
  });
}

export function useSupervisors() {
  const { user } = useStore();
  const scope = useDataScope();
  return useQuery({
    queryKey: [...scope.key, "supervisors"],
    enabled: scope.enabled && (scope.isDemo || user?.role === "admin"),
    queryFn: async (): Promise<{ id: string; full_name: string; email: string }[]> => {
      if (scope.isDemo) return DEMO_SUPERVISORS;
      const { data, error } = scope.hospitalId
        ? await untypedRpc("list_hospital_supervisors", { _hospital_id: scope.hospitalId })
        : await untypedRpc("list_supervisors");
      if (error) throw new Error("Could not load supervisors.");
      return (Array.isArray(data) ? data : []) as { id: string; full_name: string; email: string }[];
    },
  });
}

export function useProfileNames(ids: (string | null)[]) {
  const scope = useDataScope();
  const unique = [...new Set(ids.filter((x): x is string => !!x))].sort();
  return useQuery({
    queryKey: [...scope.key, "profile-names", unique],
    enabled: scope.enabled && unique.length > 0,
    queryFn: async () => {
      const map = new Map<string, string>();
      if (scope.isDemo) {
        for (const s of DEMO_SUPERVISORS) map.set(s.id, s.full_name);
        return map;
      }
      const { data, error } = await supabase.rpc("profile_names", { ids: unique });
      if (error) throw new Error("Could not load names.");
      data?.forEach((p) => map.set(p.id, p.full_name));
      return map;
    },
  });
}

export function useNurseDetail(id: string) {
  const scope = useDataScope();
  return useQuery({
    queryKey: [...scope.key, "nurse", id],
    enabled: scope.enabled,
    queryFn: async () => {
      if (!scope.isDemo) {
        const [n, r, p] = await Promise.all([
          scoped(supabase.from("nurses").select("*"), scope.hospitalId).eq("id", id).maybeSingle(),
          supabase.from("sensor_readings").select("*").eq("nurse_id", id).order("recorded_at", { ascending: false }).limit(1),
          supabase.from("predictions").select("*").eq("nurse_id", id).order("created_at", { ascending: false }).limit(20),
        ]);
        if (n.error) throw new Error("Could not load nurse.");
        if (!n.data) return null;
        // Raw readings are visible only to the nurse themself (RLS); supervisors get none.
        return { nurse: n.data as Nurse, reading: r.data?.[0] ?? null, predictions: (p.data ?? []) as Prediction[] };
      }

      const foundNurse = FALLBACK_NURSES.find((n) => n.id === id || n.nurse_code === id) ;
      if (!foundNurse) return null;
      const foundPred = FALLBACK_PREDICTIONS.find((p) => p.nurse_id === foundNurse.id);
      return {
        nurse: foundNurse,
        reading: {
          id: "read-01",
          nurse_id: foundNurse.id,
          heart_rate: 76.5,
          temperature: 36.6,
          accel_x: 0.04,
          accel_y: 0.12,
          accel_z: 0.98,
          eda: 4.2,
          recorded_at: new Date(Date.now() - 3 * 60 * 1000).toISOString(),
          received_at: new Date(Date.now() - 3 * 60 * 1000).toISOString(),
          source: "smartwatch_replay",
        },
        predictions: foundPred ? [foundPred] : [],
      };
    },
  });
}

export const DEMO_READ_ONLY_MESSAGE = "Demo mode is read-only. Sign in to save changes.";

export function useSaveNurse() {
  const qc = useQueryClient();
  const scope = useDataScope();
  return useMutation({
    mutationFn: async (n: Partial<Nurse> & { nurse_code: string; full_name: string }) => {
      if (scope.isDemo) throw new Error(DEMO_READ_ONLY_MESSAGE);
      if (scope.hospitalId && scope.role !== "hospital_admin") throw new Error("Only hospital administrators can edit nurses.");
      const payload = {
        nurse_code: n.nurse_code.trim(),
        full_name: n.full_name.trim(),
        ward: n.ward ?? null,
        supervisor_id: n.supervisor_id ?? null,
        device_code: n.device_code?.trim() || null,
        is_active: n.is_active ?? true,
      };
      // New nurses belong to the active hospital; ownership of existing rows is never sent.
      const insertPayload = (scope.hospitalId ? { ...payload, hospital_id: scope.hospitalId } : payload) as typeof payload;
      const { error } = n.id
        ? await supabase.from("nurses").update(payload).eq("id", n.id)
        : await supabase.from("nurses").insert(insertPayload);
      if (error) {
        throw new Error(error.code === "23505" ? "That Nurse ID already exists in this hospital." : "Could not save nurse.");
      }
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: scope.key }),
  });
}

export function useActions() {
  const scope = useDataScope();
  return useQuery({
    queryKey: [...scope.key, "actions"],
    enabled: scope.enabled,
    queryFn: async () => {
      if (scope.isDemo) return DEMO_ACTIONS;
      const { data, error } = await scoped(supabase.from("manual_actions").select("*"), scope.hospitalId)
        .order("created_at", { ascending: false })
        .limit(200);
      if (error) throw new Error("Could not load actions.");
      return data ?? [];
    },
  });
}

export function useNurseActions(nurseId: string) {
  const scope = useDataScope();
  return useQuery({
    queryKey: [...scope.key, "actions", "nurse", nurseId],
    enabled: scope.enabled,
    queryFn: async () => {
      if (scope.isDemo) return DEMO_ACTIONS.filter((a) => a.nurse_id === nurseId);
      const { data, error } = await supabase.from("manual_actions").select("*").eq("nurse_id", nurseId).order("created_at", { ascending: false }).limit(100);
      if (error) throw new Error("Could not load actions.");
      return data ?? [];
    },
  });
}

export function useAddAction() {
  const qc = useQueryClient();
  const { user } = useStore();
  const scope = useDataScope();
  return useMutation({
    mutationFn: async (a: { nurse_id: string; prediction_id: string | null; action_type: ActionType; note: string }) => {
      if (!user) throw new Error("Not signed in");
      if (scope.isDemo) throw new Error(DEMO_READ_ONLY_MESSAGE);
      // hospital_id is derived from the nurse by the database; the client never chooses ownership.
      const { error } = await supabase.from("manual_actions").insert({ ...a, note: a.note || null, created_by: user.id });
      if (error) throw new Error("Could not save action.");
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: scope.key }),
  });
}


/** Read-only real telemetry for the overview. No synthetic fallback. */
export function useOverviewReadings(ids: string[]) {
  const scope = useDataScope();
  const unique = [...new Set(ids)].sort();
  return useQuery({
    queryKey: [...scope.key, "overview-readings", unique],
    enabled: scope.enabled && !scope.isDemo && unique.length > 0,
    refetchInterval: 30_000,
    queryFn: async () => {
      const pairs = await Promise.all(unique.map(async (id) => {
        const { data, error } = await supabase.from("sensor_readings").select("*").eq("nurse_id", id).order("recorded_at", { ascending: false }).limit(12);
        if (error) throw error;
        return [id, data ?? []] as const;
      }));
      return new Map(pairs);
    },
  });
}

export interface SentNotification {
  id: string;
  nurse_id: string;
  subject: string;
  priority: string;
  requires_ack: boolean;
  created_at: string;
  read_at: string | null;
  response: string | null;
  acknowledged_at: string | null;
}

/** Messages sent in the active hospital (own sends; admins see all) with the nurses' replies. Live only. */
export function useSentNotifications() {
  const scope = useDataScope();
  return useQuery({
    queryKey: [...scope.key, "sent-notifications"],
    enabled: scope.enabled && !scope.isDemo && !!scope.hospitalId,
    refetchInterval: 15_000,
    queryFn: async () => {
      // Table added by migration 0002; not in the generated types yet.
      const from = supabase.from.bind(supabase) as unknown as (t: "nurses") => ReturnType<typeof supabase.from>;
      const { data, error } = await scoped(
        from("nurse_notifications" as "nurses").select("id, nurse_id, subject, priority, requires_ack, created_at, read_at, response, acknowledged_at"),
        scope.hospitalId,
      )
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) throw new Error("Could not load sent messages.");
      return (data ?? []) as unknown as SentNotification[];
    },
  });
}


/** Always-on demo band simulation (fictional nurses, readable by anyone). Demo mode only. */
export interface DemoBandRow {
  code: string; name: string; ward: string;
  phase: "idle" | "calibrating" | "prediction" | "error";
  stress_level: "normal" | "moderate" | "high" | null;
  result_at: string | null; calibration_status: string | null;
  minutes_date: string | null; minutes_normal: number; minutes_moderate: number; minutes_high: number;
  updated_at: string;
}

export interface DemoRest { code: string; rest_started_at: string | null; rest_until: string | null; boost_started_at?: string | null; boost_until?: string | null }
export function useDemoRest(enabled: boolean) {
  return useQuery({ queryKey: ["demo-band-rest"], enabled, refetchInterval: 15_000,
    queryFn: async (): Promise<DemoRest[]> => {
      // Boost columns come from migration 0007; fall back to rest-only if it is not applied yet.
      const full = await supabase.from("demo_band_state" as never).select("code, rest_started_at, rest_until, boost_started_at, boost_until");
      const { data, error } = full.error ? await supabase.from("demo_band_state" as never).select("code, rest_started_at, rest_until") : full;
      if (error) throw new Error("Demo recovery setup is not available yet.");
      return data as unknown as DemoRest[];
    },
  });
}
export async function setDemoStress(code: string, on: boolean) {
  const { error } = await supabase.rpc("set_demo_band_stress" as never, { _code: code, _on: on } as never);
  if (error) throw new Error("Could not raise simulated stress. Apply the demo stress database migration (0007) and try again.");
}
export async function setDemoRest(code: string, rest: boolean) {
  const { error } = await supabase.rpc("set_demo_band_rest" as never, { _code: code, _rest: rest } as never);
  if (error) throw new Error("Could not save simulated rest. Apply the demo recovery database migration and try again.");
}
export function useDemoBand(enabled: boolean) {
  return useQuery({
    queryKey: ["demo-band-state"],
    enabled,
    refetchInterval: 15_000,
    retry: false,
    queryFn: async (): Promise<DemoBandRow[]> => {
      const { data, error } = await (supabase as unknown as { from: (t: string) => { select: (c: string) => Promise<{ data: unknown; error: unknown }> } })
        .from("demo_band_state")
        .select("code, name, ward, phase, stress_level, result_at, calibration_status, minutes_date, minutes_normal, minutes_moderate, minutes_high, updated_at");
      if (error) return []; // Table not created yet: behave as if the band simulation is off.
      return (data ?? []) as DemoBandRow[];
    },
  });
}

/**
 * Simulated bands in the active TEST hospital (migration 0009). `enabled` is true only when the
 * database says this hospital is a test hospital and the user is a member; links are RLS-filtered
 * to nurses the user may view (consent). Real hospitals and missing migrations give enabled=false.
 */
export function useSimulatedBands() {
  const scope = useDataScope();
  const query = useQuery({
    queryKey: [...scope.key, "simulated-bands"],
    enabled: scope.enabled && !scope.isDemo && !!scope.hospitalId,
    refetchInterval: 60_000,
    retry: false,
    queryFn: async (): Promise<{ enabled: boolean; links: SimulatedBandLink[] }> => {
      const { data: on, error } = await untypedRpc("hospital_simulation_enabled", { _hospital_id: scope.hospitalId });
      if (error || on !== true) return { enabled: false, links: [] };
      const { data, error: rosterError } = await untypedRpc("simulated_band_roster", { _hospital_id: scope.hospitalId });
      if (rosterError) return { enabled: true, links: [] };
      return { enabled: true, links: (data ?? []) as SimulatedBandLink[] };
    },
  });
  return { enabled: query.data?.enabled ?? false, links: query.data?.links ?? [], isLoading: query.isLoading };
}

export function useSetSimulatedBandLink() {
  const qc = useQueryClient();
  const scope = useDataScope();
  return useMutation({
    mutationFn: async ({ nurseId, code }: { nurseId: string; code: string | null }) => {
      const { error } = await untypedRpc("set_simulated_band_link", { _nurse_id: nurseId, _band_code: code });
      if (error) throw new Error("Could not change the simulated band. Only a supervisor or admin of a test hospital can do this.");
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [...scope.key, "simulated-bands"] }),
  });
}

export interface DemoBandPoint { code: string; at: string; phase: "calibrating" | "prediction"; stress_level: "normal" | "moderate" | "high" | null; high_stress_probability: number | null; model_state?: string | null; avg_hr: number | null; avg_eda: number | null; avg_temp: number | null }
/** Last `minutes` of the always-on demo band history (fictional nurses). */
export function useDemoBandHistory(enabled: boolean, minutes = 90) {
  return useQuery({
    queryKey: ["demo-band-history", minutes],
    enabled,
    refetchInterval: 20_000,
    retry: false,
    queryFn: async (): Promise<DemoBandPoint[] | null> => {
      const since = new Date(Date.now() - minutes * 60_000).toISOString();
      const q = (supabase as unknown as { from: (t: string) => { select: (c: string) => { gte: (c: string, v: string) => { order: (c: string, o: { ascending: boolean }) => Promise<{ data: unknown; error: unknown }> } } } })
        .from("demo_band_history").select("*").gte("at", since).order("at", { ascending: true });
      const { data, error } = await q;
      if (error) return null; // History table not created yet.
      return (data ?? []) as DemoBandPoint[];
    },
  });
}


/** Atomic, explicitly approved support note + nurse inbox message; manual logging remains independent. */
export function useApproveIntervention() {
  const scope = useDataScope();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (a: { requestId: string; nurseId: string; predictionId: string | null; actionType: ActionType; note: string }) => {
      if (scope.isDemo) throw new Error(DEMO_READ_ONLY_MESSAGE);
      const { data, error } = await untypedRpc("approve_support_intervention", {
        _request_id: a.requestId, _nurse_id: a.nurseId, _prediction_id: a.predictionId,
        _action_type: a.actionType, _note: a.note,
      });
      if (error || typeof data !== "string") throw new Error(error?.code === "PGRST202"
        ? "Support approval requires migration 0008. Manual action logging is still available."
        : "Approval could not be confirmed. Retry the same approval safely, or check Activity History. Stale predictions require a fresh review.");
      return data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: scope.key }),
  });
}


/** Reconcile an opaque approval marker using the current user's RLS-enforced session. */
export function useFindIntervention() {
  const scope = useDataScope();
  const { user } = useStore();
  return useMutation({
    mutationFn: async (a: { requestId: string; nurseId: string }) => {
      if (!user || scope.isDemo || !scope.hospitalId) throw new Error("An active hospital workspace is required.");
      const { data, error } = await scoped(supabase.from("manual_actions").select("notification_id"), scope.hospitalId)
        .filter("intervention_request_id", "eq", a.requestId).eq("nurse_id", a.nurseId)
        .eq("created_by", user.id).maybeSingle();
      if (error) throw new Error("Could not check the recorded approval. Keep the original request ID and try again.");
      const row = data as unknown as { notification_id: string | null } | null;
      return row?.notification_id ?? null;
    },
  });
}
