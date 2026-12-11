// Called once a minute by Supabase pg_cron (docs/demo-band-scheduler.md).
// Sends the next minute of simulated band readings for each fictional demo nurse to the
// model and stores the outcome. Logs bounded outcome fields only, never payloads or secrets.
import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";
import { addMinutes, calibrationDone, demoNurse, newSubjectId, planBatch, STALE_RUN_MS, type Level } from "@/lib/demo-band";
import { calibrationMsFromModel } from "@/lib/simulation";

type Row = {
  rest_started_at?: string | null; rest_until?: string | null;
  boost_started_at?: string | null; boost_until?: string | null;
  code: string; subject_id: string | null; run_started_at: string | null; calibration_ms: number | null;
  calibration_status: string | null; elevated_since: string | null; sent_through: string | null;
  phase: string; stress_level: Level | null; result_at: string | null;
  minutes_date: string | null; minutes_normal: number; minutes_moderate: number; minutes_high: number;
};

const LOCK_MS = 150_000;
const ms = (s: string | null) => (s ? Date.parse(s) : null);
const iso = (n: number | null) => (n == null ? null : new Date(n).toISOString());

export const Route = createFileRoute("/api/demo-band-tick")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const denied = await authenticateCronRequest(request);
        if (denied) return denied;
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        // Table is newer than the generated types.
        const db = supabaseAdmin as unknown as { from: (t: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any
        const table = () => db.from("demo_band_state");
        // History for graphs; ignored if the table has not been created yet.
        const history = async (row: Record<string, unknown>) => { try { await db.from("demo_band_history").insert(row); } catch { /* optional */ } };
        const { callGradio, requestGradioPrediction } = await import("@/lib/simulation.functions");

        const { data: codes } = await table().select("code");
        let healthCalMs: number | null | undefined;
        const calibrationMs = async () => {
          if (healthCalMs !== undefined) return healthCalMs;
          const h = await callGradio("health", []);
          const v = h.ok && h.value && typeof h.value === "object" ? (h.value as { calibration_minutes?: unknown }) : null;
          healthCalMs = calibrationMsFromModel(typeof v?.calibration_minutes === "number" ? v.calibration_minutes : null);
          return healthCalMs;
        };

        const results = await Promise.all(((codes ?? []) as { code: string }[]).map(async ({ code }) => {
          const nurse = demoNurse(code);
          if (!nurse) return { code, outcome: "unknown_nurse" };
          // Per-subject lock: only one tick may work on a nurse at a time.
          const now = Date.now();
          const { data: claimed } = await table()
            .update({ lock_until: iso(now + LOCK_MS) })
            .eq("code", code).lt("lock_until", iso(now))
            .select("*").maybeSingle();
          if (!claimed) return { code, outcome: "locked" };
          const row = claimed as Row;
          const patch: { phase?: string; last_error?: string | null; elevated_since?: string | null; stress_level?: Level | null; [k: string]: unknown } = {};
          try {
            let subject = row.subject_id;
            let runStartedAt = ms(row.run_started_at);
            let sentThrough = ms(row.sent_through);
            let calibratedAt = ms(row.elevated_since);
            let calMs = row.calibration_ms;
            let calStatus = row.calibration_status;
            if (!subject || runStartedAt == null || sentThrough == null || now - sentThrough > STALE_RUN_MS) {
              // Fresh run: a new model subject means a fresh calibration, without any reset call.
              calMs = await calibrationMs();
              if (calMs == null) { patch.phase = "error"; patch.last_error = "Model did not report its calibration time"; return { code, outcome: "no_calibration_time" }; }
              subject = newSubjectId(code);
              runStartedAt = now - 60_000;
              sentThrough = runStartedAt;
              calibratedAt = null;
              calStatus = null;
              Object.assign(patch, { subject_id: subject, run_started_at: iso(runStartedAt), sent_through: iso(sentThrough), calibration_ms: calMs, calibration_status: null, elevated_since: null, phase: "calibrating", stress_level: null });
            }
            const rest = row.rest_started_at && row.rest_until ? { startedAt: Date.parse(row.rest_started_at), until: Date.parse(row.rest_until) } : undefined;
            const boost = row.boost_started_at && row.boost_until ? { startedAt: Date.parse(row.boost_started_at), until: Date.parse(row.boost_until) } : undefined;
            const readings = planBatch(nurse, { runStartedAt, sentThrough, calibratedAt, ...(rest ? { rest } : {}), ...(boost ? { boost } : {}) }, now);
            if (readings.length === 0) return { code, outcome: "nothing_to_send" };
            const r = await requestGradioPrediction({ subject_id: subject, readings });
            if (!r.ok) {
              const uncertain = r.diagnostic?.outcome_uncertain ?? true;
              // Never re-send a batch the model may have processed: start a new run instead.
              Object.assign(patch, { phase: "error", last_error: r.reason, ...(uncertain ? { subject_id: null } : {}) });
              return { code, outcome: uncertain ? "uncertain_new_run" : "failed_retry" };
            }
            const acked = Date.parse(readings.at(-1)!.timestamp);
            calStatus = r.calibration_status;
            Object.assign(patch, { sent_through: iso(acked), calibration_status: calStatus, last_error: null });
            if (calibratedAt == null && calibrationDone({ runStartedAt, sentThrough: acked, calibratedAt }, calStatus, calMs)) {
              patch.elevated_since = iso(now);
            }
            const avg = (k: "hr" | "eda" | "temp") => Math.round((readings.reduce((sum, x) => sum + x[k], 0) / readings.length) * 100) / 100;
            const inputs = { avg_hr: avg("hr"), avg_eda: avg("eda"), avg_temp: avg("temp") };
            const modelState = (r.state ?? "").slice(0, 40) || null;
            if (r.phase === "calibrating") {
              await history({ code, at: iso(now), phase: "calibrating", model_state: modelState, ...inputs });
              patch.phase = "calibrating";
              return { code, outcome: r.phase };
            }
            if (r.stress_level === "unknown") {
              // A label we don't map: keep the last level, but record what the model said.
              await history({ code, at: iso(now), phase: "prediction", stress_level: null, high_stress_probability: r.high_stress_probability, model_state: modelState, ...inputs });
              Object.assign(patch, { phase: "prediction", high_stress_probability: r.high_stress_probability, model_state: modelState });
              return { code, outcome: "unmapped_state", state: modelState };
            }
            const prevLevel = patch.stress_level === null ? null : row.stress_level;
            const m = addMinutes({ date: row.minutes_date, normal: row.minutes_normal, moderate: row.minutes_moderate, high: row.minutes_high }, prevLevel, ms(row.result_at), now);
            Object.assign(patch, {
              phase: "prediction", stress_level: r.stress_level, high_stress_probability: r.high_stress_probability, result_at: iso(now),
              minutes_date: m.date, minutes_normal: m.normal, minutes_moderate: m.moderate, minutes_high: m.high,
            });
            await history({ code, at: iso(now), phase: "prediction", stress_level: r.stress_level, high_stress_probability: r.high_stress_probability, model_state: modelState, ...inputs });
            patch["model_state"] = modelState;
            return { code, outcome: "prediction", level: r.stress_level };
          } catch (e) {
            patch.phase = "error";
            patch.last_error = e instanceof Error ? e.message.slice(0, 200) : "tick failed";
            return { code, outcome: "error" };
          } finally {
            const save = (p: Record<string, unknown>) => table().update({ ...p, lock_until: "epoch", updated_at: iso(Date.now()) }).eq("code", code);
            const { error } = await save(patch);
            // Before migration 0004 the model_state column does not exist: save everything else.
            if (error && "model_state" in patch) { const { model_state: _drop, ...rest } = patch; await save(rest); }
          }
        }));
        // Keep two days of history.
        try { await db.from("demo_band_history").delete().lt("at", iso(Date.now() - 2 * 86_400_000)); } catch { /* optional */ }
        console.info(JSON.stringify({ event: "demo_band_tick", results }));
        return Response.json({ ok: true, results });
      },
    },
  },
});
