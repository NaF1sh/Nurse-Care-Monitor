import { useUiText } from "@/lib/i18n";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { Watch } from "lucide-react";
import { CartesianGrid, Legend, Line, LineChart, ReferenceArea, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AppShell } from "@/components/app-shell";
import { setDemoRest, setDemoStress, useDemoBand, useDemoBandHistory, useDemoRest, useSimulatedBands, type DemoBandPoint } from "@/lib/queries";
import { relabelForHospital, SIMULATED_LABEL, SIMULATED_NOTE } from "@/lib/simulated-bands";
import { toast } from "sonner";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/bands")({
  head: () => ({ meta: [{ title: "Live bands — NurseCare Monitor" }] }),
  component: () => <AppShell title="Live bands"><BandsPage /></AppShell>,
});

const NURSE_COLOR: Record<string, string> = { "N-001": "#CF6F6A", "N-002": "#E2A23B", "N-003": "#5FAE85", "N-004": "#3F6E8A", "N-005": "#9A7BC4" };
const LEVEL: Record<string, { label: string; chip: string }> = {
  normal: { label: "Normal", chip: "bg-[var(--lg-okbg)] text-[var(--lg-okt)]" },
  moderate: { label: "Moderate", chip: "bg-[var(--lg-warnbg)] text-[var(--lg-warnt)]" },
  high: { label: "High (ALERT)", chip: "bg-[var(--lg-badbg)] text-[var(--lg-badt)]" },
};
const LEVEL_Y: Record<string, number> = { normal: 1, moderate: 2, high: 3 };
const RANGES = [30, 90, 360] as const;
const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const axis = { fontSize: 10, fill: "#7D8C8E" };

function BandsPage() {
  const ui = useUiText();
  const { isDemoMode } = useStore();
  const [minutes, setMinutes] = useState<(typeof RANGES)[number]>(90);
  // Demo workspace: the five fictional band nurses. Test hospital: only bands linked to its own test nurses.
  const sim = useSimulatedBands();
  const testHospital = !isDemoMode && sim.enabled;
  const on = isDemoMode || testHospital;
  const state = useDemoBand(on);
  const rests = useDemoRest(on);
  const hist = useDemoBandHistory(on, minutes);
  const [busy, setBusy] = useState<string | null>(null);
  const control = async (code: string, action: "stress" | "rest" | "ready" | "calm", label: string) => {
    setBusy(code);
    try {
      if (action === "stress" || action === "calm") await setDemoStress(code, action === "stress");
      else await setDemoRest(code, action === "rest");
      await rests.refetch();
      toast.success(label, { description: "The band's simulated inputs change over about a minute; the AI model decides the stress level at its next result. The simulated band is shared with everyone viewing it." });
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not change the simulation"); }
    finally { setBusy(null); }
  };
  const [now, setNow] = useState(0);
  useEffect(() => { setNow(Date.now()); const t = setInterval(() => setNow(Date.now()), 5000); return () => clearInterval(t); }, []);

  const rows = useMemo(() => (testHospital ? relabelForHospital(state.data ?? [], sim.links) : (state.data ?? []).map((b) => ({ ...b, nurse_id: null as string | null }))), [testHospital, state.data, sim.links]);
  const byCode = useMemo(() => {
    const m = new Map<string, DemoBandPoint[]>();
    for (const p of hist.data ?? []) m.set(p.code, [...(m.get(p.code) ?? []), p]);
    return m;
  }, [hist.data]);

  // One row per minute with each nurse's AI probability, for the combined chart.
  const combined = useMemo(() => {
    const m = new Map<number, Record<string, number | null>>();
    for (const p of hist.data ?? []) {
      if (p.phase !== "prediction" || p.high_stress_probability == null) continue;
      const t = Math.floor(Date.parse(p.at) / 60_000) * 60_000;
      const row = m.get(t) ?? { t };
      row[p.code] = Math.round(p.high_stress_probability * 100);
      m.set(t, row);
    }
    return [...m.values()].sort((a, b) => (a["t"] ?? 0) - (b["t"] ?? 0));
  }, [hist.data]);

  if (!on) {
    return <p className="text-sm text-[var(--lg-muted)]">{ui(sim.isLoading ? "Loading…" : "Simulated bands are available in a test hospital or in the optional demo workspace. This hospital receives no simulated data.")}</p>;
  }

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--lg-line)] pb-4">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight text-[var(--lg-ink)]"><Watch className="h-6 w-6 text-[var(--lg-teal)]" />{ui(" Live bands")}</h1>
          <p className="mt-0.5 text-sm text-[var(--lg-muted)]">{ui(testHospital ? "Test nurses linked to a simulated band. Every minute the simulated readings go to the AI model; these graphs show what it sends and what the model decides." : "Five demo nurses wear a simulated band. Every minute their readings go to the AI model; these graphs show what it sends and what the model decides.")}</p>
          <p className="mt-1 text-xs text-[var(--lg-faint)]">{ui(testHospital ? `${SIMULATED_NOTE} Refreshes every 20 seconds.` : "Fictional nurses and simulated readings. Refreshes every 20 seconds.")}</p>
        </div>
        <div className="flex gap-1" role="group" aria-label={ui("Time range")}>
          {RANGES.map((r) => (
            <button key={r} type="button" onClick={() => setMinutes(r)} aria-pressed={minutes === r} className={cn("rounded-md border px-2.5 py-1 text-xs", minutes === r ? "border-[var(--lg-teal)] bg-[var(--lg-teal)] text-[var(--lg-on)]" : "border-[var(--lg-line)] text-[var(--lg-body)] hover:bg-[var(--lg-tealbg)]")}>
              {r < 60 ? `${r} min` : `${r / 60} h`}
            </button>
          ))}
        </div>
      </header>

      {testHospital && rows.length === 0 && (
        <div className="rounded-lg border border-[var(--lg-line)] bg-[var(--lg-surface)] p-3 text-sm text-[var(--lg-muted)]">{ui("No test nurse is linked to a simulated band yet. Open a nurse's profile and choose a band under Simulated band.")}</div>
      )}

      {hist.data === null && (
        <div className="rounded-lg border border-[var(--lg-warn)] bg-[var(--lg-warnbg)] p-3 text-sm text-[var(--lg-warnt)]">{ui(" Graph history is not switched on yet. Run ")}<code>{ui("drizzle/migrations/0004_demo_band_history.sql")}</code>{ui(" in the Supabase SQL editor; graphs fill in from the next minute. ")}</div>
      )}

      <section className="rounded-lg border border-[var(--lg-line)] bg-[var(--lg-surface)] p-4">
        <h2 className="text-sm font-semibold text-[var(--lg-ink)]">{ui("AI high-stress probability, all band nurses")}</h2>
        <p className="text-xs text-[var(--lg-muted)]">{ui("The model's own output each minute. Shaded: above 70% usually means high stress.")}</p>
        <div className="mt-3 h-64">
          {combined.length < 2 ? (
            <p className="flex h-full items-center justify-center text-sm text-[var(--lg-faint)]">{ui("Waiting for results… the first points appear within a few minutes.")}</p>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={combined} margin={{ top: 4, right: 8, left: -16, bottom: 0 }}>
                <CartesianGrid stroke="#8A9A9A22" vertical={false} />
                <ReferenceArea y1={70} y2={100} fill="#CF6F6A" fillOpacity={0.08} />
                <XAxis dataKey="t" type="number" domain={["dataMin", "dataMax"]} scale="time" tickFormatter={clock} tick={axis} />
                <YAxis domain={[0, 100]} tick={axis} unit="%" />
                <Tooltip labelFormatter={(t) => clock(Number(t))} formatter={(v) => `${v}%`} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                {rows.map((r) => (
                  <Line key={r.code} type="monotone" dataKey={r.code} name={r.name.replace("Demo Nurse ", "")} stroke={NURSE_COLOR[r.code]} strokeWidth={2} dot={false} connectNulls isAnimationActive={false} />
                ))}
              </LineChart>
            </ResponsiveContainer>
          )}
        </div>
      </section>

      <section className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {rows.map((r) => {
          const rest = rests.data?.find((x) => x.code === r.code);
          const restLeft = rest?.rest_until ? Math.max(0, Date.parse(rest.rest_until) - now) : 0;
          const pts = (byCode.get(r.code) ?? []).map((p) => ({
            t: Date.parse(p.at), hr: p.avg_hr, eda: p.avg_eda,
            // Older rows stored the model's ALERT as moderate; ALERT always means its high-stress alarm.
            level: p.phase === "prediction" && p.stress_level ? (p.model_state === "ALERT" ? 3 : LEVEL_Y[p.stress_level] ?? null) : null,
          }));
          const lv = r.stress_level ? LEVEL[r.stress_level] : null;
          const lastPt = (byCode.get(r.code) ?? []).at(-1);
          const unmapped = lastPt?.phase === "prediction" && !lastPt.stress_level && lastPt.model_state ? lastPt.model_state : null;
          const age = r.result_at && now ? Math.max(0, Math.round((now - Date.parse(r.result_at)) / 1000)) : null;
          return (
            <article key={r.code} className="rounded-lg border border-[var(--lg-line)] bg-[var(--lg-surface)] p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="h-3 w-3 rounded-full" style={{ background: NURSE_COLOR[r.code] }} />
                  <span className="font-semibold text-[var(--lg-ink)]">{r.name.replace("Demo Nurse ", "")}</span>
                  <span className="text-xs text-[var(--lg-muted)]">{r.ward}</span>
                  {r.nurse_id && <span className="rounded border border-dashed border-[var(--lg-line2)] px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-[var(--lg-muted)]">{ui(SIMULATED_LABEL)} {r.code}</span>}
                  {r.nurse_id && <Link to="/nurses/$id" params={{ id: r.nurse_id }} className="text-xs text-[var(--lg-teal)] underline">{ui("Profile & support")}</Link>}
                </div>
                <div className="flex items-center gap-2 text-xs">
                  {r.phase === "calibrating" ? <span className="rounded bg-[var(--lg-infobg)] px-1.5 py-0.5 text-[var(--lg-infot)]">{ui("Calibrating")}</span>
                    : r.phase === "error" ? <span className="rounded bg-[var(--lg-warnbg)] px-1.5 py-0.5 text-[var(--lg-warnt)]">{ui("Waiting for model")}</span>
                    : lv && <span className={cn("rounded px-1.5 py-0.5 font-semibold", lv.chip)}>{ui(lv.label)}{ui(" stress")}</span>}
                  {unmapped && <span title={ui("The model returned a label this website does not map to a level yet")} className="rounded border border-[var(--lg-line)] px-1.5 py-0.5 text-[var(--lg-muted)]">{ui("Model says: ")}{unmapped}</span>}
                  {age != null && <span className="text-[var(--lg-faint)]">{age < 90 ? `${age} s ago` : `${Math.round(age / 60)} min ago`}</span>}
                </div>
              </div>
              {(() => {
                const boostLeft = rest?.boost_until ? Math.max(0, Date.parse(rest.boost_until) - now) : 0;
                const off = busy !== null || r.phase !== "prediction";
                const btn = "rounded-md border px-2.5 py-1 text-xs font-medium disabled:opacity-50";
                return (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {r.code === "N-003" ? (
                      <span className="text-[11px] text-[var(--lg-faint)]">{ui(testHospital ? "This band is the calm control: its inputs are never raised." : "Fatema's band is the calm control: her inputs are never raised.")}</span>
                    ) : boostLeft > 0 ? (
                      <>
                        <span className="text-xs text-[var(--lg-bad)]">{ui("Stress raised · ")}{Math.ceil(boostLeft / 60000)}{ui(" min left")}</span>
                        <button type="button" disabled={off} onClick={() => void control(r.code, "rest", `${r.name.replace("Demo Nurse ", "")} sent to rest`)} className={cn(btn, "border-[var(--lg-teal)] bg-[var(--lg-teal)] text-[var(--lg-on)]")}>{ui("Send to rest (30 min)")}</button>
                        <button type="button" disabled={off} onClick={() => void control(r.code, "calm", "Raised stress stopped")} className={cn(btn, "border-[var(--lg-line2)] text-[var(--lg-body)]")}>{ui("Stop")}</button>
                      </>
                    ) : restLeft > 0 ? (
                      <button type="button" disabled={off} onClick={() => void control(r.code, "ready", "Rest ended")} className={cn(btn, "border-[var(--lg-line2)] text-[var(--lg-body)]")}>{ui("Nurse is ready")}</button>
                    ) : (
                      <>
                        <button type="button" disabled={off} onClick={() => void control(r.code, "stress", `Raising ${r.name.replace("Demo Nurse ", "")}'s stress`)} className={cn(btn, "border-[var(--lg-bad)] text-[var(--lg-bad)] hover:bg-[var(--lg-badbg)]")}>{ui(testHospital ? "Raise simulated stress" : "Raise stress (demo)")}</button>
                        <button type="button" disabled={off} onClick={() => void control(r.code, "rest", `${r.name.replace("Demo Nurse ", "")} sent to rest`)} className={cn(btn, "border-[var(--lg-line2)] text-[var(--lg-teal)]")}>{ui("Send to rest")}</button>
                      </>
                    )}
                    {r.phase !== "prediction" && r.code !== "N-003" && <span className="text-[11px] text-[var(--lg-faint)]">{ui("Available once calibration is done.")}</span>}
                  </div>
                );
              })()}
              {restLeft > 0 && <p className="mt-3 text-xs text-[var(--lg-teal)]">{ui("Simulated recovery · ")}{Math.ceil(restLeft / 60000)}{ui(" min rest remaining. Inputs settle gradually; the AI decides the stress level.")}</p>}
              {pts.length < 2 ? (
                <p className="mt-6 mb-4 text-center text-xs text-[var(--lg-faint)]">{ui("No graph data yet.")}</p>
              ) : (
                <div className="mt-2 grid grid-cols-1 gap-1">
                  <MiniChart title={ui("AI stress level (model result)")} data={pts} dataKey="level" color={NURSE_COLOR[r.code]!} domain={[0.5, 3.5]} ticks={[1, 2, 3]} fmt={(v) => ["", "Normal", "Moderate", "High"][v] ?? ""} step />
                  <MiniChart title={ui("AI high-stress probability (%)")} data={(byCode.get(r.code) ?? []).map((p) => ({ t: Date.parse(p.at), p: p.high_stress_probability == null ? null : Math.round(p.high_stress_probability * 100) }))} dataKey="p" color={NURSE_COLOR[r.code]!} domain={[0, 100]} />
                  <MiniChart title={ui("Heart rate sent (bpm, avg per minute)")} data={pts} dataKey="hr" color="#CF6F6A" />
                  <MiniChart title={ui("Skin conductance / EDA sent (µS)")} data={pts} dataKey="eda" color="#3F6E8A" />
                </div>
              )}
            </article>
          );
        })}
      </section>
      <p className="text-xs text-[var(--lg-faint)]">{ui("Status on ")}<Link to="/" className="underline">{ui("Ward now")}</Link>{ui(" and alerts in the ")}<Link to="/feed" className="underline">{ui("Live feed")}</Link>{ui(" come from the same results.")}</p>
    </div>
  );
}

function MiniChart({ title, data, dataKey, color, domain, ticks, fmt, step }: { title: string; data: Record<string, number | null | undefined>[]; dataKey: string; color: string; domain?: [number, number]; ticks?: number[]; fmt?: (v: number) => string; step?: boolean }) {
  return (
    <figure>
      <figcaption className="text-[11px] text-[var(--lg-muted)]">{title}</figcaption>
      <div className="h-24">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 4, right: 8, left: fmt ? 8 : -18, bottom: 0 }}>
            <CartesianGrid stroke="#8A9A9A22" vertical={false} />
            <XAxis dataKey="t" type="number" domain={["dataMin", "dataMax"]} scale="time" tickFormatter={clock} tick={axis} />
            <YAxis domain={domain ?? ["auto", "auto"]} {...(ticks ? { ticks } : {})} {...(fmt ? { tickFormatter: fmt } : {})} tick={axis} width={fmt ? 62 : 40} />
            <Tooltip labelFormatter={(t) => clock(Number(t))} formatter={(v) => (fmt ? fmt(Number(v)) : String(v))} />
            <Line type={step ? "stepAfter" : "monotone"} dataKey={dataKey} stroke={color} strokeWidth={2} dot={false} connectNulls={!step} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </figure>
  );
}
