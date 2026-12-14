// 3. ML Diagnostics MCP (read-only): the experimental stress model's health, documented metadata,
// calibration progress and recent prediction behaviour. Reuses the website's Gradio transport
// (callGradio + parseHealthReply in src/lib/simulation.functions.ts) and calls ONLY the Space's
// `health` function: it never sends readings (predict), never resets a subject and never changes the model.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { callGradio, parseHealthReply } from "../../src/lib/simulation.functions";
import type { McpConfig } from "../lib/config";
import {
  DEMO_SCOPE_NOTE,
  MAX_HISTORY_MINUTES,
  readBandHistory,
  readBandStates,
  resolveBand,
  type BandHistory,
} from "../lib/demo-data";
import { MODEL_FACTS, TRAINING_EDA, TRAINING_HR, TRAINING_TEMP } from "../lib/model-facts";
import { ageSeconds, nowIso, registerReadOnly, round, stats } from "../lib/tool";

export const ML_INFO = { name: "nursecare-ml-diagnostics", version: "1.0.0" } as const;

export interface ModelHealth {
  reachable: boolean;
  model_loaded: boolean | null;
  status: string | null;
  sample_rate_hz: number | null;
  window_seconds: number | null;
  calibration_minutes: number | null;
  expected_first_prediction_seconds: number | null;
  http_status: number | null;
  latency_ms: number;
  detail: string | null;
  checked_at: string;
}

/** One read-only call to the Space's `health` function through the website's transport. */
export async function readModelHealth(): Promise<ModelHealth> {
  const started = Date.now();
  const r = await callGradio("health", []);
  const latency_ms = Date.now() - started;
  if (!r.ok) {
    return {
      reachable: false,
      model_loaded: null,
      status: null,
      sample_rate_hz: null,
      window_seconds: null,
      calibration_minutes: null,
      expected_first_prediction_seconds: null,
      http_status: r.http_status,
      latency_ms,
      detail: r.timeout ? "timed out" : "health call failed",
      checked_at: nowIso(),
    };
  }
  const h = parseHealthReply(r.value);
  if (!h.ok) throw new Error("unreachable");
  return {
    reachable: true,
    model_loaded: h.model_loaded,
    status: h.status,
    sample_rate_hz: h.sample_rate_hz ?? null,
    window_seconds: h.window_seconds ?? null,
    calibration_minutes: h.calibration_minutes ?? null,
    expected_first_prediction_seconds: h.expected_first_prediction_seconds ?? null,
    http_status: r.http_status,
    latency_ms,
    detail: h.detail,
    checked_at: nowIso(),
  };
}

export const healthSchema = z.object({
  reachable: z.boolean(),
  model_loaded: z.boolean().nullable(),
  status: z.string().nullable(),
  sample_rate_hz: z.number().nullable(),
  window_seconds: z.number().nullable(),
  calibration_minutes: z.number().nullable(),
  expected_first_prediction_seconds: z.number().nullable(),
  http_status: z.number().nullable(),
  latency_ms: z.number(),
  detail: z.string().nullable(),
  checked_at: z.string(),
});

const z_of = (mean: number | null, ref: { mean: number; scale: number }) =>
  mean == null ? null : round((mean - ref.mean) / ref.scale, 2);

function bandDiagnostics(rows: BandHistory[]) {
  const preds = rows.filter((r) => r.phase === "prediction");
  const states: Record<string, number> = {};
  for (const p of preds)
    states[p.model_state ?? "unknown"] = (states[p.model_state ?? "unknown"] ?? 0) + 1;
  const num = (k: "avg_hr" | "avg_eda" | "avg_temp" | "high_stress_probability", src = rows) =>
    src.map((r) => r[k]).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  // Cadence is measured within each band (rows of different bands share a scheduler tick).
  const gaps: number[] = [];
  for (const code of new Set(rows.map((r) => r.code))) {
    const times = rows
      .filter((r) => r.code === code)
      .map((r) => Date.parse(r.at))
      .filter(Number.isFinite)
      .sort((a, b) => a - b);
    gaps.push(...times.slice(1).map((t, i) => (t - times[i]!) / 1000));
  }
  gaps.sort((a, b) => a - b);
  const probs = num("high_stress_probability", preds);
  const hr = stats(num("avg_hr")),
    eda = stats(num("avg_eda")),
    temp = stats(num("avg_temp"));
  return {
    results: rows.length,
    prediction_results: preds.length,
    calibrating_results: rows.length - preds.length,
    model_states: states,
    high_stress_probability: stats(probs),
    share_above_enter_threshold: probs.length
      ? round(
          probs.filter((v) => v >= MODEL_FACTS.decision_logic.enter_threshold).length /
            probs.length,
          3,
        )
      : null,
    cadence_seconds: {
      median_gap: gaps.length ? round(gaps[Math.floor(gaps.length / 2)]!, 1) : null,
      max_gap: gaps.length ? round(gaps.at(-1)!, 1) : null,
      gaps_over_150s: gaps.filter((g) => g > 150).length,
    },
    inputs_sent: {
      avg_hr: hr,
      avg_eda: eda,
      avg_temp_c: temp,
      standardized_vs_training: {
        hr: z_of(hr.mean, TRAINING_HR),
        eda: z_of(eda.mean, TRAINING_EDA),
        temp: z_of(temp.mean, TRAINING_TEMP),
      },
    },
  };
}

export function createMlDiagnosticsServer(cfg: McpConfig): McpServer {
  const server = new McpServer(ML_INFO, {
    instructions:
      "Read-only diagnostics for NurseCare's experimental stress model (a public Hugging Face Space). Report results truthfully: the artifact's stored AUROC is 0.4982 (chance level) and website inputs are outside the training distribution. Never describe the model as clinically accurate or its outputs as diagnoses.",
  });

  registerReadOnly(
    server,
    "get_model_health",
    {
      title: "Model health",
      description:
        "Calls the model Space's read-only `health` function through the website's Gradio transport and returns whether it is reachable and loaded, plus its live configuration (sample rate, window, calibration length) and latency. Sends no readings.",
      inputSchema: {},
      outputSchema: healthSchema.shape,
      openWorld: true,
    },
    async () => {
      const h = await readModelHealth();
      return {
        summary: h.reachable
          ? `Model ${h.model_loaded ? "loaded" : "NOT loaded"} (status ${h.status}), ${h.latency_ms} ms`
          : `Model Space unreachable (${h.detail})`,
        data: { ...h },
      };
    },
  );

  registerReadOnly(
    server,
    "get_model_metadata",
    {
      title: "Model metadata and limitations",
      description:
        "Documented facts about the deployed model with their repository sources: engine type, decision thresholds, the artifact's stored AUROC/MCC claims, isolated validation outcome, input-unit mismatch and clinical-validity statement. Optionally adds the live configuration from the health function.",
      inputSchema: {
        include_live_config: z
          .boolean()
          .default(true)
          .describe("Also call the read-only health function for live configuration"),
      },
      outputSchema: {
        facts: z.record(z.unknown()),
        live_config: healthSchema.nullable(),
        generated_at: z.string(),
      },
      openWorld: true,
    },
    async ({ include_live_config }) => {
      const live = include_live_config ? await readModelHealth() : null;
      return {
        summary: `Model ${MODEL_FACTS.space_id}: stored AUROC ${MODEL_FACTS.artifact_metadata_claims.pooled_auroc} (chance level); not clinically validated`,
        data: {
          facts: MODEL_FACTS as unknown as Record<string, unknown>,
          live_config: live,
          generated_at: nowIso(),
        },
      };
    },
  );

  registerReadOnly(
    server,
    "get_calibration_status",
    {
      title: "Calibration status",
      description:
        "Per demo band: whether the model is still collecting its personal baseline (calibrating) or producing results, the model's own calibration status and state, and how fresh the last result is. Calibration length comes from the model's health reply, never a website constant.",
      inputSchema: {
        nurse: z
          .string()
          .max(40)
          .optional()
          .describe("Band code (N-001) or demo nurse first name (Ayesha); omit for all five"),
      },
      outputSchema: {
        model_calibration_minutes: z.number().nullable(),
        bands: z.array(
          z.object({
            code: z.string(),
            nurse: z.string(),
            ward: z.string(),
            phase: z.string(),
            calibration_status: z.string().nullable(),
            model_state: z.string().nullable(),
            last_result_at: z.string().nullable(),
            result_age_seconds: z.number().nullable(),
            updated_age_seconds: z.number().nullable(),
          }),
        ),
        counts: z.object({
          calibrating: z.number(),
          prediction: z.number(),
          idle: z.number(),
          error: z.number(),
        }),
        scope_note: z.string(),
        generated_at: z.string(),
      },
      openWorld: true,
    },
    async ({ nurse }) => {
      const all = await readBandStates(cfg);
      const code = resolveBand(all, nurse);
      const health = await readModelHealth();
      const now = Date.now();
      const bands = all
        .filter((s) => !code || s.code === code)
        .map((s) => ({
          code: s.code,
          nurse: s.name.replace("Demo Nurse ", ""),
          ward: s.ward,
          phase: s.phase,
          calibration_status: s.calibration_status,
          model_state: s.model_state,
          last_result_at: s.result_at,
          result_age_seconds: ageSeconds(s.result_at, now),
          updated_age_seconds: ageSeconds(s.updated_at, now),
        }));
      const counts = { calibrating: 0, prediction: 0, idle: 0, error: 0 };
      for (const b of bands) if (b.phase in counts) counts[b.phase as keyof typeof counts]++;
      return {
        summary: `${counts.prediction} producing results, ${counts.calibrating} calibrating, ${counts.error} in error; model calibration ${health.calibration_minutes ?? "unknown"} min`,
        data: {
          model_calibration_minutes: health.calibration_minutes,
          bands,
          counts,
          scope_note: DEMO_SCOPE_NOTE,
          generated_at: nowIso(),
        },
      };
    },
  );

  registerReadOnly(
    server,
    "get_prediction_diagnostics",
    {
      title: "Prediction diagnostics",
      description:
        "Recent model behaviour from the stored results of the demo scheduler: result counts, model-state distribution, probability spread, result cadence and gaps, and the inputs sent compared with the model's training feature means (standardized deviation). Explains out-of-distribution behaviour without sending new data.",
      inputSchema: {
        minutes: z
          .number()
          .int()
          .min(5)
          .max(MAX_HISTORY_MINUTES)
          .default(60)
          .describe(`Window to analyse (5-${MAX_HISTORY_MINUTES} minutes)`),
        nurse: z
          .string()
          .max(40)
          .optional()
          .describe("Band code or demo nurse first name; omit for all bands"),
      },
      outputSchema: {
        window_minutes: z.number(),
        since: z.string(),
        rows_truncated: z.boolean(),
        overall: z.record(z.unknown()),
        bands: z.array(
          z.object({ code: z.string(), nurse: z.string(), diagnostics: z.record(z.unknown()) }),
        ),
        interpretation: z.array(z.string()),
        generated_at: z.string(),
      },
      openWorld: true,
    },
    async ({ minutes, nurse }) => {
      const states = await readBandStates(cfg);
      const code = resolveBand(states, nurse);
      const { rows, truncated, since } = await readBandHistory(cfg, minutes, code);
      const overall = bandDiagnostics(rows);
      const bands = states
        .filter((s) => !code || s.code === code)
        .map((s) => ({
          code: s.code,
          nurse: s.name.replace("Demo Nurse ", ""),
          diagnostics: bandDiagnostics(rows.filter((r) => r.code === s.code)) as unknown as Record<
            string,
            unknown
          >,
        }));
      const p = overall.high_stress_probability;
      const tz = overall.inputs_sent.standardized_vs_training.temp;
      const interpretation = [
        rows.length
          ? `${overall.prediction_results} model results in the last ${minutes} minutes across ${bands.filter((b) => (b.diagnostics["results"] as number) > 0).length} bands.`
          : `No stored results in the last ${minutes} minutes: the scheduler may be stopped (see the System Diagnostics server).`,
        p.n
          ? `High-stress probability ranged ${p.min} to ${p.max} (mean ${p.mean}). The artifact's stored AUROC of ${MODEL_FACTS.artifact_metadata_claims.pooled_auroc} means these probabilities are not evidence of real stress separation.`
          : "No probabilities to summarise.",
        overall.share_above_enter_threshold != null
          ? `${Math.round(overall.share_above_enter_threshold * 100)}% of probabilities are at or above the stored enter threshold (${MODEL_FACTS.decision_logic.enter_threshold}), so ALERT is expected to dominate regardless of the simulated scenario.`
          : "No probabilities to compare with the alert threshold.",
        tz != null
          ? `Temperature sent averages ${overall.inputs_sent.avg_temp_c.mean} °C (${tz} training scales from the ${TRAINING_TEMP.mean} °C training wrist mean). Acceleration is the largest mismatch: about 1 g against a training feature mean of 64.5 (-14.5 scales, documented in FRESH-SUBJECT-VALIDATION.md), so out-of-distribution flags are expected.`
          : "No input averages recorded in this window.",
        "Results are experimental model outputs on simulated readings, not diagnoses.",
      ];
      return {
        summary: interpretation[0]!,
        data: {
          window_minutes: minutes,
          since,
          rows_truncated: truncated,
          overall: overall as unknown as Record<string, unknown>,
          bands,
          interpretation,
          generated_at: nowIso(),
        },
      };
    },
  );

  return server;
}
