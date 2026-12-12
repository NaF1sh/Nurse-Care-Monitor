import { useUiText } from "@/lib/i18n";
import { Link } from "@tanstack/react-router";
import { AlertTriangle, BellRing, CheckCircle2, Info, Siren, Volume2, VolumeX, X } from "lucide-react";
import { useEffect } from "react";
import { dismissToast, loadMuted, setMuted, useMuted, useToasts, type AlertLevel } from "@/lib/live-alerts";
import { cn } from "@/lib/utils";
import { applyServerBand, applyTestHospitalBand } from "@/lib/sim-bridge";
import { useDemoBand, useSimulatedBands } from "@/lib/queries";
import { relabelForHospital } from "@/lib/simulated-bands";

export const LEVEL_STYLE: Record<AlertLevel, { box: string; icon: typeof Info; label: string }> = {
  urgent: { box: "border-[var(--lg-bad)] bg-[var(--lg-badbg)] text-[var(--lg-badt)]", icon: Siren, label: "Urgent" },
  warning: { box: "border-[var(--lg-warn)] bg-[var(--lg-warnbg)] text-[var(--lg-warnt)]", icon: AlertTriangle, label: "Watch" },
  info: { box: "border-[var(--lg-line)] bg-[var(--lg-tealbg)] text-[var(--lg-teal)]", icon: Info, label: "Update" },
  good: { box: "border-[var(--lg-ok)] bg-[var(--lg-okbg)] text-[var(--lg-okt)]", icon: CheckCircle2, label: "Good" },
};

/** Pop-up alerts in the corner of every page. Mounted once by AppShell. */
export function LiveAlertToasts({ demo }: { demo: boolean }) {
  const ui = useUiText();
  const toasts = useToasts();
  useEffect(() => { loadMuted(); }, []);
  // Always-on band simulation results on every page: the demo's fictional nurses, or in a test
  // hospital only the bands linked to its own test nurses (labelled simulated).
  const sim = useSimulatedBands();
  const testHospital = !demo && sim.enabled && sim.links.length > 0;
  const band = useDemoBand(demo || testHospital);
  useEffect(() => { if (demo && band.data) applyServerBand(band.data); }, [demo, band.data]);
  useEffect(() => { if (testHospital && band.data) applyTestHospitalBand(relabelForHospital(band.data, sim.links)); }, [testHospital, band.data, sim.links]);

  return (
    <div aria-live="polite" className="pointer-events-none fixed right-4 bottom-4 z-[80] flex w-[340px] max-w-[calc(100vw-2rem)] flex-col gap-2">
      {toasts.map((t) => {
        const s = LEVEL_STYLE[t.level];
        const Icon = s.icon;
        return (
          <div key={t.id} role={t.level === "urgent" ? "alert" : "status"} className={cn("pointer-events-auto animate-in slide-in-from-right-4 fade-in rounded-xl border p-3 shadow-lg", s.box, t.level === "urgent" && "ring-2 ring-[var(--lg-bad)]/40")}>
            <div className="flex items-start gap-2.5">
              <Icon className={cn("mt-0.5 h-5 w-5 shrink-0", t.level === "urgent" && "animate-pulse")} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold">{t.title}</p>
                <p className="text-xs opacity-90">{t.detail}</p>
                <p className="mt-1 text-[11px] opacity-75">{t.ward}{ui(" · just now")}{t.href && <> · <Link to={t.href} className="underline" onClick={() => dismissToast(t.id)}>{ui("Open")}</Link></>}</p>
              </div>
              <button type="button" aria-label={ui("Dismiss")} onClick={() => dismissToast(t.id)} className="opacity-70 hover:opacity-100"><X className="h-4 w-4" /></button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Header button: turn alert sounds on or off. */
export function SoundToggle() {
  const muted = useMuted();
  return (
    <button type="button" onClick={() => setMuted(!muted)} aria-pressed={!muted} title={muted ? "Alert sounds off" : "Alert sounds on"} className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--lg-line)] text-[var(--lg-teal)] hover:bg-[var(--lg-tealbg)]">
      {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
    </button>
  );
}

export { BellRing };
