// MCP Playground: discover and run the five NurseCare MCP servers from the browser, with no AI
// assistant needed. The page is a genuine MCP client (official SDK, Streamable HTTP) talking to the
// server-side gateway at /api/mcp/<server>; every list and call below is a real MCP JSON-RPC exchange.
import { createFileRoute } from "@tanstack/react-router";
import {
  ChevronDown,
  CircleCheck,
  CircleX,
  Clock,
  Loader2,
  Lock,
  Play,
  Plug,
  RotateCcw,
  Server,
  Wand2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AppShell } from "@/components/app-shell";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/mcp")({
  head: () => ({
    meta: [
      { title: "MCP Playground — NurseCare Monitor" },
      {
        name: "description",
        content:
          "Discover and run NurseCare's five read-only MCP servers and their tools from the browser.",
      },
    ],
  }),
  component: () => (
    <AppShell title="MCP Playground">
      <Playground />
    </AppShell>
  ),
});

const SERVERS = [
  {
    id: "nursecare",
    label: "Monitoring",
    purpose: "Ward capacity, nurses on shift, fair recommendations and band history.",
  },
  {
    id: "nursecare-knowledge",
    label: "Knowledge & RAG",
    purpose: "Search and read the NurseCare handbook through the hybrid RAG pipeline.",
  },
  {
    id: "nursecare-ml-diagnostics",
    label: "ML Diagnostics",
    purpose: "Model health, documented limitations, calibration and prediction behaviour.",
  },
  {
    id: "nursecare-analytics",
    label: "Operational Analytics",
    purpose: "Workload, strain trends, interventions and notification statistics.",
  },
  {
    id: "nursecare-system",
    label: "System Diagnostics",
    purpose: "Service, scheduler and database health, and what this ecosystem can do.",
  },
] as const;

/** Ready-made inputs so a demo needs no typing. */
const EXAMPLES: Record<string, Record<string, unknown>> = {
  get_ward_status: {},
  list_nurses: { ward: "ICU" },
  recommend_nurse: { ward: "ICU", need: "admission", urgent: true },
  get_band_history: { nurse: "Ayesha", minutes: 60 },
  search_handbook: { query: "Who can see a nurse's stress numbers?", limit: 3 },
  retrieve_document_section: { document_id: "privacy", section: "What managers see" },
  list_knowledge_sources: {},
  get_retrieval_details: { query: "missed breaks lower capacity", limit: 5 },
  get_model_health: {},
  get_model_metadata: { include_live_config: true },
  get_calibration_status: {},
  get_prediction_diagnostics: { minutes: 60 },
  get_workload_summary: {},
  get_strain_trends: { minutes: 120, bucket_minutes: 30 },
  get_intervention_history: { days: 7 },
  get_notification_statistics: { hospital_id: "00000000-0000-4000-8000-000000000000", days: 7 },
  get_service_health: {},
  get_scheduler_status: { minutes: 30 },
  get_database_health: {},
  get_system_capabilities: {},
};

/** Tools that need credentials or a login the public gateway never accepts. */
const NEEDS: Record<string, string> = {
  search_handbook:
    "Needs the server's Gemini and service-role keys (configured on the deployed website). Returns retrieval_not_configured where they are absent.",
  get_retrieval_details:
    "Needs the server's Gemini and service-role keys (configured on the deployed website). Returns retrieval_not_configured where they are absent.",
  get_notification_statistics:
    "Hospital data only, as a signed-in member under row-level security. The public gateway accepts no credentials, so this returns auth_required here.",
};

type JsonSchema = { type?: string; properties?: Record<string, JsonProp>; required?: string[] };
type JsonProp = {
  type?: string;
  enum?: string[];
  description?: string;
  minimum?: number;
  maximum?: number;
  default?: unknown;
  format?: string;
  maxLength?: number;
};
type ToolInfo = {
  name: string;
  title?: string;
  description?: string;
  inputSchema: JsonSchema;
  annotations?: { readOnlyHint?: boolean; title?: string };
};
type Conn = {
  status: "connecting" | "connected" | "unavailable";
  version?: string | undefined;
  tools: ToolInfo[];
  ms?: number;
  error?: string;
};
type Run = {
  id: number;
  server: string;
  tool: string;
  args: Record<string, unknown>;
  ok: boolean;
  ms: number;
  at: string;
  result: unknown;
  errorText?: string | undefined;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type McpClient = any;

async function openClient(serverId: string): Promise<McpClient> {
  const [{ Client }, { StreamableHTTPClientTransport }] = await Promise.all([
    import("@modelcontextprotocol/sdk/client/index.js"),
    import("@modelcontextprotocol/sdk/client/streamableHttp.js"),
  ]);
  const client = new Client({ name: "wecare-mcp-playground", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`/api/mcp/${serverId}`, window.location.origin)),
  );
  return client;
}

function Playground() {
  const [conns, setConns] = useState<Record<string, Conn>>(() =>
    Object.fromEntries(SERVERS.map((s) => [s.id, { status: "connecting", tools: [] }])),
  );
  const [selected, setSelected] = useState<string>(SERVERS[0].id);
  const [tool, setTool] = useState<string | null>(null);
  const [args, setArgs] = useState<Record<string, unknown>>({});
  const [running, setRunning] = useState(false);
  const [history, setHistory] = useState<Run[]>([]);
  const [current, setCurrent] = useState<Run | null>(null);

  const discover = useCallback(async (id: string) => {
    setConns((c) => ({ ...c, [id]: { status: "connecting", tools: [] } }));
    const started = performance.now();
    try {
      const client = await openClient(id);
      const { tools } = await client.listTools();
      const version = client.getServerVersion()?.version as string | undefined;
      await client.close();
      setConns((c) => ({
        ...c,
        [id]: {
          status: "connected",
          version,
          tools: tools as ToolInfo[],
          ms: Math.round(performance.now() - started),
        },
      }));
    } catch (e) {
      setConns((c) => ({
        ...c,
        [id]: {
          status: "unavailable",
          tools: [],
          error: String((e as Error)?.message ?? e).slice(0, 200),
        },
      }));
    }
  }, []);

  useEffect(() => {
    for (const s of SERVERS) void discover(s.id);
  }, [discover]);

  const conn = conns[selected]!;
  const toolInfo = conn.tools.find((t) => t.name === tool) ?? null;
  const connected = SERVERS.filter((s) => conns[s.id]!.status === "connected").length;
  const totalTools = SERVERS.reduce((n, s) => n + conns[s.id]!.tools.length, 0);

  const pickTool = (name: string) => {
    setTool(name);
    setArgs({ ...(EXAMPLES[name] ?? {}) });
    setCurrent(null);
  };

  const run = async () => {
    if (!toolInfo) return;
    setRunning(true);
    const clean = Object.fromEntries(
      Object.entries(args).filter(([, v]) => v !== "" && v !== undefined),
    );
    const started = performance.now();
    let entry: Run;
    try {
      const client = await openClient(selected);
      const r = await client.callTool({ name: toolInfo.name, arguments: clean });
      await client.close();
      const text =
        (r.content as { type: string; text?: string }[] | undefined)
          ?.map((c) => c.text ?? "")
          .join("\n") ?? "";
      entry = {
        id: Date.now(),
        server: selected,
        tool: toolInfo.name,
        args: clean,
        ok: !r.isError,
        ms: Math.round(performance.now() - started),
        at: new Date().toISOString(),
        result: r.isError ? r : (r.structuredContent ?? r),
        errorText: r.isError ? text : undefined,
      };
    } catch (e) {
      entry = {
        id: Date.now(),
        server: selected,
        tool: toolInfo.name,
        args: clean,
        ok: false,
        ms: Math.round(performance.now() - started),
        at: new Date().toISOString(),
        result: null,
        errorText: String((e as Error)?.message ?? e).slice(0, 400),
      };
    }
    setCurrent(entry);
    setHistory((h) => [entry, ...h].slice(0, 12));
    setRunning(false);
  };

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <header className="space-y-2">
        <h1 className="text-lg font-semibold text-[var(--lg-ink)]">MCP Playground</h1>
        <p className="max-w-3xl text-sm text-[var(--lg-body)]">
          NurseCare exposes its data and diagnostics as five <strong>Model Context Protocol</strong>{" "}
          servers. Pick a server, choose a tool and run it. This page is a real MCP client: every
          list and run below is an MCP request to the website's gateway, with no AI assistant in
          between.
        </p>
        <div className="flex flex-wrap gap-2 text-xs">
          <Stat label="Servers connected" value={`${connected} / ${SERVERS.length}`} />
          <Stat label="Tools discovered" value={String(totalTools)} />
          <Stat label="Access" value="Read-only" icon={<Lock className="h-3.5 w-3.5" />} />
        </div>
      </header>

      <details className="rounded-lg border border-[var(--lg-line)] bg-[var(--lg-surface)] p-4 text-sm text-[var(--lg-body)]">
        <summary className="cursor-pointer font-medium text-[var(--lg-ink)]">
          How this works
        </summary>
        <ol className="mt-3 list-decimal space-y-1.5 pl-5">
          <li>
            Your browser runs the official MCP TypeScript SDK client and connects over{" "}
            <strong>Streamable HTTP</strong> to{" "}
            <code className="text-[12px]">/api/mcp/&lt;server&gt;</code>.
          </li>
          <li>
            The server-side gateway checks the request (allowed MCP methods only, size and rate
            limits, 25-second timeout), then starts the same MCP server used by Claude Code over
            stdio.
          </li>
          <li>
            Tools read only: fictional demo data, the NurseCare handbook and the AI model's health
            check. Nothing is written, sent or reset, and the model only ever receives a health
            check.
          </li>
          <li>
            API keys stay on the server. The public gateway accepts no logins, so hospital data
            stays protected by row-level security and is never shown here.
          </li>
          <li>
            Results are real: when a service or credential is missing you see the genuine error,
            never sample numbers.
          </li>
        </ol>
      </details>

      <section
        aria-label="MCP servers"
        className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5"
      >
        {SERVERS.map((s) => {
          const c = conns[s.id]!;
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => {
                setSelected(s.id);
                setTool(null);
                setCurrent(null);
              }}
              className={cn(
                "rounded-lg border bg-[var(--lg-surface)] p-3 text-left shadow-xs transition-colors",
                selected === s.id
                  ? "border-[var(--lg-teal)] ring-1 ring-[var(--lg-teal)]"
                  : "border-[var(--lg-line)] hover:border-[var(--lg-tealbg2)]",
              )}
              aria-pressed={selected === s.id}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-sm font-medium text-[var(--lg-ink)]">
                  <Server className="h-4 w-4 text-[var(--lg-teal)]" />
                  {s.label}
                </span>
                <StatusPill conn={c} />
              </div>
              <p className="mt-1 font-mono text-[11px] text-[var(--lg-muted)]">{s.id}</p>
              <p className="mt-2 text-xs text-[var(--lg-body)]">{s.purpose}</p>
              <p className="mt-2 text-[11px] text-[var(--lg-muted)]">
                {c.status === "connected"
                  ? `${c.tools.length} tools · v${c.version ?? "?"} · ${c.ms} ms`
                  : c.status === "connecting"
                    ? "Discovering tools…"
                    : `Unavailable: ${c.error}`}
              </p>
            </button>
          );
        })}
      </section>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <section
          aria-label="Tools"
          className="min-w-0 rounded-lg border border-[var(--lg-line)] bg-[var(--lg-surface)] p-3"
        >
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[var(--lg-ink)]">Tools</h2>
            <button
              type="button"
              onClick={() => void discover(selected)}
              className="flex items-center gap-1 text-xs text-[var(--lg-teal)] hover:underline"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reconnect
            </button>
          </div>
          {conn.status === "connecting" && (
            <p className="flex items-center gap-2 text-xs text-[var(--lg-muted)]">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Connecting…
            </p>
          )}
          {conn.status === "unavailable" && (
            <p className="rounded-md bg-[var(--lg-badbg)] p-2 text-xs text-[var(--lg-badt)]">
              This server is unavailable: {conn.error}
            </p>
          )}
          <ul className="space-y-1.5">
            {conn.tools.map((t) => (
              <li
                key={t.name}
                className={cn(
                  "rounded-md border",
                  tool === t.name
                    ? "border-[var(--lg-teal)] bg-[var(--lg-tealbg)]"
                    : "border-[var(--lg-line2)]",
                )}
              >
                <details>
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-2.5 py-2">
                    <span className="min-w-0">
                      <span className="block font-mono text-xs text-[var(--lg-ink)]">{t.name}</span>
                      <span className="block text-[11px] text-[var(--lg-muted)]">
                        {t.title ?? t.annotations?.title}
                        {t.annotations?.readOnlyHint ? " · read-only" : ""}
                        {NEEDS[t.name] ? " · needs credentials" : ""}
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1">
                      <span
                        role="button"
                        tabIndex={0}
                        onClick={(e) => {
                          e.preventDefault();
                          pickTool(t.name);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            pickTool(t.name);
                          }
                        }}
                        className="rounded border border-[var(--lg-line)] bg-[var(--lg-surface)] px-2 py-0.5 text-[11px] text-[var(--lg-teal)] hover:border-[var(--lg-teal)]"
                      >
                        Select
                      </span>
                      <ChevronDown className="h-3.5 w-3.5 text-[var(--lg-faint)]" />
                    </span>
                  </summary>
                  <p className="break-words px-2.5 pb-2 text-xs text-[var(--lg-body)]">
                    {t.description}
                  </p>
                  {NEEDS[t.name] && (
                    <p className="mx-2.5 mb-2 rounded bg-[var(--lg-warnbg)] p-1.5 text-[11px] text-[var(--lg-warnt)]">
                      {NEEDS[t.name]}
                    </p>
                  )}
                </details>
              </li>
            ))}
          </ul>
        </section>

        <section
          aria-label="Run a tool"
          className="min-w-0 space-y-3 rounded-lg border border-[var(--lg-line)] bg-[var(--lg-surface)] p-3"
        >
          {!toolInfo ? (
            <p className="text-sm text-[var(--lg-muted)]">
              Select a tool to see its inputs. Example values are filled in for you.
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-mono text-sm font-semibold text-[var(--lg-ink)]">
                  {toolInfo.name}
                </h2>
                <button
                  type="button"
                  onClick={() => setArgs({ ...(EXAMPLES[toolInfo.name] ?? {}) })}
                  className="flex items-center gap-1 text-xs text-[var(--lg-teal)] hover:underline"
                >
                  <Wand2 className="h-3.5 w-3.5" />
                  Use example
                </button>
              </div>
              <SchemaForm schema={toolInfo.inputSchema} value={args} onChange={setArgs} />
              <button
                type="button"
                onClick={() => void run()}
                disabled={running}
                className="inline-flex items-center gap-1.5 rounded-md bg-[var(--lg-teal)] px-3 py-1.5 text-sm font-medium text-[var(--lg-on)] hover:opacity-90 disabled:opacity-60"
              >
                {running ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Play className="h-4 w-4" />
                )}
                Run tool
              </button>
            </>
          )}
          {current && <ResultView run={current} />}
        </section>
      </div>

      <section
        aria-label="Recent runs"
        className="rounded-lg border border-[var(--lg-line)] bg-[var(--lg-surface)] p-3"
      >
        <h2 className="mb-2 text-sm font-semibold text-[var(--lg-ink)]">Recent runs</h2>
        {history.length === 0 ? (
          <p className="text-xs text-[var(--lg-muted)]">No runs yet in this browser tab.</p>
        ) : (
          <ul className="divide-y divide-[var(--lg-line2)] text-xs">
            {history.map((h) => (
              <li key={h.id}>
                <button
                  type="button"
                  onClick={() => setCurrent(h)}
                  className="flex w-full flex-wrap items-center gap-x-3 gap-y-0.5 py-1.5 text-left hover:bg-[var(--lg-surface2)]"
                >
                  {h.ok ? (
                    <CircleCheck className="h-3.5 w-3.5 text-[var(--lg-ok)]" />
                  ) : (
                    <CircleX className="h-3.5 w-3.5 text-[var(--lg-bad)]" />
                  )}
                  <span className="font-mono text-[var(--lg-ink)]">{h.tool}</span>
                  <span className="text-[var(--lg-muted)]">{h.server}</span>
                  <span className="text-[var(--lg-muted)]">{h.ms} ms</span>
                  <span className="ml-auto text-[var(--lg-faint)]">
                    {new Date(h.at).toLocaleTimeString()}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function Stat({ label, value, icon }: { label: string; value: string; icon?: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--lg-line)] bg-[var(--lg-surface)] px-2.5 py-1 text-[var(--lg-body)]">
      {icon ?? <Plug className="h-3.5 w-3.5 text-[var(--lg-teal)]" />}
      {label}: <strong className="text-[var(--lg-ink)]">{value}</strong>
    </span>
  );
}

function StatusPill({ conn }: { conn: Conn }) {
  const map = {
    connected: "bg-[var(--lg-okbg)] text-[var(--lg-okt)]",
    connecting: "bg-[var(--lg-infobg)] text-[var(--lg-infot)]",
    unavailable: "bg-[var(--lg-badbg)] text-[var(--lg-badt)]",
  } as const;
  return (
    <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-medium", map[conn.status])}>
      {conn.status === "connected"
        ? "Connected"
        : conn.status === "connecting"
          ? "Connecting"
          : "Unavailable"}
    </span>
  );
}

function SchemaForm({
  schema,
  value,
  onChange,
}: {
  schema: JsonSchema;
  value: Record<string, unknown>;
  onChange: (v: Record<string, unknown>) => void;
}) {
  const props = Object.entries(schema.properties ?? {});
  if (props.length === 0)
    return <p className="text-xs text-[var(--lg-muted)]">This tool takes no inputs.</p>;
  const set = (k: string, v: unknown) => onChange({ ...value, [k]: v });
  const field =
    "w-full rounded-md border border-[var(--lg-line)] bg-[var(--lg-surface)] px-2 py-1.5 text-sm text-[var(--lg-ink)] focus:border-[var(--lg-teal)] focus:outline-none";
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {props.map(([k, p]) => {
        const required = schema.required?.includes(k);
        const id = `mcp-arg-${k}`;
        const v = value[k];
        return (
          <label
            key={k}
            htmlFor={id}
            className={cn(
              "space-y-1",
              p.type === "boolean" && "flex items-center gap-2 space-y-0 self-end",
            )}
          >
            <span className="block font-mono text-xs text-[var(--lg-ink)]">
              {k}
              {required ? " *" : ""}
            </span>
            {p.enum ? (
              <select
                id={id}
                className={field}
                value={String(v ?? "")}
                onChange={(e) => set(k, e.target.value || undefined)}
              >
                {!required && <option value="">(none)</option>}
                {p.enum.map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            ) : p.type === "boolean" ? (
              <input
                id={id}
                type="checkbox"
                checked={v === true}
                onChange={(e) => set(k, e.target.checked)}
                className="h-4 w-4 accent-[var(--lg-teal)]"
              />
            ) : p.type === "number" || p.type === "integer" ? (
              <input
                id={id}
                type="number"
                className={field}
                value={v === undefined ? "" : String(v)}
                min={p.minimum}
                max={p.maximum}
                step={p.type === "integer" ? 1 : "any"}
                placeholder={p.default !== undefined ? `default ${String(p.default)}` : undefined}
                onChange={(e) => set(k, e.target.value === "" ? undefined : Number(e.target.value))}
              />
            ) : (
              <input
                id={id}
                type="text"
                className={field}
                value={String(v ?? "")}
                maxLength={p.maxLength}
                placeholder={p.format === "uuid" ? "UUID" : undefined}
                onChange={(e) => set(k, e.target.value)}
              />
            )}
            {p.description && p.type !== "boolean" && (
              <span className="block text-[11px] text-[var(--lg-muted)]">{p.description}</span>
            )}
          </label>
        );
      })}
    </div>
  );
}

function ResultView({ run }: { run: Run }) {
  const body = useMemo(
    () => (run.result == null ? "" : JSON.stringify(run.result, null, 2)),
    [run],
  );
  return (
    <div className="space-y-2 border-t border-[var(--lg-line2)] pt-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span
          className={cn(
            "inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium",
            run.ok
              ? "bg-[var(--lg-okbg)] text-[var(--lg-okt)]"
              : "bg-[var(--lg-badbg)] text-[var(--lg-badt)]",
          )}
        >
          {run.ok ? <CircleCheck className="h-3.5 w-3.5" /> : <CircleX className="h-3.5 w-3.5" />}
          {run.ok ? "Success" : "Error"}
        </span>
        <span className="inline-flex items-center gap-1 text-[var(--lg-muted)]">
          <Clock className="h-3.5 w-3.5" />
          {run.ms} ms
        </span>
        <span className="min-w-0 break-all font-mono text-[var(--lg-muted)]">
          {run.tool} {JSON.stringify(run.args)}
        </span>
      </div>
      {run.errorText && (
        <p className="break-words rounded-md bg-[var(--lg-badbg)] p-2 text-xs text-[var(--lg-badt)]">
          {run.errorText}
        </p>
      )}
      {body && (
        <pre className="max-h-[480px] overflow-auto rounded-md border border-[var(--lg-line2)] bg-[var(--lg-surface2)] p-3 font-mono text-[11.5px] leading-relaxed text-[var(--lg-ink)]">
          {body}
        </pre>
      )}
    </div>
  );
}
