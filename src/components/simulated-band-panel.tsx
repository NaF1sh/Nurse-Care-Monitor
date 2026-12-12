import { Link } from "@tanstack/react-router";
import { Watch } from "lucide-react";
import { toast } from "sonner";
import { useUiText } from "@/lib/i18n";
import { useDataScope, useDemoBand, useSetSimulatedBandLink, useSimulatedBands } from "@/lib/queries";
import { availableBandCodes, relabelForHospital, SIMULATED_LABEL, SIMULATED_NOTE } from "@/lib/simulated-bands";

const LEVEL: Record<string, string> = { normal: "Normal", moderate: "Moderate", high: "High (ALERT)" };

/**
 * Simulated band for one nurse of a TEST hospital (migration 0009). Renders nothing in real hospitals
 * and the demo workspace. Supervisors act on alerts with the existing support action form below.
 */
export function SimulatedBandPanel({ nurseId }: { nurseId: string }) {
  const ui = useUiText();
  const scope = useDataScope();
  const sim = useSimulatedBands();
  const link = sim.links.find((l) => l.nurse_id === nurseId) ?? null;
  const bands = useDemoBand(sim.enabled);
  const setLink = useSetSimulatedBandLink();
  if (!sim.enabled) return null;

  const canManage = scope.role === "hospital_admin" || scope.role === "supervisor";
  const band = link ? (bands.data ?? []).find((b) => b.code === link.band_code) : undefined;
  const codes = availableBandCodes((bands.data ?? []).map((b) => b.code), sim.links, nurseId);
  const fresh = band?.result_at ? Date.now() - Date.parse(band.result_at) < 5 * 60_000 : false;
  const change = (code: string | null) =>
    setLink.mutate({ nurseId, code }, {
      onSuccess: () => toast.success(code ? `Linked to simulated band ${code}` : "Simulated band removed"),
      onError: (e) => toast.error(e instanceof Error ? e.message : "Could not change the simulated band"),
    });

  return (
    <section aria-label={ui(SIMULATED_LABEL)} className="rounded-2xl border border-dashed border-[#B9C6D3] bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 text-sm font-extrabold text-[#08242d]">
          <Watch className="h-4 w-4" /> {ui(SIMULATED_LABEL)}
          <span className="rounded bg-[#EEF2F6] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#64748B]">{ui("Test hospital")}</span>
        </h3>
        {canManage && (
          <label className="flex items-center gap-2 text-xs text-[#475569]">
            {ui("Band")}
            <select
              className="rounded-md border border-[#E2E7EF] px-2 py-1 text-xs"
              value={link?.band_code ?? ""}
              disabled={setLink.isPending}
              onChange={(e) => change(e.target.value || null)}
            >
              <option value="">{ui("None")}</option>
              {codes.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
        )}
      </div>
      <p className="mt-2 text-xs text-[#64748B]">{ui(SIMULATED_NOTE)}</p>
      {link && band ? (
        <p className="mt-3 text-sm text-[#08242d]">
          {band.phase === "calibrating" ? ui("Calibrating (about 5 minutes of simulated readings).")
            : band.phase !== "prediction" ? ui("Waiting for the model.")
            : band.stress_level && fresh ? <>{ui("Latest model result on simulated readings: ")}<strong>{ui(LEVEL[band.stress_level] ?? band.stress_level)}</strong>{band.result_at ? ` · ${new Date(band.result_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : ""}</>
            : ui("No fresh model result in the last 5 minutes.")}
          {" "}<Link to="/bands" className="text-xs text-[#0f766e] underline">{ui("Graphs and simulated stress/rest controls")}</Link>
        </p>
      ) : (
        <p className="mt-3 text-sm text-[#64748B]">{ui(canManage ? "Not linked. Choose a band to start simulated monitoring for this test nurse." : "Not linked to a simulated band.")}</p>
      )}
      {link && <p className="mt-2 text-xs text-[#64748B]">{ui("To act on an alert, record a support action below and opt in to notify the nurse in her app; push messages use Notifications. Each step needs your explicit approval.")}</p>}
    </section>
  );
}

/** Overview strip for a TEST hospital: each linked test nurse's latest simulated-band model result. */
export function SimulatedBandsSummary() {
  const ui = useUiText();
  const sim = useSimulatedBands();
  const bands = useDemoBand(sim.enabled && sim.links.length > 0);
  if (!sim.enabled) return null;
  const rows = relabelForHospital(bands.data ?? [], sim.links);
  return (
    <section aria-label={ui("Simulated monitoring")} className="mb-4 rounded-2xl border border-dashed border-[#B9C6D3] bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-extrabold text-[#08242d]"><Watch className="h-4 w-4" /> {ui("Simulated monitoring (test hospital)")}</h2>
        <Link to="/bands" className="text-xs text-[#0f766e] underline">{ui("Live bands")}</Link>
      </div>
      <p className="mt-1 text-xs text-[#64748B]">{ui(SIMULATED_NOTE)}</p>
      {rows.length === 0 ? (
        <p className="mt-2 text-sm text-[#64748B]">{ui("No test nurse is linked to a simulated band yet. Link one from the nurse's profile.")}</p>
      ) : (
        <ul className="mt-2 flex flex-wrap gap-2">
          {rows.map((r) => {
            const fresh = r.phase === "prediction" && r.stress_level && r.result_at && Date.now() - Date.parse(r.result_at) < 5 * 60_000;
            return (
              <li key={r.code}>
                <Link to="/nurses/$id" params={{ id: r.nurse_id }} className="inline-flex items-center gap-2 rounded-lg border border-[#E2E7EF] px-2.5 py-1.5 text-xs hover:bg-[#F1F5F9]">
                  <strong className="text-[#08242d]">{r.name}</strong>
                  <span className="text-[#64748B]">{r.code}</span>
                  <span className={r.stress_level === "high" && fresh ? "font-semibold text-[#B42318]" : "text-[#475569]"}>
                    {r.phase === "calibrating" ? ui("Calibrating") : fresh ? ui(LEVEL[r.stress_level!] ?? "") : ui("No fresh result")}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
