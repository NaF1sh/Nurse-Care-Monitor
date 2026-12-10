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
  green: { label: "Can help", dot: "bg-[#2E9E6B]", chip: "bg-[#E6F4EC] text-[#1F7A50]" },
  amber: { label: "Busy", dot: "bg-[#F7A936]", chip: "bg-[#FDF2DE] text-[#9A6410]" },
  red: { label: "Overloaded", dot: "bg-[#C24152]", chip: "bg-[#FDE8EA] text-[#A3283A]" },
  unknown: { label: "No data", dot: "bg-[#B5C0BB]", chip: "bg-[#EEF1EF] text-[#64766E]" },
};
const STRAIN: Record<StrainLevel, { label: string; bar: string; text: string }> = {
  calm: { label: "Calm", bar: "bg-[#2E9E6B]", text: "text-[#1F7A50]" },
  busy: { label: "Busy", bar: "bg-[#F7A936]", text: "text-[#9A6410]" },
  strained: { label: "Needs attention", bar: "bg-[#FE7452]", text: "text-[#B4472A]" },
  critical: { label: "Needs help now", bar: "bg-[#C24152]", text: "text-[#A3283A]" },
};
const REQUEST_TYPES = [
  { value: "admission", label: "New admission", heavy: true },
  { value: "help", label: "Help with a patient", heavy: true },
  { value: "task", label: "Routine task (meds, vitals)", heavy: false },
  { value: "break", label: "Cover a break", heavy: false },
] as const;

export function CapacityPage() {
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

  const team: NurseState[] = useMemo(() => {
    const base: NurseState[] = demo
      ? demoShift()
      : (nursesQ.data ?? []).filter((n) => n.is_active).map((n) => {
          const p = predsQ.data?.get(n.id);
          const fresh = p && p.api_status === "ok" && !isStale(p.created_at);
          // Live: no workload is recorded yet, so capacity is a stress-only estimate.
          return { id: n.id, name: n.full_name, ward: n.ward ?? "Unassigned", onDuty: true, stress: fresh ? p.stress_level : "unknown", trend: "unknown" };
        });
    return base.map((n) => ({ ...n, ...overrides[n.id] }));
  }, [demo, nursesQ.data, predsQ.data, overrides]);

  const wards = useMemo(() => {
    const present = new Set(team.map((n) => n.ward));
    return [...WARDS.filter((w) => present.has(w)), ...[...present].filter((w) => !WARDS.includes(w))];
  }, [team]);
  const activeWard = wards.includes(ward) ? ward : wards[0] ?? "ICU";
  const wardTeam = team.filter((n) => n.ward === activeWard && n.onDuty);
  const reqType = REQUEST_TYPES.find((t) => t.value === type)!;
  const result = recommendForRequest(team, { ward: activeWard, priority, heavy: reqType.heavy }, now);

  const protect = (id: string) => {
    setOverrides((o) => ({ ...o, [id]: { ...o[id], protectedUntil: startRecoveryBuffer(), readyOverride: false } }));
    toast.success("30 minutes of rest started", { description: "She won't be asked for urgent or heavy work unless she says she is ready." });
  };
  const ready = (id: string) => setOverrides((o) => ({ ...o, [id]: { ...o[id], readyOverride: true } }));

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
      <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-base font-semibold text-[#08242d]">Ward now</h1>
        <p className="mt-0.5 text-xs text-[#64766E]">
          Who can take more work right now, and who needs a break. Colours come from stress and workload; you never see health data.
        </p>
        <p className="mt-1 text-[11px] text-[#8A9A92]">
          {demo ? "Demo shift with sample data." : "Live data. Workload is not recorded yet, so colours use stress only."}
        </p>
      </div>
      <Button onClick={() => { setWard("ICU"); setTourStep(0); }} className="h-8 bg-[#005859] text-xs text-white hover:bg-[#1b3d36]"><PlayCircle className="mr-1.5 h-4 w-4" /> Show me how it works</Button>
      </div>

      {/* Ward strain gauges */}
      <section id="tour-wards" aria-label="Ward strain" className={cn(tourRing(tourStep, "tour-wards"), "grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5")}>
        {wards.map((w) => {
          const s = wardStrain(team, w);
          return (
            <button
              key={w}
              type="button"
              onClick={() => setWard(w)}
              aria-pressed={w === activeWard}
              className={cn("rounded-lg border bg-white p-3 text-left shadow-xs transition", w === activeWard ? "border-[#005859] ring-1 ring-[#005859]" : "border-[#E1E6E1] hover:border-[#9FB7B2]")}
            >
              <div className="flex items-center justify-between">
                <span className="truncate text-sm font-semibold text-[#08242d]">{w}</span>
                <span className={cn("ml-2 shrink-0 text-[11px] font-semibold", STRAIN[s.level].text)}>{STRAIN[s.level].label}</span>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-[#EEF1EF]" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={s.strain} aria-label={`${w} strain`}>
                <div className={cn("h-full rounded-full", STRAIN[s.level].bar)} style={{ width: `${Math.max(4, s.strain)}%` }} />
              </div>
              <div className="mt-2 flex gap-2 text-[11px] text-[#64766E]">
                {(["green", "amber", "red"] as const).map((c) => (
                  <span key={c} className="flex items-center gap-1"><i className={cn("inline-block h-2 w-2 rounded-full", COLOUR[c].dot)} />{s.counts[c]}</span>
                ))}
                {s.counts.unknown > 0 && <span className="flex items-center gap-1"><i className={cn("inline-block h-2 w-2 rounded-full", COLOUR.unknown.dot)} />{s.counts.unknown}</span>}
              </div>
            </button>
          );
        })}
      </section>

      {(() => {
        const s = wardStrain(team, activeWard);
        if (s.level !== "critical" && s.level !== "strained") return null;
        return (
          <div className={cn("flex items-start gap-2 rounded-lg border p-3 text-xs", s.level === "critical" ? "border-[#C24152]/40 bg-[#FDE8EA]/60 text-[#A3283A]" : "border-[#FE7452]/40 bg-[#FFF0EB] text-[#B4472A]")}>
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span><strong>{activeWard}: {s.level === "critical" ? "nobody can take more work." : "getting overloaded."}</strong> {s.level === "critical" ? "Ask the nursing supervisor for a float nurse." : "Avoid giving new patients to overloaded nurses."}</span>
          </div>
        );
      })()}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Nurses on the ward */}
        <section id="tour-nurses" className={cn("rounded-lg border border-[#E1E6E1] bg-white p-4 shadow-xs lg:col-span-7", tourRing(tourStep, "tour-nurses"))}>
          <h2 className="text-sm font-semibold text-[#08242d]">{activeWard}: nurses on shift</h2>
          <ul className="mt-3 divide-y divide-[#F0F3F1]">
            {wardTeam.length === 0 && <li className="py-3 text-xs italic text-[#8A9A92]">No nurses on duty in this ward.</li>}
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
                        <span className="text-sm font-medium text-[#08242d]">{n.name}</span>
                        <span className={cn("rounded px-1.5 py-0.5 text-[11px] font-semibold", COLOUR[c.colour].chip)}>
                          {COLOUR[c.colour].label}
                        </span>
                        {prot && <span className="flex items-center gap-1 rounded bg-[#E7F1F6] px-1.5 py-0.5 text-[11px] font-medium text-[#2D6A8A]"><ShieldCheck className="h-3 w-3" /> Resting · <span className="font-mono tabular-nums">{formatLeft(left)}</span> left</span>}
                      </div>
                      <p className="mt-0.5 text-[11px] text-[#64766E]">
                        {c.reasons.length ? c.reasons.slice(0, 2).map(plainReason).join(" · ") : "Calm, light load"}
                      </p>
                    </div>
                    {demo && (
                      prot ? (
                        <Button size="sm" variant="outline" className="h-7 shrink-0 text-[11px]" onClick={() => ready(n.id)}>Nurse is ready</Button>
                      ) : c.colour === "red" || c.colour === "amber" ? (
                        <Button size="sm" variant="outline" className="h-7 shrink-0 text-[11px]" onClick={() => protect(n.id)}><ShieldPlus className="mr-1 h-3.5 w-3.5" /> Give 30 min rest</Button>
                      ) : null
                    )}
                  </li>
                );
              })}
          </ul>
        </section>

        {/* Request help */}
        <section id="tour-help" className={cn("rounded-lg border border-[#E1E6E1] bg-white p-4 shadow-xs lg:col-span-5", tourRing(tourStep, "tour-help"))}>
          <h2 className="flex items-center gap-1.5 text-sm font-semibold text-[#08242d]"><UserPlus className="h-4 w-4 text-[#005859]" /> Who can help?</h2>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <label className="text-[11px] font-medium text-[#64766E]">What is needed
              <select className="mt-1 h-8 w-full rounded-md border border-[#E1E6E1] bg-white px-2 text-xs text-[#08242d]" value={type} onChange={(e) => setType(e.target.value as typeof type)}>
                {REQUEST_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select>
            </label>
            <label className="text-[11px] font-medium text-[#64766E]">How urgent
              <select className="mt-1 h-8 w-full rounded-md border border-[#E1E6E1] bg-white px-2 text-xs text-[#08242d]" value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
                <option value="urgent">Urgent</option>
                <option value="routine">Routine</option>
              </select>
            </label>
          </div>

          {wardTeam.length === 0 ? (
            <p className="mt-4 text-xs italic text-[#8A9A92]">No nurses on shift in this ward yet.</p>
          ) : result.escalation ? (
            <div className="mt-4 flex items-start gap-2 rounded-md border border-[#C24152]/40 bg-[#FDE8EA]/60 p-3 text-xs text-[#A3283A]">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {result.escalation}
            </div>
          ) : (
            <>
            {wardStrain(team, activeWard).level === "critical" && (
              <p className="mt-4 rounded-md bg-[#FDE8EA]/60 p-2 text-[11px] text-[#A3283A]">
                Nobody on {activeWard} is free. This is the best option, but also ask the nursing supervisor for a float nurse.
              </p>
            )}
            <ol className="mt-4 space-y-2">
              {result.recommendations.slice(0, 3).map((r, i) => (
                <li key={r.nurse.id} className={cn("rounded-md border p-3", i === 0 ? "border-[#005859] bg-[#F1F8F7]" : "border-[#E1E6E1]")}>
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-sm font-medium text-[#08242d]">
                        {i === 0 && <Sparkles className="h-3.5 w-3.5 text-[#005859]" />}
                        {r.nurse.name}
                        {i === 0 && <span className="rounded bg-[#005859] px-1.5 py-0.5 text-[10px] font-semibold text-white">Best choice</span>}
                      </div>
                      <p className="mt-0.5 text-[11px] text-[#64766E]">{plainWhy(r)}</p>
                    </div>
                    <Button size="sm" disabled={sending === r.nurse.id} onClick={() => void assign(r.nurse)} className="h-7 shrink-0 bg-[#005859] text-[11px] text-white hover:bg-[#1b3d36]">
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
              <p className="text-[11px] font-medium text-[#64766E]">Not asked</p>
              <ul className="mt-1 space-y-0.5">
                {result.excluded.map((e) => (
                  <li key={e.nurse.id} className="text-[11px] text-[#8A9A92]">{e.nurse.name}: {plainExclusion(e.reason)}</li>
                ))}
              </ul>
            </div>
          )}
          <p className="mt-4 flex items-start gap-1.5 text-[11px] text-[#8A9A92]">
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" /> We pick the nurse with the most room who has done the least heavy work today. Overloaded or resting nurses are not asked. You decide.
          </p>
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
  const parts = [r.capacity.colour === "green" ? "Has room" : "Busy, but the best available"];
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
