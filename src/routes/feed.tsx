import { useUiText } from "@/lib/i18n";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Radio } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { LEVEL_STYLE } from "@/components/live-alerts";
import { playSound, pushAlert, useLiveAlerts, type AlertLevel } from "@/lib/live-alerts";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";
import { useDemoBand, useSimulatedBands } from "@/lib/queries";
import { relabelForHospital, SIMULATED_NOTE } from "@/lib/simulated-bands";

export const Route = createFileRoute("/feed")({
  head: () => ({ meta: [{ title: "Live feed — NurseCare Monitor" }] }),
  component: FeedPage,
});

const FILTERS: { id: "all" | AlertLevel; label: string }[] = [
  { id: "all", label: "Everything" }, { id: "urgent", label: "Urgent" }, { id: "warning", label: "Watch" }, { id: "info", label: "Updates" }, { id: "good", label: "Good news" },
];

function ago(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} h ago`;
}

function FeedPage() {
  const ui = useUiText();
  const { isDemoMode } = useStore();
  const alerts = useLiveAlerts();
  const sim = useSimulatedBands();
  const testHospital = !isDemoMode && sim.enabled;
  const bands = useDemoBand(isDemoMode || testHospital);
  const linked = testHospital ? relabelForHospital(bands.data ?? [], sim.links) : [];
  const [filter, setFilter] = useState<"all" | AlertLevel>("all");
  const [now, setNow] = useState(0);
  useEffect(() => { setNow(Date.now()); const t = setInterval(() => setNow(Date.now()), 5000); return () => clearInterval(t); }, []);
  const shown = alerts.filter((a) => filter === "all" || a.level === filter);

  return (
    <AppShell title={ui("Live feed")}>
      <header className="mb-5">
        <h1 className="flex items-center gap-2 text-2xl font-semibold text-[var(--lg-ink)]"><Radio className="h-6 w-6 text-[var(--lg-teal)]" />{ui(" Live feed")}</h1>
        <p className="mt-1 text-sm text-[var(--lg-muted)]">{ui("Everything happening on the wards, newest first. Urgent alerts also pop up and chime on every page.")}</p>
        {isDemoMode ? (
          <p className="mt-1 text-xs text-[var(--lg-faint)]">{ui("Demo: alerts follow fresh AI results from Live bands. Repeated readings at the same level do not create new alerts. ")}{bands.isFetching ? "Checking band results…" : `${(bands.data ?? []).filter((b) => b.phase === "prediction" && b.result_at && now - Date.parse(b.result_at) < 300000).length} bands have recent predictions.`}</p>
        ) : testHospital ? (
          <p className="mt-1 text-xs text-[var(--lg-faint)]">{ui("Test hospital: alerts marked [Simulated] follow fresh AI results for test nurses linked to a simulated band. ")}{SIMULATED_NOTE} {linked.filter((b) => b.phase === "prediction" && b.result_at && now - Date.parse(b.result_at) < 300000).length} of {linked.length} linked bands have recent predictions.</p>
        ) : (
          <p className="mt-1 text-xs text-[var(--lg-faint)]">{ui("Live events from the bands appear here once streaming is switched on for your hospital.")}</p>
        )}
      </header>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        {FILTERS.map((f) => (
          <button key={f.id} type="button" onClick={() => setFilter(f.id)} className={cn("rounded-full border px-3 py-1.5 text-sm", filter === f.id ? "border-[var(--lg-teal)] bg-[var(--lg-teal)] text-[var(--lg-on)]" : "border-[var(--lg-line)] text-[var(--lg-body)] hover:bg-[var(--lg-tealbg)]")}>{ui(f.label)}</button>
        ))}
        <span className="flex-1" />
        <button type="button" onClick={() => playSound("urgent")} className="rounded-lg border border-[var(--lg-line)] px-3 py-1.5 text-sm text-[var(--lg-teal)] hover:bg-[var(--lg-tealbg)]">{ui("Test sound")}</button>
        {isDemoMode && (
          <button type="button" onClick={() => pushAlert({ level: "urgent", title: "TEST: SOS from Ayesha", detail: "Manually simulated SOS. This is not a band-model alert.", ward: "ICU", href: "/" })} className="rounded-lg bg-[var(--lg-bad)] px-3 py-1.5 text-sm font-medium text-[var(--lg-on)]">{ui("Simulate SOS")}</button>
        )}
      </div>

      {shown.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--lg-line)] bg-[var(--lg-surface)] p-10 text-center">
          <p className="font-medium text-[var(--lg-ink)]">{ui("All quiet for now")}</p>
          <p className="mt-1 text-sm text-[var(--lg-muted)]">{ui("New events will appear here as they happen. You can keep using other pages; alerts follow you.")}</p>
          <Link to="/" className="mt-3 inline-block text-sm text-[var(--lg-teal)] underline">{ui("Go to Ward now")}</Link>
        </div>
      ) : (
        <ol className="space-y-2">
          {shown.map((a) => {
            const s = LEVEL_STYLE[a.level];
            const Icon = s.icon;
            return (
              <li key={a.id} className="flex items-start gap-3 rounded-xl border border-[var(--lg-line)] bg-[var(--lg-surface)] p-3">
                <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-full border", s.box)}><Icon className="h-4 w-4" /></span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-[var(--lg-ink)]">{a.title}</p>
                  <p className="text-sm text-[var(--lg-body)]">{a.detail}</p>
                  <p className="mt-0.5 text-xs text-[var(--lg-faint)]">{ui(s.label)} · {a.ward} · {now ? ago(now - a.at) : ""}</p>
                </div>
                {a.href && <Link to={a.href} className="shrink-0 rounded-lg border border-[var(--lg-line)] px-2.5 py-1 text-xs text-[var(--lg-teal)] hover:bg-[var(--lg-tealbg)]">{ui("Open")}</Link>}
              </li>
            );
          })}
        </ol>
      )}
    </AppShell>
  );
}
