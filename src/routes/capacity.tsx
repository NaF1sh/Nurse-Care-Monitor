import { useUiText } from "@/lib/i18n";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { AlertTriangle, CheckCircle2, PlayCircle, ShieldCheck, ShieldPlus, Sparkles, UserPlus } from "lucide-react";
import { GuidedTour, tourRing } from "@/components/guided-tour";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { AppShell } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import {
  computeCapacity,
  isProtected,
  recommendForRequest,
  startRecoveryBuffer,
  wardStrain,
  type CapacityColour,
  type NurseState,
  type Priority,
  type StrainLevel,
} from "@/lib/capacity";
import { demoShift } from "@/lib/capacity-demo";
import { useSimStress } from "@/lib/sim-bridge";
import { useDemoBand, useDemoRest, setDemoRest, type DemoBandRow } from "@/lib/queries";
import { sendNurseNotifications } from "@/lib/notifications.functions";
import { useLatestPredictions, useNurses } from "@/lib/queries";
import { isStale, useStore, WARDS } from "@/lib/store";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/capacity")({
  head: () => ({ meta: [{ title: "Ward now — NurseCare Monitor" }, { name: "description", content: "Capacity colours, fair task assignment and ward strain." }] }),
  component: () => (
    <AppShell title="Ward now">
      <CapacityPage />
    </AppShell>
  ),
});

const COLOUR: Record<CapacityColour, { label: string; dot: string; chip: string }> = {
  green: { label: "Available", dot: "bg-[var(--lg-ok)]", chip: "bg-[var(--lg-okbg)] text-[var(--lg-okt)]" },
  amber: { label: "Limited", dot: "bg-[var(--lg-warn)]", chip: "bg-[var(--lg-warnbg)] text-[var(--lg-warnt)]" },
  red: { label: "At capacity", dot: "bg-[var(--lg-bad)]", chip: "bg-[var(--lg-badbg)] text-[var(--lg-badt)]" },
  unknown: { label: "No data", dot: "bg-[var(--lg-faint)]", chip: "bg-[var(--lg-line2)] text-[var(--lg-muted)]" },
};
const STRAIN: Record<StrainLevel, { label: string; bar: string; text: string }> = {
  calm: { label: "Stable", bar: "bg-[var(--lg-ok)]", text: "text-[var(--lg-okt)]" },
  busy: { label: "Elevated", bar: "bg-[var(--lg-warn)]", text: "text-[var(--lg-warnt)]" },
  strained: { label: "High", bar: "bg-[var(--lg-coral)]", text: "text-[var(--lg-badt)]" },
  critical: { label: "Critical", bar: "bg-[var(--lg-bad)]", text: "text-[var(--lg-badt)]" },
};
const REQUEST_TYPES = [
  { value: "admission", label: "New admission", heavy: true },
  { value: "help", label: "Help with a patient", heavy: true },
  { value: "task", label: "Routine task (meds, vitals)", heavy: false },
  { value: "break", label: "Cover a break", heavy: false },
] as const;

export function CapacityPage() {
  const ui = useUiText();
  const { isDemoMode, user, org, addNotification } = useStore();
  const demo = Boolean(isDemoMode || user?.isDemo);
  const liveWorkspace = !demo && org.status === "ready";
  const nursesQ = useNurses();
  const predsQ = useLatestPredictions();
  const sendToPhones = useServerFn(sendNurseNotifications);

  // Demo-only local changes: buffers started, "I'm ready" taps, accepted tasks.
  const [overrides, setOverrides] = useState<Record<string, Partial<NurseState>>>({});
  const [ward, setWard] = useState<string>("ICU");
  const [type, setType] = useState<(typeof REQUEST_TYPES)[number]["value"]>("admission");
  const [priority, setPriority] = useState<Priority>("urgent");
  const [sending, setSending] = useState<string | null>(null);
  const [tourStep, setTourStep] = useState<number | null>(null);
  // Ticks every second so rest countdowns update and rest ends on time.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const sim = useSimStress();
  const band = useDemoBand(demo);
  const rests = useDemoRest(demo);
  const [restSaving, setRestSaving] = useState(false);
  const team: NurseState[] = useMemo(() => {
    const base: NurseState[] = demo
      // Nurses running in Live simulation take their stress from the AI result.
      ? demoShift().map((n) => {
          const r = sim[n.name];
          if (!r) return n;
          const order = { normal: 0, moderate: 1, high: 2 } as const;
          const trend = order[r.level] > order[n.stress === "unknown" ? "normal" : n.stress] ? "rising" : order[r.level] < order[n.stress === "unknown" ? "normal" : n.stress] ? "falling" : n.trend;
          return { ...n, stress: r.level, trend };
        })
      : (nursesQ.data ?? []).filter((n) => n.is_active).map((n) => {
          const p = predsQ.data?.get(n.id);
          const fresh = p && p.api_status === "ok" && !isStale(p.created_at);
          // Live: no workload is recorded yet, so capacity is a stress-only estimate.
          return { id: n.id, name: n.full_name, ward: n.ward ?? "Unassigned", onDuty: true, stress: fresh ? p.stress_level : "unknown", trend: "unknown" };
        });
    return base.map((n) => {
      const r = demo ? rests.data?.find((r) => r.code === n.id.replace("nurse-", "N-")) : undefined;
      return { ...n, ...overrides[n.id], ...(r?.rest_until ? { protectedUntil: r.rest_until, readyOverride: false } : {}) };
    });
  }, [demo, nursesQ.data, predsQ.data, overrides, sim, rests.data]);

  const wards = useMemo(() => {
    const present = new Set(team.map((n) => n.ward));
    return [...WARDS.filter((w) => present.has(w)), ...[...present].filter((w) => !WARDS.includes(w))];
  }, [team]);
  const activeWard = wards.includes(ward) ? ward : wards[0] ?? "ICU";
  const wardTeam = team.filter((n) => n.ward === activeWard && n.onDuty);
  const reqType = REQUEST_TYPES.find((t) => t.value === type)!;
  const result = recommendForRequest(team, { ward: activeWard, priority, heavy: reqType.heavy }, now);

  const protect = async (id: string) => {
    if (demo && /^nurse-00[1-5]$/.test(id)) {
      setRestSaving(true);
      try {
        await setDemoRest(id.replace("nurse-", "N-"), true);
        await rests.refetch();
        toast.success("Simulated recovery started", { description: "Band inputs gradually settle over five minutes. The AI decides the stress result. Shared across demo visitors." });
      } catch (e) { toast.error(e instanceof Error ? e.message : "Could not start rest"); }
      finally { setRestSaving(false); }
      return;
    }
    setOverrides((o) => ({ ...o, [id]: { ...o[id], protectedUntil: startRecoveryBuffer(), readyOverride: false } }));
    toast.success("30 minutes of rest started", { description: "She won't be asked for urgent or heavy work unless she says she is ready." });
  };
  const ready = async (id: string) => {
    if (demo && /^nurse-00[1-5]$/.test(id)) {
      setRestSaving(true);
      try { await setDemoRest(id.replace("nurse-", "N-"), false); await rests.refetch(); }
      catch (e) { toast.error(e instanceof Error ? e.message : "Could not end rest"); }
      finally { setRestSaving(false); }
      return;
    }
    setOverrides((o) => ({ ...o, [id]: { ...o[id], readyOverride: true } }));
  };

  const assign = async (n: NurseState) => {
    const subject = `${priority === "urgent" ? "Urgent: " : ""}${reqType.label} on ${activeWard}`;
    const message = `You have been asked to take: ${reqType.label.toLowerCase()} on ${activeWard}. Please accept or decline in the app.`;
    if (!liveWorkspace) {
      addNotification({ recipients: [n.name], category: "assistance", priority: priority === "urgent" ? "urgent" : "normal", subject, message, requiresAck: true });
      // Reflect the accepted work in the demo so the next recommendation changes.
      const wl = n.workload;
      if (wl) {
        setOverrides((o) => ({ ...o, [n.id]: { ...o[n.id], workload: { ...wl, pendingTasks: wl.pendingTasks + 1, heavyTasksToday: wl.heavyTasksToday + (reqType.heavy ? 1 : 0), patients: wl.patients + (type === "admission" ? 1 : 0) } } }));
      }
      toast.success(`Request sent to ${n.name}`, { description: "Demo: saved to this session only. No phone message was sent." });
      return;
    }
    setSending(n.id);
    try {
      const r = await sendToPhones({ data: { nurse_ids: [n.id], category: "assistance", priority: priority === "urgent" ? "urgent" : "normal", subject, message, requires_ack: true } });
      if (r.stored > 0) toast.success(`Request sent to ${n.name}`, { description: r.push_status === "sent" ? "Push delivered to her phone." : "She will see it when she opens the app." });
      else toast.error("This nurse is not in your current department or shift.");
    } catch {
      toast.error("Could not send the request.");
    } finally {
      setSending(null);
    }
  };

  return (
    <div className="space-y-6">
      {tourStep !== null && <GuidedTour step={tourStep} onStep={setTourStep} onSelectWard={setWard} />}
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--lg-line)] pb-4">
        <div>
          <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--lg-muted)]">
            <span className="relative flex h-2 w-2"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--lg-ok)] opacity-60" /><span className="relative inline-flex h-2 w-2 rounded-full bg-[var(--lg-ok)]" /></span>
            {demo ? "Demo shift" : "Live"}{ui(" · Updated ")}<span suppressHydrationWarning className="font-mono tabular-nums">{now ? new Date(now).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "--:--:--"}</span>
          </div>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[var(--lg-ink)]">{ui("Ward now")}</h1>
          <p className="mt-0.5 text-sm text-[var(--lg-muted)]">{ui("Staff capacity by ward, from wearable stress signals and recorded workload. No health data is shown.")}</p>
          {!demo && <p className="mt-1 text-xs text-[var(--lg-faint)]">{ui("Workload is not recorded yet, so status uses stress only.")}</p>}
        </div>
        <Button variant="outline" onClick={() => { setWard("ICU"); setTourStep(0); }} className="h-8 text-xs"><PlayCircle className="mr-1.5 h-4 w-4" />{ui(" Guided demo")}</Button>
      </div>

      {demo && <BandStatus rows={band.data ?? []} now={now} />}
      <HospitalSummary team={team} wards={wards} now={now} />

      {/* Ward strain gauges */}
      <section id="tour-wards" aria-label={ui("Ward strain")} className={cn(tourRing(tourStep, "tour-wards"), "overflow-hidden rounded-lg border border-[var(--lg-line)] bg-[var(--lg-surface)]")}>
        <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-sm">
          <thead className="bg-[var(--lg-surface2)] text-left text-[11px] font-semibold uppercase tracking-wider text-[var(--lg-muted)]">
            <tr><th className="px-4 py-2.5">{ui("Ward")}</th><th className="px-4 py-2.5">{ui("Status")}</th><th className="px-4 py-2.5 w-[30%]">{ui("Strain")}</th><th className="px-3 py-2.5 text-right">{ui("Available")}</th><th className="px-3 py-2.5 text-right">{ui("Limited")}</th><th className="px-4 py-2.5 text-right">{ui("At capacity")}</th></tr>
          </thead>
          <tbody className="divide-y divide-[var(--lg-line2)]">
            {wards.map((w) => {
              const s = wardStrain(team, w);
              const sel = w === activeWard;
              return (
                <tr key={w} onClick={() => setWard(w)} aria-selected={sel} className={cn("cursor-pointer transition-colors", sel ? "bg-[var(--lg-tealbg)]" : "hover:bg-[var(--lg-surface2)]")}>
                  <td className={cn("px-4 py-3 font-semibold text-[var(--lg-ink)]", sel && "border-l-[3px] border-[var(--lg-teal)]")}>
                    <button type="button" aria-pressed={sel} onClick={() => setWard(w)} className="text-left">{w}</button>
                  </td>
                  <td className="px-4 py-3"><span className={cn("inline-flex items-center gap-1.5 text-xs font-semibold", STRAIN[s.level].text)}><i className={cn("inline-block h-2 w-2 rounded-full", STRAIN[s.level].bar)} />{ui(STRAIN[s.level].label)}</span></td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--lg-line2)]" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={s.strain} aria-label={`${w} strain`}>
                        <div className={cn("h-full rounded-full", STRAIN[s.level].bar)} style={{ width: `${Math.max(4, s.strain)}%` }} />
                      </div>
                      <span className="w-9 text-right font-mono text-xs tabular-nums text-[var(--lg-muted)]">{s.strain}%</span>
                    </div>
                  </td>
                  <td className="px-3 py-3 text-right font-mono tabular-nums text-[var(--lg-okt)]">{s.counts.green}</td>
                  <td className="px-3 py-3 text-right font-mono tabular-nums text-[var(--lg-warnt)]">{s.counts.amber}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-[var(--lg-badt)]">{s.counts.red}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        </div>
      </section>

      {(() => {
        const s = wardStrain(team, activeWard);
        if (s.level !== "critical" && s.level !== "strained") return null;
        return (
          <div className={cn("flex items-start gap-2 rounded-lg border p-3 text-xs", s.level === "critical" ? "border-[var(--lg-bad)]/40 bg-[var(--lg-badbg)]/60 text-[var(--lg-badt)]" : "border-[var(--lg-coral)]/40 bg-[var(--lg-badbg)] text-[var(--lg-badt)]")}>
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span><strong>{activeWard}: {s.level === "critical" ? "critical strain, no nurse available." : "high strain."}</strong> {s.level === "critical" ? "Ask the nursing supervisor for a float nurse." : "Avoid assigning new patients to nurses at capacity."}</span>
          </div>
        );
      })()}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Nurses on the ward */}
        <section id="tour-nurses" className={cn("rounded-lg border border-[var(--lg-line)] bg-[var(--lg-surface)] p-4 shadow-xs lg:col-span-7", tourRing(tourStep, "tour-nurses"))}>
          <h2 className="text-sm font-semibold text-[var(--lg-ink)]">{activeWard}{ui(": nurses on shift")}</h2>
          <ul className="mt-3 divide-y divide-[var(--lg-line2)]">
            {wardTeam.length === 0 && <li className="py-3 text-xs italic text-[var(--lg-faint)]">{ui("No nurses on duty in this ward.")}</li>}
            {wardTeam
              .map((n) => ({ n, c: computeCapacity(n) }))
              .sort((a, b) => b.c.score - a.c.score)
              .map(({ n, c }) => {
                const prot = isProtected(n, now);
                const left = prot && n.protectedUntil ? Math.max(0, new Date(n.protectedUntil).getTime() - now) : 0;
                return (
                  <li key={n.id} className="flex items-start justify-between gap-3 py-2.5">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={cn("inline-block h-2.5 w-2.5 rounded-full", COLOUR[c.colour].dot)} aria-hidden />
                        <span className="text-sm font-medium text-[var(--lg-ink)]">{n.name}</span>
                        {demo && sim[n.name] && <span title={ui("Stress from the AI model in Live simulation")} className="flex items-center gap-1 rounded border border-[var(--lg-teal)] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--lg-teal)]"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--lg-teal)]" />{ui("Live band")}</span>}
                        <span className={cn("rounded px-1.5 py-0.5 text-[11px] font-semibold", COLOUR[c.colour].chip)}>
                          {ui(COLOUR[c.colour].label)}
                        </span>
                        {prot && <span className="flex items-center gap-1 rounded bg-[var(--lg-infobg)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--lg-infot)]"><ShieldCheck className="h-3 w-3" />{ui(" Resting · ")}<span className="font-mono tabular-nums">{formatLeft(left)}</span>{ui(" left")}</span>}
                      </div>
                      <p className="mt-0.5 text-[11px] text-[var(--lg-muted)]">
                        {c.reasons.length ? c.reasons.slice(0, 2).map(plainReason).join(" · ") : "Normal stress, light workload"}
                      </p>
                    </div>
                    {demo && (
                      prot ? (
                        <Button size="sm" variant="outline" className="h-7 shrink-0 text-[11px]" disabled={restSaving} onClick={() => void ready(n.id)}>{ui("Nurse is ready")}</Button>
                      ) : c.colour === "red" || c.colour === "amber" ? (
                        <Button size="sm" variant="outline" className="h-7 shrink-0 text-[11px]" disabled={restSaving} onClick={() => void protect(n.id)}><ShieldPlus className="mr-1 h-3.5 w-3.5" />{ui(" Give 30 min rest")}</Button>
                      ) : null
                    )}
                  </li>
                );
              })}
          </ul>
        </section>

        {/* Request help */}
        <section id="tour-help" className={cn("rounded-lg border border-[var(--lg-line)] bg-[var(--lg-surface)] p-4 shadow-xs lg:col-span-5", tourRing(tourStep, "tour-help"))}>
          <h2 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--lg-ink)]"><UserPlus className="h-4 w-4 text-[var(--lg-teal)]" />{ui(" Assignment recommendation")}</h2>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <label className="text-[11px] font-medium text-[var(--lg-muted)]">{ui("What is needed ")}<select className="mt-1 h-8 w-full rounded-md border border-[var(--lg-line)] bg-[var(--lg-surface)] px-2 text-xs text-[var(--lg-ink)]" value={type} onChange={(e) => setType(e.target.value as typeof type)}>
                {REQUEST_TYPES.map((t) => <option key={t.value} value={t.value}>{ui(t.label)}</option>)}
              </select>
            </label>
            <label className="text-[11px] font-medium text-[var(--lg-muted)]">{ui("How urgent ")}<select className="mt-1 h-8 w-full rounded-md border border-[var(--lg-line)] bg-[var(--lg-surface)] px-2 text-xs text-[var(--lg-ink)]" value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
                <option value="urgent">{ui("Urgent")}</option>
                <option value="routine">{ui("Routine")}</option>
              </select>
            </label>
          </div>

          {wardTeam.length === 0 ? (
            <p className="mt-4 text-xs italic text-[var(--lg-faint)]">{ui("No nurses on shift in this ward yet.")}</p>
          ) : result.escalation ? (
            <div className="mt-4 flex items-start gap-2 rounded-md border border-[var(--lg-bad)]/40 bg-[var(--lg-badbg)]/60 p-3 text-xs text-[var(--lg-badt)]">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {result.escalation}
            </div>
          ) : (
            <>
            {wardStrain(team, activeWard).level === "critical" && (
              <p className="mt-4 rounded-md bg-[var(--lg-badbg)]/60 p-2 text-[11px] text-[var(--lg-badt)]">{ui(" Nobody on ")}{activeWard}{ui(" is free. This is the best option, but also ask the nursing supervisor for a float nurse. ")}</p>
            )}
            <ol className="mt-4 space-y-2">
              {result.recommendations.slice(0, 3).map((r, i) => (
                <li key={r.nurse.id} className={cn("rounded-md border p-3", i === 0 ? "border-[var(--lg-teal)] bg-[var(--lg-tealbg)]" : "border-[var(--lg-line)]")}>
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-sm font-medium text-[var(--lg-ink)]">
                        {i === 0 && <Sparkles className="h-3.5 w-3.5 text-[var(--lg-teal)]" />}
                        {r.nurse.name}
                        {i === 0 && <span className="rounded bg-[var(--lg-teal)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--lg-on)]">{ui("Best choice")}</span>}
                      </div>
                      <p className="mt-0.5 text-[11px] text-[var(--lg-muted)]">{plainWhy(r)}</p>
                    </div>
                    <Button size="sm" disabled={sending === r.nurse.id} onClick={() => void assign(r.nurse)} className="h-7 shrink-0 bg-[var(--lg-teal)] text-[11px] text-[var(--lg-on)] hover:bg-[var(--lg-ink2)]">
                      {sending === r.nurse.id ? "Sending…" : "Send"}
                    </Button>
                  </div>
                </li>
              ))}
            </ol>
            </>
          )}

          {result.excluded.length > 0 && (
            <div className="mt-4">
              <p className="text-[11px] font-medium text-[var(--lg-muted)]">{ui("Not asked")}</p>
              <ul className="mt-1 space-y-0.5">
                {result.excluded.map((e) => (
                  <li key={e.nurse.id} className="text-[11px] text-[var(--lg-faint)]">{e.nurse.name}: {plainExclusion(e.reason)}</li>
                ))}
              </ul>
            </div>
          )}
          <p className="mt-4 flex items-start gap-1.5 text-[11px] text-[var(--lg-faint)]">
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />{ui(" We pick the nurse with the most room who has done the least heavy work today. Overloaded or resting nurses are not asked. You decide. ")}</p>
        </section>
      </div>
    </div>
  );
}

/** Short, plain wording for the reasons the algorithm gives. */
function plainReason(r: string) {
  return r
    .replace("Elevated stress estimate", "Very stressed")
    .replace("Moderate stress estimate", "Stressed")
    .replace("Stress rising", "Getting worse")
    .replace(/ \(\d+ high-acuity\)/, "")
    .replace(/(\d+) hours on shift/, "$1 h on shift");
}

function plainWhy(r: { capacity: { colour: CapacityColour; basis: string }; nurse: NurseState; why: string }) {
  const parts = [r.capacity.colour === "green" ? "Has room" : "Limited, but the best available"];
  if (r.why.includes("fewer heavy tasks")) parts.push("done less heavy work today");
  if (r.why.includes("more heavy work")) parts.push("already did a lot of heavy work");
  if (r.why.includes("stress easing")) parts.push("calming down");
  return parts.join(" · ");
}

function plainExclusion(reason: string) {
  if (reason.startsWith("No capacity")) return "overloaded";
  if (reason === "Recovery buffer") return "resting";
  if (reason === "No current estimate") return "no data";
  return reason.toLowerCase();
}

/** Milliseconds as m:ss, e.g. 24:05. */
function formatLeft(ms: number) {
  const total = Math.ceil(ms / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/** Hospital-wide headline numbers for the current shift. */
function HospitalSummary({ team, wards, now }: { team: NurseState[]; wards: string[]; now: number }) {
  const ui = useUiText();
  const onShift = team.filter((n) => n.onDuty);
  const caps = onShift.map((n) => computeCapacity(n).colour);
  const resting = onShift.filter((n) => isProtected(n, now)).length;
  const needAction = wards.filter((w) => { const l = wardStrain(team, w).level; return l === "strained" || l === "critical"; }).length;
  const items = [
    { label: "On shift", value: onShift.length, tone: "text-[var(--lg-ink)]" },
    { label: "Available", value: caps.filter((c) => c === "green").length, tone: "text-[var(--lg-okt)]" },
    { label: "Limited", value: caps.filter((c) => c === "amber").length, tone: "text-[var(--lg-warnt)]" },
    { label: "At capacity", value: caps.filter((c) => c === "red").length, tone: "text-[var(--lg-badt)]" },
    { label: "Resting", value: resting, tone: "text-[var(--lg-infot)]" },
    { label: "Wards needing action", value: needAction, tone: needAction ? "text-[var(--lg-badt)]" : "text-[var(--lg-ink)]" },
  ];
  return (
    <section aria-label={ui("Hospital summary")} className="grid grid-cols-2 divide-[var(--lg-line)] overflow-hidden rounded-lg border border-[var(--lg-line)] bg-[var(--lg-surface)] sm:grid-cols-3 lg:grid-cols-6 lg:divide-x">
      {items.map((it) => (
        <div key={it.label} className="px-4 py-3">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--lg-muted)]">{ui(it.label)}</p>
          <p className={cn("mt-1 font-mono text-2xl font-semibold tabular-nums", it.tone)}>{it.value}</p>
        </div>
      ))}
    </section>
  );
}

/** Health of the always-on band simulation, so a stopped scheduler is obvious. */
function BandStatus({ rows, now }: { rows: DemoBandRow[]; now: number }) {
  const ui = useUiText();
  if (rows.length === 0) return null;
  const latest = Math.max(...rows.map((r) => Date.parse(r.updated_at)));
  const lastResult = Math.max(0, ...rows.map((r) => (r.result_at ? Date.parse(r.result_at) : 0)));
  const calibrating = rows.some((r) => r.phase === "calibrating");
  const errors = rows.filter((r) => r.phase === "error").length;
  const stale = !now || now - latest > 3 * 60_000;
  const age = (t: number) => { const s = Math.max(0, Math.round((now - t) / 1000)); return s < 90 ? `${s} s ago` : `${Math.round(s / 60)} min ago`; };
  const tone = stale || errors ? "border-[var(--lg-warn)] bg-[var(--lg-warnbg)] text-[var(--lg-warnt)]" : "border-[var(--lg-line)] bg-[var(--lg-surface)] text-[var(--lg-body)]";
  return (
    <div className={cn("flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border px-3 py-2 text-xs", tone)}>
      <span className={cn("h-2 w-2 rounded-full", stale ? "bg-[var(--lg-warn)]" : "animate-pulse bg-[var(--lg-ok)]")} />
      <strong className="font-semibold">{ui("Band simulation:")}</strong>
      {stale ? <span>{ui("paused · last update ")}{now ? age(latest) : ""}</span> : calibrating ? <span>{ui("calibrating the AI model (first few minutes of a run)")}</span> : <span>{ui("running")}</span>}
      {lastResult > 0 && <span className="text-[var(--lg-muted)]">{ui("· last AI result ")}{now ? age(lastResult) : ""}</span>}
      {errors > 0 && !stale && <span>· {errors}{ui(" nurse")}{errors > 1 ? "s" : ""}{ui(" waiting for the model")}</span>}
      <span className="text-[var(--lg-faint)]">{ui("· 5 band-wearing nurses: Ayesha, Rahim, Fatema, Karim, Salma")}</span>
    </div>
  );
}

