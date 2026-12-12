// Ask NurseCare: a chatbot on Google Gemini (free tier) that answers using the same read-only tools
// as the MCP server: the fictional demo, or an authorized TEST hospital's test nurses linked to
// simulated bands (checked as the signed-in user, migration 0009). The Gemini key stays on the server
// (GEMINI_API_KEY). Real hospital records are never sent through this.
import { createServerFn } from "@tanstack/react-start";
import { getBandHistory, getWardStatus, listNurses, recommendNurse, NEEDS, type Need, type RosterEntry, type ToolConfig } from "./nurse-tools";
import { optionalSupabaseAuth } from "./optional-auth";

export interface ChatTurn { role: "user" | "assistant"; text: string }
export type ChatReply =
  | { ok: true; text: string; tools: string[] }
  | { ok: false; reason: "not_configured" | "not_allowed" | "rate_limited" | "model_error"; text: string };

const MAX_TURNS = 12;
const MAX_CHARS = 1000;
const MAX_TOOL_ROUNDS = 4;

const SYSTEM = `You are "Ask NurseCare", the assistant inside NurseCare Monitor, a hospital staff-capacity dashboard.
Answer questions about wards and nurses using the tools. Always call a tool for live facts; never invent nurses, numbers or states.
For questions about how NurseCare works, its rules, privacy (who sees what), the band, the AI model, rest, reports or fairness, call search_handbook and answer only from the passages it returns, naming the source in brackets like [Privacy and who sees what]. If the handbook does not cover it, say so.
Status words: Available, Limited, At capacity. Ward strain: Stable, Elevated, High, Critical.
Stress levels come from an AI model on simulated band readings (the model answers NORMAL or ALERT; ALERT is its sustained high-stress alarm, shown as High). Never call them a medical diagnosis.
When recommending support, give: observation with source/timestamp if available; uncertainty or missing information; one proposed check-in, rest discussion or coverage review; and the supervisor approval step. Never infer qualifications, actual workload, notification acknowledgements or completed interventions: these tools do not expose them. Say those records are unavailable and direct the supervisor to Notifications or Activity History. Do not imply improved readings were caused by an intervention. Never recommend discipline or productivity rankings. Physiological strain is experimental, not a diagnosis of stress or burnout.
Recommendations are suggestions; the charge nurse decides. You cannot send requests or change anything; if asked, point to the "Request a nurse" page.
This is demo data with fictional nurses. Keep answers short (2 to 6 lines), friendly and plain.
Reply in the user's language: English, Bangla, or Banglish (Bangla in Latin letters) as they write.`;

const TOOLS = [{
  functionDeclarations: [
    { name: "get_ward_status", description: "Hospital-wide summary and each ward's strain with counts of Available, Limited and At capacity nurses.", parameters: { type: "object", properties: {} } },
    { name: "list_nurses", description: "Nurses on shift with status and reasons. Optionally one ward.", parameters: { type: "object", properties: { ward: { type: "string", description: "ICU, Emergency, Pediatrics, Surgery or General" } } } },
    { name: "recommend_nurse", description: "Who should take a request on a ward, and who is skipped and why. Does not send anything.", parameters: { type: "object", properties: { ward: { type: "string" }, need: { type: "string", enum: Object.keys(NEEDS), description: "admission, help (with a patient), task (meds/vitals) or break (cover)" }, urgent: { type: "boolean" } }, required: ["ward", "need"] } },
    { name: "search_handbook", description: "Search the NurseCare handbook (privacy, who sees what, the band and AI model, capacity colours, fair assignment, rest, reports, SOS). Use for any 'how/why/who can' question about the product.", parameters: { type: "object", properties: { query: { type: "string", description: "The question in English" } }, required: ["query"] } },
    { name: "get_band_history", description: "How a band nurse's AI stress result changed recently. Band nurses: Ayesha, Rahim, Fatema, Karim, Salma.", parameters: { type: "object", properties: { nurse: { type: "string" }, minutes: { type: "integer" } }, required: ["nurse"] } },
  ],
}];

function toolConfig(): ToolConfig {
  return {
    // Public values: fall back to the build-time ones when the host provides no runtime env.
    supabaseUrl: process.env["SUPABASE_URL"] || import.meta.env["VITE_SUPABASE_URL"],
    supabaseKey: process.env["SUPABASE_PUBLISHABLE_KEY"] || import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"],
  };
}

async function runTool(name: string, args: Record<string, unknown>, cfg: ToolConfig, key: string): Promise<string> {
  const str = (v: unknown) => (typeof v === "string" ? v.slice(0, 60) : "");
  switch (name) {
    case "get_ward_status": return getWardStatus(cfg);
    case "list_nurses": return listNurses(cfg, str(args["ward"]) || undefined);
    case "recommend_nurse": {
      const need = (Object.keys(NEEDS) as Need[]).includes(args["need"] as Need) ? (args["need"] as Need) : "help";
      return recommendNurse(cfg, str(args["ward"]), need, args["urgent"] === true);
    }
    case "search_handbook": {
      const { searchHandbook } = await import("./rag.server");
      return searchHandbook(key, typeof args["query"] === "string" ? args["query"] : "");
    }
    case "get_band_history": return getBandHistory(cfg, str(args["nurse"]), typeof args["minutes"] === "number" ? args["minutes"] : 60);
    default: return `Unknown tool ${name}.`;
  }
}

type Part = { text?: string; functionCall?: { name: string; args?: Record<string, unknown> }; [k: string]: unknown };
type Content = { role: "user" | "model"; parts: Part[] };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TEST_SYSTEM = `\nThis is an authorized TEST hospital, not the demo: tools return its test nurse records linked to SIMULATED bands. Always say readings are simulated and the stress level is the model's output on simulated readings. There is no workload, capacity or qualification data: never invent it. Only the supervisor decides and approves any action.`;

export function validateChat(input: { messages: ChatTurn[]; hospitalId?: string | null }): { messages: ChatTurn[]; hospitalId: string | null } {
  if (!input || !Array.isArray(input.messages) || input.messages.length === 0) throw new Error("No message");
  const messages = input.messages.slice(-MAX_TURNS).map((m) => ({
    role: m?.role === "assistant" ? "assistant" as const : "user" as const,
    text: String(m?.text ?? "").slice(0, MAX_CHARS),
  })).filter((m) => m.text.trim());
  if (messages.at(-1)?.role !== "user") throw new Error("Last message must be from the user");
  const hospitalId = input.hospitalId == null ? null : String(input.hospitalId);
  if (hospitalId !== null && !UUID.test(hospitalId)) throw new Error("Invalid hospital");
  return { messages, hospitalId };
}

type RpcCaller = { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> };

/**
 * Test-hospital roster read AS THE SIGNED-IN USER (RLS + consent), never with the service role.
 * Returns null unless the database confirms the caller belongs to a test hospital.
 */
export async function loadTestRoster(client: RpcCaller | null, hospitalId: string): Promise<RosterEntry[] | null> {
  if (!client) return null;
  const on = await client.rpc("hospital_simulation_enabled", { _hospital_id: hospitalId });
  if (on.error || on.data !== true) return null;
  const roster = await client.rpc("simulated_band_roster", { _hospital_id: hospitalId });
  if (roster.error || !Array.isArray(roster.data)) return null;
  return (roster.data as RosterEntry[]).slice(0, 50).map((r) => ({ band_code: String(r.band_code), full_name: String(r.full_name).slice(0, 120), ward: r.ward == null ? null : String(r.ward).slice(0, 60) }));
}

export const askNurseCare = createServerFn({ method: "POST" })
  .middleware([optionalSupabaseAuth])
  .inputValidator(validateChat)
  .handler(async ({ data, context }): Promise<ChatReply> => {
    const key = process.env["GEMINI_API_KEY"];
    if (!key) return { ok: false, reason: "not_configured", text: "Ask NurseCare is not switched on yet (no Gemini key on the server)." };
    // Fast "lite" model first (the full Flash model can think for a long time on the free tier),
    // then fall back to others when one is busy, missing or slow.
    const models = [...new Set([process.env["GEMINI_MODEL"] || "gemini-flash-lite-latest", "gemini-2.5-flash-lite", "gemini-flash-latest"])]
      .map((m) => m.replace(/[^a-z0-9.-]/gi, ""));
    const cfg = toolConfig();
    if (data.hospitalId) {
      const roster = await loadTestRoster(context.supabase as unknown as RpcCaller | null, data.hospitalId);
      if (!roster) return { ok: false, reason: "not_allowed", text: "Ask NurseCare works in the demo workspace or in a test hospital you belong to. Real hospital records are never sent to the AI service." };
      cfg.roster = roster;
    }
    const contents: Content[] = data.messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.text }] }));
    const used: string[] = [];
    // One overall budget so the user never waits more than about 40 seconds.
    const deadline = Date.now() + 45_000;
    const failures: string[] = [];

    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      const body = JSON.stringify({ systemInstruction: { parts: [{ text: cfg.roster ? SYSTEM + TEST_SYSTEM : SYSTEM }] }, contents, tools: TOOLS, generationConfig: { temperature: 0.3, maxOutputTokens: 600 } });
      let res: Response | null = null;
      let model = models[0]!;
      attempts: for (const m of models) {
        for (let attempt = 0; attempt < 1; attempt++) {
          const left = deadline - Date.now();
          if (left < 3_000) break attempts;
          model = m;
          try {
            res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, {
              method: "POST",
              headers: { "Content-Type": "application/json", "x-goog-api-key": key },
              body,
              signal: AbortSignal.timeout(Math.min(20_000, left)),
            });
          } catch (e) {
            res = null;
            failures.push(`${m}: ${(e as Error)?.name === "TimeoutError" ? "timeout" : "network"}`);
            continue;
          }
          if (!res.ok) failures.push(`${m}: ${res.status}`);
          // Busy or unavailable: wait briefly and retry, then try the next model. Anything else is final.
          if (res && res.status !== 503 && res.status !== 500 && res.status !== 404) break attempts;
          if (res?.status === 404) break;
          await new Promise((r) => setTimeout(r, 500));
        }
      }
      if (!res) {
        console.error(JSON.stringify({ event: "ask_nursecare_error", failures }));
        return { ok: false, reason: "model_error", text: `Gemini did not answer in time. Try again in a minute. (Details: ${failures.join(", ") || "no attempt"})` };
      }
      if (res.status === 429) return { ok: false, reason: "rate_limited", text: "The free Gemini limit is used up for now. Try again in a minute (or tomorrow if the daily limit is reached)." };
      if (res.status === 503 || res.status === 500) return { ok: false, reason: "model_error", text: `Gemini is busy right now (Google's free tier is overloaded). Try again in a minute. (Details: ${failures.join(", ")})` };
      if (!res.ok) {
        console.error(JSON.stringify({ event: "ask_nursecare_error", status: res.status, model }));
        return { ok: false, reason: "model_error", text: `Gemini returned an error (${failures.join(", ")}). If this keeps happening, check GEMINI_MODEL in Vercel.` };
      }
      let reply: { candidates?: { content?: Content }[] };
      try { reply = await res.json(); } catch {
        return { ok: false, reason: "model_error", text: "The AI service returned an unreadable response. Manual check-ins and notifications remain available." };
      }
      const content = reply.candidates?.[0]?.content;
      const parts = content?.parts ?? [];
      const calls = parts.filter((p) => p.functionCall);
      if (calls.length === 0) {
        const text = parts.map((p) => p.text ?? "").join("").trim();
        return { ok: true, text: text || "Sorry, I don't have an answer for that.", tools: used };
      }
      // Send the model's turn back unchanged (it may carry thought signatures), then the tool results.
      contents.push({ role: "model", parts });
      const results: Part[] = [];
      for (const p of calls) {
        const { name, args } = p.functionCall!;
        used.push(name);
        let result: string;
        try {
          if (Date.now() >= deadline) throw new Error("deadline");
          result = await runTool(name, args ?? {}, cfg, key);
        } catch {
          return { ok: false, reason: "model_error", text: "Supporting data could not be retrieved. No action was taken. Use the manual notification workflow or try again." };
        }
        results.push({ functionResponse: { name, response: { result } } });
      }
      contents.push({ role: "user", parts: results });
    }
    return { ok: true, text: "That needed too many steps. Try asking one thing at a time.", tools: used };
  });
