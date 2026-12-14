// Tool registration helper shared by every NurseCare MCP server: read-only annotations, a JSON
// output schema, structured content plus a text rendering, and errors returned as safe tool errors.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ZodRawShape } from "zod";

export const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
} as const;

/** An expected failure with a stable code, safe to show to the caller. */
export class ToolError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ToolError";
  }
}

/** Removes anything that looks like a credential, token, key or endpoint from text shown to a client. */
export function redact(text: string): string {
  return text
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, "[token]")
    .replace(/sb_(secret|publishable)_[\w-]+/g, "[key]")
    .replace(/hf_[A-Za-z0-9]+/g, "[token]")
    .replace(/AIza[\w-]{20,}/g, "[key]")
    .replace(/postgres(ql)?:\/\/\S+/gi, "[connection-string]")
    .replace(/https?:\/\/[^\s"')]+/gi, "[url]")
    .slice(0, 500);
}

export interface ToolDef<I extends ZodRawShape, O extends ZodRawShape> {
  title: string;
  description: string;
  inputSchema: I;
  outputSchema: O;
  /** True when the tool reaches a service outside this machine (database or model Space). */
  openWorld: boolean;
}

export type ToolOutput = { summary: string; data: Record<string, unknown> };

/** Registers a read-only tool. The handler returns a one-line summary plus the structured result. */
export function registerReadOnly<I extends ZodRawShape, O extends ZodRawShape>(
  server: McpServer,
  name: string,
  def: ToolDef<I, O>,
  handler: (args: { [K in keyof I]: I[K]["_output"] }) => Promise<ToolOutput>,
): void {
  // The SDK's generic overloads do not narrow well across zod versions; shapes are validated at runtime.
  const register = server.registerTool.bind(server) as unknown as (
    n: string,
    c: Record<string, unknown>,
    cb: (args: Record<string, unknown>) => Promise<unknown>,
  ) => void;
  register(
    name,
    {
      title: def.title,
      description: def.description,
      inputSchema: def.inputSchema,
      outputSchema: def.outputSchema,
      annotations: { ...READ_ONLY, title: def.title, openWorldHint: def.openWorld },
    },
    async (args) => {
      try {
        const out = await handler(args as { [K in keyof I]: I[K]["_output"] });
        return {
          content: [
            { type: "text", text: `${out.summary}\n\n${JSON.stringify(out.data, null, 2)}` },
          ],
          structuredContent: out.data,
        };
      } catch (e) {
        const code = e instanceof ToolError ? e.code : "internal_error";
        const message =
          e instanceof ToolError ? e.message : "The tool failed unexpectedly. No data was changed.";
        if (!(e instanceof ToolError))
          console.error(
            JSON.stringify({
              event: "mcp_tool_error",
              tool: name,
              message: redact(String((e as Error)?.message ?? e)),
            }),
          );
        return { isError: true, content: [{ type: "text", text: `${code}: ${redact(message)}` }] };
      }
    },
  );
}

export const nowIso = () => new Date().toISOString();
export const ageSeconds = (iso: string | null | undefined, now = Date.now()): number | null => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? Math.round((now - t) / 1000) : null;
};
export const round = (n: number, d = 3) => Math.round(n * 10 ** d) / 10 ** d;
export function stats(values: number[]): {
  n: number;
  min: number | null;
  mean: number | null;
  max: number | null;
} {
  if (!values.length) return { n: 0, min: null, mean: null, max: null };
  return {
    n: values.length,
    min: round(Math.min(...values)),
    mean: round(values.reduce((a, b) => a + b, 0) / values.length),
    max: round(Math.max(...values)),
  };
}
