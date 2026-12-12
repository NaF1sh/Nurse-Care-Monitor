import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Send, Sparkles } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { askNurseCare, type ChatTurn } from "@/lib/assistant.functions";
import { useStore } from "@/lib/store";
import { useDataScope, useSimulatedBands } from "@/lib/queries";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/ask")({
  head: () => ({ meta: [{ title: "Ask NurseCare — NurseCare Monitor" }] }),
  component: AskPage,
});

const SUGGESTIONS = [
  "Which ward needs help right now?",
  "Who in ICU can take an urgent admission?",
  "How has Ayesha's stress changed in the last hour?",
  "Who can see my stress data?",
  "Emergency e ke ke available?",
];

const TOOL_LABEL: Record<string, string> = {
  get_ward_status: "checked ward status",
  list_nurses: "checked nurses on shift",
  recommend_nurse: "ran the assignment logic",
  get_band_history: "read band history",
  search_handbook: "searched the NurseCare handbook",
};

type Msg = ChatTurn & { tools?: string[]; error?: boolean };

function AskPage() {
  const { isDemoMode } = useStore();
  // Demo workspace, or an authorized test hospital (the server re-checks membership and test status).
  const scope = useDataScope();
  const sim = useSimulatedBands();
  const testHospital = !isDemoMode && sim.enabled && !!scope.hospitalId;
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [messages, busy]);

  async function send(text: string) {
    const q = text.trim();
    if (!q || busy) return;
    const next: Msg[] = [...messages, { role: "user", text: q }];
    setMessages(next);
    setInput("");
    setBusy(true);
    try {
      const history = next.filter((m) => !m.error).map(({ role, text }) => ({ role, text }));
      // Never leave the user stuck on "Thinking…": give up after 60 seconds.
      const r = await Promise.race([
        askNurseCare({ data: { messages: history, hospitalId: testHospital ? scope.hospitalId : null } }),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 60_000)),
      ]);
      setMessages([...next, r.ok ? { role: "assistant", text: r.text, tools: r.tools } : { role: "assistant", text: r.text, error: true }]);
    } catch {
      setMessages([...next, { role: "assistant", text: "No answer came back (the AI service may be busy or the page lost its connection). Try again in a minute.", error: true }]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppShell title="Ask NurseCare">
      <header className="mb-5">
        <h1 className="flex items-center gap-2 text-2xl font-semibold text-[var(--lg-ink)]"><Sparkles className="h-6 w-6 text-[var(--lg-teal)]" /> Ask NurseCare</h1>
        <p className="mt-1 text-sm text-[var(--lg-muted)]">Ask about wards and nurses in plain words: English, Bangla or Banglish. Answers use fictional shift data and available model results on simulated readings (Google Gemini). Workload is scripted; this is not a live hospital copilot.</p>
      </header>

      {testHospital && (
        <p className="mb-3 max-w-3xl rounded-lg border border-dashed border-[var(--lg-line2)] p-3 text-xs text-[var(--lg-muted)]">Test hospital: answers use this hospital's test nurses linked to simulated bands (simulated readings, actual model outputs) and the handbook. Workload and capacity are not recorded here. Read-only: the assistant cannot send messages or record actions.</p>
      )}
      {!isDemoMode && !testHospital ? (
        <div className="rounded-xl border border-[var(--lg-line)] bg-[var(--lg-surface)] p-5 text-sm text-[var(--lg-body)]">
          Ask NurseCare is available in the demo workspace or a test hospital, so no real hospital data is sent to an outside AI service.
        </div>
      ) : (
        <div className="flex max-w-3xl flex-col rounded-xl border border-[var(--lg-line)] bg-[var(--lg-surface)]">
          <div className="min-h-[320px] space-y-3 p-4">
            {messages.length === 0 && (
              <div>
                <p className="mb-3 text-sm text-[var(--lg-muted)]">Try one of these:</p>
                <div className="flex flex-wrap gap-2">
                  {SUGGESTIONS.map((s) => (
                    <button key={s} type="button" onClick={() => void send(s)} className="rounded-full border border-[var(--lg-line2)] bg-[var(--lg-tealbg)] px-3 py-1.5 text-sm text-[var(--lg-ink)] hover:border-[var(--lg-teal)]">{s}</button>
                  ))}
                </div>
              </div>
            )}
            {messages.map((m, i) => (
              <div key={i} className={cn("flex", m.role === "user" ? "justify-end" : "justify-start")}>
                <div className={cn("max-w-[85%] whitespace-pre-wrap rounded-2xl px-4 py-2.5 text-sm",
                  m.role === "user" ? "bg-[var(--lg-teal)] text-[var(--lg-on)]"
                    : m.error ? "border border-[var(--lg-warn)] bg-[var(--lg-warnbg)] text-[var(--lg-warnt)]"
                    : "bg-[var(--lg-surface2)] text-[var(--lg-ink)]")}>
                  {m.text}
                  {m.tools && m.tools.length > 0 && (
                    <div className="mt-1.5 text-[11px] text-[var(--lg-faint)]">NurseCare data: {[...new Set(m.tools)].map((t) => TOOL_LABEL[t] ?? t).join(", ")}</div>
                  )}
                </div>
              </div>
            ))}
            {busy && <div className="text-sm text-[var(--lg-muted)]">Thinking…</div>}
            <div ref={endRef} />
          </div>
          <form className="flex gap-2 border-t border-[var(--lg-line)] p-3" onSubmit={(e) => { e.preventDefault(); void send(input); }}>
            <input value={input} onChange={(e) => setInput(e.target.value)} maxLength={1000} placeholder="Ask about a ward or a nurse…" aria-label="Your question"
              className="flex-1 rounded-lg border border-[var(--lg-line2)] bg-[var(--lg-page)] px-3 py-2 text-sm text-[var(--lg-ink)] outline-none focus:border-[var(--lg-teal)]" />
            <button type="submit" disabled={busy || !input.trim()} className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--lg-teal)] px-4 py-2 text-sm font-medium text-[var(--lg-on)] disabled:opacity-50">
              <Send className="h-4 w-4" /> Ask
            </button>
          </form>
          <p className="px-4 pb-3 text-[11px] text-[var(--lg-faint)]">{testHospital ? "Test nurses with simulated readings." : "Fictional demo nurses only."} Suggestions, not decisions: the charge nurse decides. Stress levels are model outputs, not a diagnosis.</p>
        </div>
      )}
    </AppShell>
  );
}
