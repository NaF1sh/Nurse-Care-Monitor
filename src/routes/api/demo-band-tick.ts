// Called once a minute by Supabase pg_cron (docs/demo-band-scheduler.md).
// Sends the next minute of simulated band readings for each fictional demo nurse to the
// model and stores the outcome. Logs bounded outcome fields only, never payloads or secrets.
import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";
import { addMinutes, calibrationDone, demoNurse, newSubjectId, planBatch, STALE_RUN_MS, type Level } from "@/lib/demo-band";
import { calibrationMsFromModel } from "@/lib/simulation";

type Row = {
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
        const table = () => (supabaseAdmin as unknown as { from: (t: string) => any }).from("demo_band_state"); // eslint-disable-line @typescript-eslint/no-explicit-any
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
            const readings = planBatch(nurse, { runStartedAt, sentThrough, calibratedAt }, now);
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
            if (r.phase === "calibrating" || r.stress_level === "unknown") {
              patch.phase = r.phase === "calibrating" ? "calibrating" : "prediction";
              return { code, outcome: r.phase };
            }
            const prevLevel = patch.stress_level === null ? null : row.stress_level;
            const m = addMinutes({ date: row.minutes_date, normal: row.minutes_normal, moderate: row.minutes_moderate, high: row.minutes_high }, prevLevel, ms(row.result_at), now);
            Object.assign(patch, {
              phase: "prediction", stress_level: r.stress_level, high_stress_probability: r.high_stress_probability, result_at: iso(now),
              minutes_date: m.date, minutes_normal: m.normal, minutes_moderate: m.moderate, minutes_high: m.high,
            });
            return { code, outcome: "prediction", level: r.stress_level };
          } catch (e) {
            patch.phase = "error";
            patch.last_error = e instanceof Error ? e.message.slice(0, 200) : "tick failed";
            return { code, outcome: "error" };
          } finally {
            await table().update({ ...patch, lock_until: "epoch", updated_at: iso(Date.now()) }).eq("code", code);
          }
        }));
        console.info(JSON.stringify({ event: "demo_band_tick", results }));
        return Response.json({ ok: true, results });
      },
    },
  },
});
