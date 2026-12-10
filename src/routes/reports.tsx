import { createFileRoute } from "@tanstack/react-router";
import { CalendarClock, Download, FileText, Lock, RefreshCw, ShieldAlert } from "lucide-react";
import { useMemo, useState } from "react";
import { AppShell } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { computeCapacity } from "@/lib/capacity";
import { demoShift } from "@/lib/capacity-demo";
import { buildReport, demoRecords, presetRange, type NurseReport, type ReportRange } from "@/lib/nurse-report";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/reports")({
  head: () => ({ meta: [{ title: "Nurse reports — NurseCare Monitor" }, { name: "description", content: "Automatic and on-demand reports for each nurse." }] }),
  component: () => (
    <AppShell title="Nurse reports">
      <ReportsPage />
    </AppShell>
  ),
});

type Viewer = "manager" | "nurse";
type Preset = "shift" | "weekly" | "monthly" | "custom";
interface LogEntry { id: string; nurse: string; range: ReportRange; by: string; at: string }

const pct = (x: number | null) => (x === null ? "—" : `${Math.round(x * 100)}%`);
const fmtDate = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

function ReportsPage() {
  const { isDemoMode, user } = useStore();
  const demo = Boolean(isDemoMode || user?.isDemo);
  if (!demo) {
    return (
      <div className="rounded-lg border border-[#E1E6E1] bg-white p-6 text-sm text-[#64766E] shadow-xs">
        <h1 className="text-base font-semibold text-[#08242d]">Nurse reports</h1>
        <p className="mt-2">Reports are built from workload, duty and capacity records. This hospital does not record workload yet, so reports will be available once the pilot starts recording shifts. Open the demo workspace to see a sample.</p>
      </div>
    );
  }
  return <DemoReports viewerName={user?.full_name ?? "Demo supervisor"} />;
}

function DemoReports({ viewerName }: { viewerName: string }) {
  const shift = useMemo(() => demoShift(), []);
  const [nurseId, setNurseId] = useState(shift[0]!.id);
  const [viewer, setViewer] = useState<Viewer>("manager");
  const [consent, setConsent] = useState<Record<string, boolean>>({});
  const [preset, setPreset] = useState<Preset>("weekly");
  const [custom, setCustom] = useState<ReportRange>(presetRange("weekly"));
  const [shown, setShown] = useState<{ kind: NurseReport["kind"]; range: ReportRange; by: string; at: number } | null>(null);
  const [log, setLog] = useState<LogEntry[]>([]);

  const nurse = shift.find((n) => n.id === nurseId) ?? shift[0]!;
  const wardNurses = shift.filter((n) => n.ward === nurse.ward);
  const loadOf = (id: string) => {
    const n = shift.find((x) => x.id === id)!;
    return Math.min(0.95, Math.max(0.15, (100 - computeCapacity(n).score) / 100));
  };
  const records = useMemo(() => demoRecords(nurse.id, loadOf(nurse.id)), [nurse.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const make = (kind: NurseReport["kind"], range: ReportRange, by: string, at: number) => {
    const wardHeavy = wardNurses.map((n) => {
      const recs = demoRecords(n.id, loadOf(n.id)).filter((d) => d.date >= range.from && d.date <= range.to && d.hours > 0);
      return recs.length ? recs.reduce((s, d) => s + d.heavyTasks, 0) / recs.length : 0;
    });
    const avg = wardHeavy.length ? wardHeavy.reduce((a, b) => a + b, 0) / wardHeavy.length : null;
    return buildReport({ nurseName: nurse.name, ward: nurse.ward, records, wardHeavyPerShift: avg, range, kind, generatedBy: by, consentToShareFlag: consent[nurse.id] ?? false, now: at });
  };

  const auto = [
    { kind: "weekly" as const, range: presetRange("weekly"), label: "Weekly report" },
    { kind: "monthly" as const, range: presetRange("monthly"), label: "Monthly report" },
  ];
  const report = shown ? make(shown.kind, shown.range, shown.by, shown.at) : null;

  const generate = () => {
    const range = preset === "custom" ? custom : presetRange(preset);
    if (range.from > range.to) return;
    const by = viewer === "nurse" ? `${nurse.name} (self)` : viewerName;
    setShown({ kind: "manual", range, by, at: Date.now() });
    setLog((l) => [{ id: crypto.randomUUID(), nurse: nurse.name, range, by, at: new Date().toISOString() }, ...l].slice(0, 20));
  };

  return (
    <div className="space-y-6">
      <style>{`@media print { body * { visibility: hidden !important; } .nc-print, .nc-print * { visibility: visible !important; } .nc-print { position: absolute; inset: 0 auto auto 0; width: 100%; box-shadow: none !important; border: 0 !important; } .nc-noprint { display: none !important; } }`}</style>

      <div className="nc-noprint">
        <h1 className="text-base font-semibold text-[#08242d]">Nurse reports</h1>
        <p className="mt-0.5 text-xs text-[#64766E]">Generated automatically every week and month, or on demand for any period. Managers see workload and duty; wellbeing stays with the nurse.</p>
        <p className="mt-1 text-[11px] text-[#8A9A92]">Demonstration data for fictional nurses. Not live records.</p>
      </div>

      <div className="nc-noprint grid grid-cols-1 gap-4 lg:grid-cols-12">
        <section className="space-y-3 rounded-lg border border-[#E1E6E1] bg-white p-4 shadow-xs lg:col-span-5">
          <label className="block text-[11px] font-medium text-[#64766E]">Nurse
            <select className="mt-1 h-8 w-full rounded-md border border-[#E1E6E1] bg-white px-2 text-xs text-[#08242d]" value={nurseId} onChange={(e) => { setNurseId(e.target.value); setShown(null); }}>
              {shift.map((n) => <option key={n.id} value={n.id}>{n.name} · {n.ward}</option>)}
            </select>
          </label>
          <div>
            <span className="text-[11px] font-medium text-[#64766E]">Viewing as</span>
            <div className="mt-1 inline-flex rounded-md border border-[#E1E6E1] p-0.5 text-xs" role="group">
              {(["manager", "nurse"] as const).map((v) => (
                <button key={v} type="button" aria-pressed={viewer === v} onClick={() => setViewer(v)} className={cn("rounded px-2.5 py-1", viewer === v ? "bg-[#005859] text-white" : "text-[#08242d]")}>
                  {v === "manager" ? "Charge nurse / director" : "The nurse herself"}
                </button>
              ))}
            </div>
          </div>
          <label className="flex items-center gap-2 text-xs text-[#08242d]">
            <input type="checkbox" checked={consent[nurse.id] ?? false} onChange={(e) => setConsent((c) => ({ ...c, [nurse.id]: e.target.checked }))} />
            Nurse consents to share a strain flag with managers
          </label>

          <div className="border-t border-[#E1E6E1] pt-3">
            <h2 className="flex items-center gap-1.5 text-sm font-semibold text-[#08242d]"><CalendarClock className="h-4 w-4 text-[#005859]" /> Automatic reports</h2>
            <ul className="mt-2 space-y-1">
              {auto.map((a) => (
                <li key={a.kind} className="flex items-center justify-between text-xs">
                  <span>{a.label} <span className="text-[#8A9A92]">({fmtDate(a.range.from)} to {fmtDate(a.range.to)})</span></span>
                  <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => setShown({ kind: a.kind, range: a.range, by: "NurseCare (automatic)", at: Date.now() })}>Open</Button>
                </li>
              ))}
            </ul>
          </div>

          <div className="border-t border-[#E1E6E1] pt-3">
            <h2 className="flex items-center gap-1.5 text-sm font-semibold text-[#08242d]"><RefreshCw className="h-4 w-4 text-[#005859]" /> Generate a report now</h2>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <label className="col-span-2 text-[11px] font-medium text-[#64766E]">Period
                <select className="mt-1 h-8 w-full rounded-md border border-[#E1E6E1] bg-white px-2 text-xs" value={preset} onChange={(e) => setPreset(e.target.value as Preset)}>
                  <option value="shift">Last shift (yesterday)</option>
                  <option value="weekly">Last 7 days</option>
                  <option value="monthly">Last 30 days</option>
                  <option value="custom">Custom dates</option>
                </select>
              </label>
              {preset === "custom" && (
                <>
                  <label className="text-[11px] font-medium text-[#64766E]">From<input type="date" className="mt-1 h-8 w-full rounded-md border border-[#E1E6E1] px-2 text-xs" value={custom.from} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} /></label>
                  <label className="text-[11px] font-medium text-[#64766E]">To<input type="date" className="mt-1 h-8 w-full rounded-md border border-[#E1E6E1] px-2 text-xs" value={custom.to} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} /></label>
                </>
              )}
            </div>
            {preset === "custom" && custom.from > custom.to && <p className="mt-1 text-[11px] text-[#A3283A]">"From" must be before "To".</p>}
            <Button className="mt-3 h-8 w-full bg-[#005859] text-xs text-white hover:bg-[#1b3d36]" onClick={generate}><FileText className="mr-1.5 h-4 w-4" /> Generate report</Button>
          </div>

          {log.length > 0 && (
            <div className="border-t border-[#E1E6E1] pt-3">
              <h2 className="text-[11px] font-semibold uppercase text-[#64766E]">Manual report log</h2>
              <ul className="mt-1 space-y-0.5">
                {log.map((l) => (
                  <li key={l.id} className="text-[11px] text-[#64766E]">{new Date(l.at).toLocaleTimeString()} · {l.by} generated {l.nurse} ({fmtDate(l.range.from)} to {fmtDate(l.range.to)})</li>
                ))}
              </ul>
            </div>
          )}
        </section>

        <div className="lg:col-span-7">
          {report ? <ReportView report={report} viewer={viewer} /> : (
            <div className="grid h-full min-h-48 place-items-center rounded-lg border border-dashed border-[#C9D3CE] bg-white p-6 text-center text-xs text-[#8A9A92]">Open an automatic report or generate one.</div>
          )}
        </div>
      </div>

      {report && <div className="hidden print:block"><ReportView report={report} viewer={viewer} printing /></div>}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-md border border-[#E1E6E1] bg-[#FAFBF9] p-2">
      <div className="text-[10px] font-medium uppercase text-[#64766E]">{label}</div>
      <div className="mt-0.5 font-mono text-sm font-semibold text-[#08242d]">{value}</div>
    </div>
  );
}

function ReportView({ report: r, viewer, printing = false }: { report: NurseReport; viewer: Viewer; printing?: boolean }) {
  const d = r.duty, w = r.wellbeing;
  const kindLabel = r.kind === "manual" ? "On-demand report" : r.kind === "weekly" ? "Weekly report" : "Monthly report";
  return (
    <article className={cn("rounded-lg border border-[#E1E6E1] bg-white p-5 shadow-xs", printing && "nc-print")}>
      <header className="flex flex-wrap items-start justify-between gap-2 border-b border-[#E1E6E1] pb-3">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[#005859]">NurseCare Monitor · {kindLabel}</div>
          <h2 className="mt-0.5 text-lg font-semibold text-[#08242d]">{r.nurseName}</h2>
          <p className="text-xs text-[#64766E]">{r.ward} · {fmtDate(r.range.from)} to {fmtDate(r.range.to)}</p>
        </div>
        {!printing && (
          <Button size="sm" variant="outline" className="nc-noprint h-8 text-xs" onClick={() => window.print()}><Download className="mr-1.5 h-4 w-4" /> Download PDF</Button>
        )}
      </header>

      <p className="mt-3 rounded-md bg-[#F1F8F7] p-3 text-sm text-[#08242d]"><strong>Summary:</strong> {viewer === "manager" ? managerSummary(r) : r.summary}</p>

      <h3 className="mt-4 text-sm font-semibold text-[#08242d]">Workload and duty</h3>
      <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Shifts" value={d.shifts} />
        <Stat label="Hours" value={d.hours} />
        <Stat label="Overtime" value={`${d.overtimeHours} h`} />
        <Stat label="Patients" value={d.patients} />
        <Stat label="Tasks done" value={d.tasksDone} />
        <Stat label="Heavy tasks" value={d.heavyTasks} />
        <Stat label="Heavy vs ward" value={d.heavyVsWard === null ? "—" : `${d.heavyVsWard >= 1 ? "+" : "−"}${Math.round(Math.abs(d.heavyVsWard - 1) * 100)}%`} />
        <Stat label="Help accepted / declined" value={`${d.helpAccepted} / ${d.helpDeclined}`} />
        <Stat label="Requests on time" value={pct(d.onTimeRate)} />
        <Stat label="Missed rounds" value={d.missedRounds} />
        <Stat label="Patient 👍 rate" value={pct(d.thumbsUpRate)} />
      </div>

      <h3 className="mt-4 flex items-center gap-1.5 text-sm font-semibold text-[#08242d]">Wellbeing {viewer === "manager" && <Lock className="h-3.5 w-3.5 text-[#64766E]" />}</h3>
      {viewer === "nurse" ? (
        <>
          <div className="mt-2 flex h-3 overflow-hidden rounded-full" aria-label="Time in green, amber and red">
            <span className="bg-[#2E9E6B]" style={{ flex: w.greenShare }} />
            <span className="bg-[#F7A936]" style={{ flex: w.amberShare }} />
            <span className="bg-[#C24152]" style={{ flex: w.redShare }} />
          </div>
          <p className="mt-1 text-[11px] text-[#64766E]">Green {pct(w.greenShare)} · Amber {pct(w.amberShare)} · Red {pct(w.redShare)}</p>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label="Red shifts in a row" value={w.redShiftStreak} />
            <Stat label="Missed breaks" value={w.missedBreaks} />
            <Stat label="Times protected" value={w.timesProtected} />
            <Stat label="SOS events" value={w.sosEvents} />
          </div>
          <p className="mt-2 text-xs text-[#64766E]">Trend: <strong className="text-[#08242d]">{w.trend}</strong>. Only you can see this part.</p>
        </>
      ) : r.managerFlag ? (
        <p className="mt-2 flex items-start gap-2 rounded-md border border-[#F7A936]/50 bg-[#FDF2DE] p-3 text-xs text-[#9A6410]"><ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" /> {r.managerFlag} (shared with the nurse's consent)</p>
      ) : (
        <p className="mt-2 text-xs text-[#64766E]">Private to the nurse. Stress and health data are never shown to managers or used for performance reviews.</p>
      )}

      <footer className="mt-4 border-t border-[#E1E6E1] pt-2 text-[10px] text-[#8A9A92]">
        Generated {new Date(r.generatedAt).toLocaleString()} by {r.generatedBy}. Workload and duty records may be used for performance reviews; stress and health data never.
      </footer>
    </article>
  );
}

/** Manager summary leaves out wellbeing details (red streaks, protection) that belong to the nurse. */
function managerSummary(r: NurseReport) {
  const d = r.duty;
  if (d.shifts === 0) return "No shifts recorded in this period.";
  const parts: string[] = [`${d.shifts} shifts, ${d.hours} hours`];
  if (d.heavyVsWard !== null && Math.abs(d.heavyVsWard - 1) >= 0.15) parts.push(`${Math.round(Math.abs(d.heavyVsWard - 1) * 100)}% ${d.heavyVsWard > 1 ? "more" : "less"} heavy work than the ward average`);
  if (d.overtimeHours > 0) parts.push(`${d.overtimeHours} hours of overtime`);
  if (d.onTimeRate !== null) parts.push(`${pct(d.onTimeRate)} of patient requests answered on time`);
  return `${parts.join("; ")}.`;
}
