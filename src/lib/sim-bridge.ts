// Shares the simulation's AI stress results with Ward now, alerts and reports.
// Stored in localStorage so other tabs see changes as they happen (demo only:
// simulated nurses, no real people).
import { useSyncExternalStore } from "react";
import type { StressLevel } from "@/lib/store";
import { pushAlert, type LiveAlert } from "@/lib/live-alerts";

export type SimStress = {
  level: Exclude<StressLevel, "unknown">;
  ward: string;
  at: number;
  date: string; // YYYY-MM-DD the minutes belong to
  minutes: { normal: number; moderate: number; high: number };
};
export type SimStressMap = Record<string, SimStress>; // keyed by nurse name

const KEY = "nursecare-sim-stress-v1";
const EVENT_KEY = "nursecare-sim-event-v1";
/** A gap longer than this between results is not counted as time in a level. */
const MAX_GAP_MS = 3 * 60_000;

const today = (now: number) => new Date(now).toISOString().slice(0, 10);
const listeners = new Set<() => void>();
let cache: SimStressMap | null = null;
let raw: string | null = null;

function read(): SimStressMap {
  if (typeof window === "undefined") return EMPTY;
  const r = localStorage.getItem(KEY);
  if (r !== raw || !cache) { raw = r; try { cache = r ? (JSON.parse(r) as SimStressMap) : {}; } catch { cache = {}; } }
  return cache;
}
const EMPTY: SimStressMap = {};

function subscribe(l: () => void) {
  listeners.add(l);
  const onStorage = (e: StorageEvent) => { if (e.key === KEY) l(); };
  window.addEventListener("storage", onStorage);
  return () => { listeners.delete(l); window.removeEventListener("storage", onStorage); };
}

export function useSimStress(): SimStressMap {
  return useSyncExternalStore(subscribe, read, () => EMPTY);
}

/** Called by the simulation page for each finished (non-calibrating) AI result. */
export function publishSimStress(name: string, ward: string, level: StressLevel, now = Date.now()) {
  if (level === "unknown" || typeof window === "undefined") return;
  const all = { ...read() };
  const prev = all[name];
  const date = today(now);
  const minutes = prev && prev.date === date ? { ...prev.minutes } : { normal: 0, moderate: 0, high: 0 };
  if (prev && prev.date === date) {
    const gap = now - prev.at;
    if (gap > 0 && gap <= MAX_GAP_MS) minutes[prev.level] += gap / 60_000;
  }
  all[name] = { level, ward, at: now, date, minutes };
  localStorage.setItem(KEY, JSON.stringify(all));
  listeners.forEach((l) => l());

  if (prev?.level !== level) {
    const alert = alertFor(name.replace("Demo Nurse ", ""), ward, prev?.level, level);
    if (alert) {
      pushAlert(alert);
      // Tell other open tabs too; they show it through listenSimEvents().
      localStorage.setItem(EVENT_KEY, JSON.stringify({ ...alert, nonce: now }));
    }
  }
}

function alertFor(name: string, ward: string, from: SimStress["level"] | undefined, to: SimStress["level"]): Omit<LiveAlert, "id" | "at"> | null {
  if (to === "high") return { level: "urgent", title: `${name}: high stress detected`, detail: "Live bands: the AI model raised its high-stress alarm (ALERT). Review workload and offer support.", ward, href: "/" };
  if (to === "moderate" && from !== "high") return { level: "warning", title: `${name}: early stress warning`, detail: "Early warning from the AI model (ALERT). Ward now is updated.", ward, href: "/" };
  if (from && to === "normal") return { level: "good", title: `${name}: stress back to normal`, detail: "Live bands: the AI model returned normal. Review workload before assigning more work.", ward, href: "/" };
  if (from === "high" && to === "moderate") return { level: "info", title: `${name}: stress easing`, detail: "Early warning from the AI model (ALERT). Ward now is updated.", ward, href: "/" };
  return null;
}

/** Shows alerts raised by the simulation running in another tab. */
export function listenSimEvents() {
  const onStorage = (e: StorageEvent) => {
    if (e.key !== EVENT_KEY || !e.newValue) return;
    try { const { nonce: _n, ...a } = JSON.parse(e.newValue) as Omit<LiveAlert, "id" | "at"> & { nonce: number }; pushAlert(a); } catch { /* ignore */ }
  };
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
}

export function clearSimStress() { localStorage.removeItem(KEY); listeners.forEach((l) => l()); }

// ---- Always-on server simulation (Supabase scheduler) ----------------------
export type ServerBandRow = {
  name: string; ward: string; stress_level: "normal" | "moderate" | "high" | null; result_at: string | null;
  phase?: string; minutes_date: string | null; minutes_normal: number; minutes_moderate: number; minutes_high: number;
};
const serverSeen = new Map<string, string>();

/** Merges fresh predictions; alerts once for an initial warning/high and subsequent level changes. */
export function applyServerBand(rows: ServerBandRow[]) {
  if (typeof window === "undefined" || rows.length === 0) return;
  const all = { ...read() };
  let changed = false;
  for (const r of rows) {
    if (!r.stress_level || !r.result_at || r.phase !== "prediction") continue;
    const at = Date.parse(r.result_at); if (!Number.isFinite(at) || Date.now() - at > 5 * 60_000 || at > Date.now()) continue;
    const local = all[r.name];
    // Band alerts follow the server even when a separate local simulation is newer.
    const seen = serverSeen.get(r.name);
    if (seen !== r.stress_level) {
      const a = alertFor(r.name.replace("Demo Nurse ", ""), r.ward, seen as SimStress["level"] | undefined, r.stress_level);
      if (a) pushAlert(a);
    }
    serverSeen.set(r.name, r.stress_level);
    if (local && local.at > at) continue;
    all[r.name] = { level: r.stress_level, ward: r.ward, at, date: r.minutes_date ?? new Date(at).toISOString().slice(0, 10), minutes: { normal: r.minutes_normal, moderate: r.minutes_moderate, high: r.minutes_high } };
    changed = true;
  }
  if (changed) { localStorage.setItem(KEY, JSON.stringify(all)); listeners.forEach((l) => l()); }
}

// ---- Test hospital (migration 0009) -----------------------------------------
const hospitalSeen = new Map<string, string>();
/**
 * Alerts for simulated bands linked to a test hospital's own nurses. Same fresh-prediction rule as the
 * demo, but each alert is labelled simulated, opens that nurse's profile (support workflow), and nothing
 * is written to the demo workspace's local store, so test nurses never mix with fictional demo data.
 */
export function applyTestHospitalBand(rows: (ServerBandRow & { nurse_id: string })[]) {
  if (typeof window === "undefined") return;
  for (const r of rows) {
    if (!r.stress_level || !r.result_at || r.phase !== "prediction") continue;
    const at = Date.parse(r.result_at); if (!Number.isFinite(at) || Date.now() - at > 5 * 60_000 || at > Date.now()) continue;
    const seen = hospitalSeen.get(r.nurse_id);
    if (seen !== r.stress_level) {
      const a = alertFor(r.name, r.ward, seen as SimStress["level"] | undefined, r.stress_level);
      if (a) pushAlert({ ...a, title: `[Simulated] ${a.title}`, detail: `${a.detail.replace("Live bands:", "Simulated band:")} Model output on simulated readings, not a measurement.`, href: `/nurses/${r.nurse_id}` });
    }
    hospitalSeen.set(r.nurse_id, r.stress_level);
  }
}
/** Test helper: forget which levels were already announced. */
export function resetTestHospitalBandAlerts() { hospitalSeen.clear(); }
