// Live alerts: one shared list of ward events for the whole website, with sound.
// Demo alerts follow model results from the scheduled bands; live events will
// come from the server once stress results and replies are streamed.
import { useSyncExternalStore } from "react";


export type AlertLevel = "urgent" | "warning" | "info" | "good";
export type LiveAlert = { id: string; at: number; level: AlertLevel; title: string; detail: string; ward: string; href?: string };

const MAX = 100;
let alerts: LiveAlert[] = [];
let toasts: LiveAlert[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

export function useLiveAlerts() { return useSyncExternalStore(subscribe, () => alerts, () => EMPTY); }
export function useToasts() { return useSyncExternalStore(subscribe, () => toasts, () => EMPTY); }
const EMPTY: LiveAlert[] = [];

export function pushAlert(a: Omit<LiveAlert, "id" | "at">, now = Date.now()) {
  const alert = { ...a, id: `${now}-${Math.random().toString(36).slice(2, 7)}`, at: now };
  alerts = [alert, ...alerts].slice(0, MAX);
  toasts = [alert, ...toasts].slice(0, 3);
  emit();
  playSound(alert.level);
  setTimeout(() => dismissToast(alert.id), alert.level === "urgent" ? 12000 : 7000);
}
export function dismissToast(id: string) { toasts = toasts.filter((t) => t.id !== id); emit(); }

// ---- Sound ---------------------------------------------------------------
let muted = false;
export function loadMuted() { muted = localStorage.getItem("nursecare-sound") === "off"; emit(); }
export function isMuted() { return muted; }
export function setMuted(v: boolean) { muted = v; localStorage.setItem("nursecare-sound", v ? "off" : "on"); emit(); }
export function useMuted() { return useSyncExternalStore(subscribe, () => muted, () => false); }

let ctx: AudioContext | null = null;
function tone(freq: number, start: number, dur: number, vol: number) {
  if (!ctx) return;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = "sine"; o.frequency.value = freq;
  g.gain.setValueAtTime(0, ctx.currentTime + start);
  g.gain.linearRampToValueAtTime(vol, ctx.currentTime + start + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + start + dur);
  o.connect(g).connect(ctx.destination);
  o.start(ctx.currentTime + start); o.stop(ctx.currentTime + start + dur + 0.05);
}
/** Gentle chimes: urgent repeats a rising pair; others are one soft note. */
export function playSound(level: AlertLevel) {
  if (muted || typeof window === "undefined") return;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") void ctx.resume();
    if (level === "urgent") { [0, 0.5].forEach((t) => { tone(660, t, 0.25, 0.25); tone(880, t + 0.2, 0.3, 0.25); }); }
    else if (level === "warning") { tone(587, 0, 0.35, 0.18); tone(740, 0.18, 0.4, 0.18); }
    else tone(784, 0, 0.4, 0.12);
  } catch { /* audio unavailable */ }
}
