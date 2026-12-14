// 4. Operational Analytics MCP: workload, strain over time, interventions and notifications.
// Demo scope (default) reads the fictional demo shift and the public demo-band tables. Hospital scope
// (pass hospital_id) reads as the caller's own signed-in account via NURSECARE_ACCESS_TOKEN, so the
// database's RLS (hospital_memberships, authorize_nurse_action, is_hospital_* helpers) decides
// visibility. Aggregates only: no message text, notes, names or physiological values are returned.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { computeCapacity, isProtected, SAFE_PATIENT_LOAD } from "../../src/lib/capacity";
import { currentTeam, DEMO_NOTE, STATUS, type ToolConfig } from "../../src/lib/nurse-tools";
import type { McpConfig } from "../lib/config";
import {
  DEMO_SCOPE_NOTE,
  MAX_HISTORY_MINUTES,
  readBandHistory,
  readBandStates,
} from "../lib/demo-data";
import { requireMembership, restGet } from "../lib/rest";
import { ageSeconds, nowIso, registerReadOnly, round, stats, ToolError } from "../lib/tool";

export const ANALYTICS_INFO = { name: "nursecare-analytics", version: "1.0.0" } as const;

const hospitalId = z
  .string()
  .uuid()
  .optional()
  .describe(
    "Hospital UUID for hospital scope (needs NURSECARE_ACCESS_TOKEN; RLS decides what you can see). Omit for the public demo.",
  );
const days = z.number().int().min(1).max(90).default(7).describe("How many days back (1-90)");
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return round(s[Math.floor(s.length / 2)]!, 1);
};
const countBy = <T>(xs: T[], key: (x: T) => string) =>
  xs.reduce<Record<string, number>>((m, x) => {
    const k = key(x);
    m[k] = (m[k] ?? 0) + 1;
    return m;
  }, {});
const sinceDays = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();

export function createAnalyticsServer(cfg: McpConfig): McpServer {
  const tc: ToolConfig = { supabaseUrl: cfg.supabaseUrl, supabaseKey: cfg.publishableKey };
  const server = new McpServer(ANALYTICS_INFO, {
    instructions:
      "Operational analytics for NurseCare. Without hospital_id, tools use the public demo (fictional nurses, scripted workload, simulated bands). With hospital_id, they read as the user's own account and database row-level security enforces hospital isolation and consent. Results are aggregates for staffing decisions, never individual performance judgements.",
  });

  registerReadOnly(
    server,
    "get_workload_summary",
    {
      title: "Workload summary",
      description:
        "Per-ward workload drivers on the demo shift: nurses on duty, patients and high-acuity patients, weighted load per nurse against the safe load, pending tasks, missed breaks, overtime hours, heavy tasks today, resting nurses and capacity colours (with live band stress applied).",
      inputSchema: {
        ward: z.string().max(40).optional().describe("Ward name, e.g. ICU; omit for every ward"),
      },
      outputSchema: {
        scope: z.literal("demo"),
        safe_weighted_patients_per_nurse: z.number(),
        wards: z.array(
          z.object({
            ward: z.string(),
            nurses_on_duty: z.number(),
            patients: z.number(),
            high_acuity_patients: z.number(),
            weighted_patients_per_nurse: z.number(),
            pending_tasks: z.number(),
            missed_breaks: z.number(),
            overtime_hours: z.number(),
            heavy_tasks_today: z.number(),
            resting: z.number(),
            mean_capacity_score: z.number(),
            capacity: z.record(z.number()),
          }),
        ),
        live_band_results: z.boolean(),
        data_note: z.string(),
        generated_at: z.string(),
      },
      openWorld: true,
    },
    async ({ ward }) => {
      const { team, live } = await currentTeam(tc);
      const all = [...new Set(team.map((n) => n.ward))];
      const pick = ward
        ? all.filter(
            (w) =>
              w.toLowerCase() ===
              ward
                .trim()
                .toLowerCase()
                .replace(/ ward$/, ""),
          )
        : all;
      if (!pick.length)
        throw new ToolError("unknown_ward", `Unknown ward "${ward}". Wards: ${all.join(", ")}.`);
      const wards = pick.map((w) => {
        const on = team.filter((n) => n.ward === w && n.onDuty);
        const sum = (f: (x: NonNullable<(typeof on)[number]["workload"]>) => number) =>
          on.reduce((a, n) => a + (n.workload ? f(n.workload) : 0), 0);
        const caps = on.map((n) => computeCapacity(n));
        return {
          ward: w,
          nurses_on_duty: on.length,
          patients: sum((x) => x.patients),
          high_acuity_patients: sum((x) => x.highAcuity),
          weighted_patients_per_nurse: on.length
            ? round(sum((x) => x.patients + x.highAcuity) / on.length, 2)
            : 0,
          pending_tasks: sum((x) => x.pendingTasks),
          missed_breaks: sum((x) => x.missedBreaks),
          overtime_hours: sum((x) => Math.max(0, x.hoursOnShift - 8)),
          heavy_tasks_today: sum((x) => x.heavyTasksToday),
          resting: on.filter((n) => isProtected(n)).length,
          mean_capacity_score: caps.length
            ? round(caps.reduce((a, c) => a + c.score, 0) / caps.length, 1)
            : 0,
          capacity: countBy(caps, (c) => STATUS[c.colour]),
        };
      });
      const worst = [...wards].sort(
        (a, b) => b.weighted_patients_per_nurse - a.weighted_patients_per_nurse,
      )[0]!;
      return {
        summary: `Heaviest load: ${worst.ward} at ${worst.weighted_patients_per_nurse} weighted patients per nurse (safe ${SAFE_PATIENT_LOAD})`,
        data: {
          scope: "demo",
          safe_weighted_patients_per_nurse: SAFE_PATIENT_LOAD,
          wards,
          live_band_results: live,
          data_note: DEMO_NOTE,
          generated_at: nowIso(),
        },
      };
    },
  );

  registerReadOnly(
    server,
    "get_strain_trends",
    {
      title: "Strain trends",
      description:
        "How AI stress results moved over time per ward, in time buckets from the stored demo-band results: results per bucket, share classed high, mean high-stress probability, plus today's minutes at each level per ward.",
      inputSchema: {
        minutes: z
          .number()
          .int()
          .min(15)
          .max(MAX_HISTORY_MINUTES)
          .default(120)
          .describe(`Window (15-${MAX_HISTORY_MINUTES} minutes)`),
        bucket_minutes: z
          .number()
          .int()
          .min(5)
          .max(60)
          .default(15)
          .describe("Bucket size in minutes"),
        ward: z.string().max(40).optional().describe("Ward name; omit for all wards with bands"),
      },
      outputSchema: {
        scope: z.literal("demo"),
        window_minutes: z.number(),
        bucket_minutes: z.number(),
        rows_truncated: z.boolean(),
        wards: z.array(
          z.object({
            ward: z.string(),
            buckets: z.array(
              z.object({
                start: z.string(),
                results: z.number(),
                high_share: z.number().nullable(),
                mean_probability: z.number().nullable(),
              }),
            ),
            trend: z.enum(["rising", "falling", "steady", "insufficient_data"]),
            today_minutes: z.object({ normal: z.number(), moderate: z.number(), high: z.number() }),
          }),
        ),
        data_note: z.string(),
        generated_at: z.string(),
      },
      openWorld: true,
    },
    async ({ minutes, bucket_minutes, ward }) => {
      const states = await readBandStates(cfg);
      const wards = [...new Set(states.map((s) => s.ward))].filter(
        (w) =>
          !ward ||
          w.toLowerCase() ===
            ward
              .trim()
              .toLowerCase()
              .replace(/ ward$/, ""),
      );
      if (!wards.length)
        throw new ToolError(
          "unknown_ward",
          `No simulated bands on "${ward}". Wards with bands: ${[...new Set(states.map((s) => s.ward))].join(", ")}.`,
        );
      const { rows, truncated, since } = await readBandHistory(cfg, minutes);
      const wardOf = new Map(states.map((s) => [s.code, s.ward]));
      const start = Date.parse(since);
      const size = bucket_minutes * 60_000;
      const n = Math.ceil((minutes * 60_000) / size);
      const out = wards.map((w) => {
        const preds = rows.filter((r) => wardOf.get(r.code) === w && r.phase === "prediction");
        const buckets = Array.from({ length: n }, (_, i) => {
          const inB = preds.filter((r) => {
            const t = Date.parse(r.at);
            return t >= start + i * size && t < start + (i + 1) * size;
          });
          const probs = inB
            .map((r) => r.high_stress_probability)
            .filter((v): v is number => typeof v === "number");
          return {
            start: new Date(start + i * size).toISOString(),
            results: inB.length,
            high_share: inB.length
              ? round(inB.filter((r) => r.stress_level === "high").length / inB.length, 3)
              : null,
            mean_probability: stats(probs).mean,
          };
        });
        const filled = buckets.filter((b) => b.high_share != null);
        const first = filled[0]?.high_share,
          last = filled.at(-1)?.high_share;
        const trend =
          filled.length < 2 || first == null || last == null
            ? ("insufficient_data" as const)
            : last - first > 0.1
              ? ("rising" as const)
              : first - last > 0.1
                ? ("falling" as const)
                : ("steady" as const);
        const today = states
          .filter((s) => s.ward === w)
          .reduce(
            (m, s) => ({
              normal: m.normal + (s.minutes_normal ?? 0),
              moderate: m.moderate + (s.minutes_moderate ?? 0),
              high: m.high + (s.minutes_high ?? 0),
            }),
            { normal: 0, moderate: 0, high: 0 },
          );
        return {
          ward: w,
          buckets,
          trend,
          today_minutes: {
            normal: round(today.normal, 1),
            moderate: round(today.moderate, 1),
            high: round(today.high, 1),
          },
        };
      });
      return {
        summary: out.map((w) => `${w.ward}: ${w.trend}`).join("; "),
        data: {
          scope: "demo",
          window_minutes: minutes,
          bucket_minutes,
          rows_truncated: truncated,
          wards: out,
          data_note: DEMO_SCOPE_NOTE,
          generated_at: nowIso(),
        },
      };
    },
  );

  registerReadOnly(
    server,
    "get_intervention_history",
    {
      title: "Intervention history",
      description:
        "Support interventions over time. Demo scope: the rest (recovery) and raised-stress periods recorded on each simulated band (the demo keeps only the latest of each per band). Hospital scope: supervisor support actions (checked, recommend_rest, follow_up, other) visible to you under RLS, aggregated by type and day, without notes or nurse identities.",
      inputSchema: { hospital_id: hospitalId, days },
      outputSchema: {
        scope: z.enum(["demo", "hospital"]),
        window_days: z.number(),
        demo_bands: z
          .array(
            z.object({
              code: z.string(),
              nurse: z.string(),
              ward: z.string(),
              rest: z.object({
                started_at: z.string().nullable(),
                until: z.string().nullable(),
                active: z.boolean(),
              }),
              raised_stress: z.object({
                started_at: z.string().nullable(),
                until: z.string().nullable(),
                active: z.boolean(),
              }),
            }),
          )
          .optional(),
        hospital: z
          .object({
            your_role: z.string(),
            total_actions: z.number(),
            distinct_nurses: z.number(),
            by_type: z.record(z.number()),
            by_day: z.record(z.number()),
            linked_to_prediction: z.number(),
            sent_as_notification: z.number(),
            latest_at: z.string().nullable(),
          })
          .optional(),
        data_note: z.string(),
        generated_at: z.string(),
      },
      openWorld: true,
    },
    async ({ hospital_id, days: d }) => {
      if (!hospital_id) {
        const now = Date.now();
        const active = (until: string | null) => !!until && Date.parse(until) > now;
        const inWindow = (t: string | null) => !!t && now - Date.parse(t) <= d * 86_400_000;
        const states = await readBandStates(cfg);
        const demo_bands = states.map((s) => ({
          code: s.code,
          nurse: s.name.replace("Demo Nurse ", ""),
          ward: s.ward,
          rest: {
            started_at: inWindow(s.rest_started_at) ? s.rest_started_at : null,
            until: inWindow(s.rest_started_at) ? s.rest_until : null,
            active: active(s.rest_until),
          },
          raised_stress: {
            started_at: inWindow(s.boost_started_at) ? s.boost_started_at : null,
            until: inWindow(s.boost_started_at) ? s.boost_until : null,
            active: active(s.boost_until),
          },
        }));
        const rests = demo_bands.filter((b) => b.rest.started_at).length,
          boosts = demo_bands.filter((b) => b.raised_stress.started_at).length;
        return {
          summary: `Demo: ${rests} band(s) with a rest period and ${boosts} with a raised-stress period in the last ${d} day(s); ${demo_bands.filter((b) => b.rest.active).length} resting now`,
          data: {
            scope: "demo",
            window_days: d,
            demo_bands,
            data_note: `${DEMO_SCOPE_NOTE} Only the most recent rest and raised-stress period per band is stored.`,
            generated_at: nowIso(),
          },
        };
      }
      const { role } = await requireMembership(cfg, hospital_id);
      const { rows } = await restGet<{
        nurse_id: string;
        action_type: string;
        created_at: string;
        prediction_id: string | null;
        notification_id: string | null;
      }>(
        cfg,
        `manual_actions?select=nurse_id,action_type,created_at,prediction_id,notification_id&hospital_id=eq.${hospital_id}&created_at=gte.${sinceDays(d)}&order=created_at.desc&limit=1000`,
        { auth: "user" },
      );
      return {
        summary: `${rows.length} support actions visible to you in the last ${d} day(s)`,
        data: {
          scope: "hospital",
          window_days: d,
          hospital: {
            your_role: role,
            total_actions: rows.length,
            distinct_nurses: new Set(rows.map((r) => r.nurse_id)).size,
            by_type: countBy(rows, (r) => r.action_type),
            by_day: countBy(rows, (r) => r.created_at.slice(0, 10)),
            linked_to_prediction: rows.filter((r) => r.prediction_id).length,
            sent_as_notification: rows.filter((r) => r.notification_id).length,
            latest_at: rows[0]?.created_at ?? null,
          },
          data_note:
            "Rows returned by row-level security for your own account (admins: the hospital; supervisors: their departments or current shift). Notes and nurse identities are not returned.",
          generated_at: nowIso(),
        },
      };
    },
  );

  registerReadOnly(
    server,
    "get_notification_statistics",
    {
      title: "Notification statistics",
      description:
        "Delivery and response statistics for nurse notifications in one hospital: counts by category and priority, read and acknowledgement rates, responses (acknowledged, accepted, declined) and median minutes to read and to respond. Hospital scope only (needs NURSECARE_ACCESS_TOKEN); message subjects and text are never read.",
      inputSchema: {
        hospital_id: z.string().uuid().describe("Hospital UUID; your account must be a member"),
        days,
      },
      outputSchema: {
        scope: z.literal("hospital"),
        your_role: z.string(),
        window_days: z.number(),
        total: z.number(),
        by_category: z.record(z.number()),
        by_priority: z.record(z.number()),
        responses: z.record(z.number()),
        read_rate: z.number().nullable(),
        ack_rate_where_required: z.number().nullable(),
        median_minutes_to_read: z.number().nullable(),
        median_minutes_to_respond: z.number().nullable(),
        unanswered_older_than_15_min: z.number(),
        data_note: z.string(),
        generated_at: z.string(),
      },
      openWorld: true,
    },
    async ({ hospital_id, days: d }) => {
      const { role } = await requireMembership(cfg, hospital_id);
      const { rows } = await restGet<{
        category: string;
        priority: string;
        created_at: string;
        read_at: string | null;
        acknowledged_at: string | null;
        response: string | null;
        requires_ack: boolean;
      }>(
        cfg,
        `nurse_notifications?select=category,priority,created_at,read_at,acknowledged_at,response,requires_ack&hospital_id=eq.${hospital_id}&created_at=gte.${sinceDays(d)}&order=created_at.desc&limit=1000`,
        { auth: "user" },
      );
      const mins = (a: string, b: string | null) =>
        b ? (Date.parse(b) - Date.parse(a)) / 60_000 : null;
      const needAck = rows.filter((r) => r.requires_ack);
      const now = Date.now();
      return {
        summary: `${rows.length} notifications visible to you in the last ${d} day(s)`,
        data: {
          scope: "hospital",
          your_role: role,
          window_days: d,
          total: rows.length,
          by_category: countBy(rows, (r) => r.category),
          by_priority: countBy(rows, (r) => r.priority),
          responses: countBy(rows, (r) => r.response ?? "none"),
          read_rate: rows.length
            ? round(rows.filter((r) => r.read_at).length / rows.length, 3)
            : null,
          ack_rate_where_required: needAck.length
            ? round(needAck.filter((r) => r.acknowledged_at).length / needAck.length, 3)
            : null,
          median_minutes_to_read: median(
            rows.map((r) => mins(r.created_at, r.read_at)).filter((v): v is number => v != null),
          ),
          median_minutes_to_respond: median(
            rows
              .map((r) => mins(r.created_at, r.acknowledged_at))
              .filter((v): v is number => v != null),
          ),
          unanswered_older_than_15_min: needAck.filter(
            (r) => !r.acknowledged_at && (ageSeconds(r.created_at, now) ?? 0) > 900,
          ).length,
          data_note:
            "Counts cover rows row-level security lets your account read: admins see the hospital, others the notifications they sent or received. Subjects and messages are not read.",
          generated_at: nowIso(),
        },
      };
    },
  );

  return server;
}
