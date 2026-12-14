// Server-only RAG for Ask NurseCare: embeds the handbook with Gemini embeddings, stores it in
// Supabase pgvector (public.knowledge_chunks, service role only) and searches it with hybrid
// vector + keyword search. The handbook is re-embedded automatically when KNOWLEDGE_VERSION changes.
import { chunkHandbook, KNOWLEDGE_VERSION, type KnowledgeChunk } from "./knowledge";

export const EMBED_MODEL = "gemini-embedding-001";
export const DIMS = 768;
/** Mirrors match_knowledge (migration 0005): top-20 candidates per retriever, fused with RRF k = 60. */
export const RETRIEVAL = {
  candidatesPerRetriever: 20,
  rrfK: 60,
  maxResults: 8,
  keywordConfig: "english",
} as const;

export interface HandbookMatch {
  id: string;
  title: string;
  section: string;
  content: string;
  similarity: number;
}

export async function embed(key: string, texts: string[], task: "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY", titles?: string[]): Promise<number[][]> {
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${EMBED_MODEL}:batchEmbedContents`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({
      requests: texts.map((text, i) => ({
        model: `models/${EMBED_MODEL}`,
        content: { parts: [{ text }] },
        taskType: task,
        outputDimensionality: DIMS,
        ...(titles?.[i] ? { title: titles[i] } : {}),
      })),
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`embed ${res.status}`);
  const body = (await res.json()) as { embeddings?: { values: number[] }[] };
  const out = (body.embeddings ?? []).map((e) => normalise(e.values));
  if (out.length !== texts.length) throw new Error("embed count mismatch");
  return out;
}

/** Truncated Gemini embeddings (768 of 3072 dims) should be re-normalised before cosine search. */
function normalise(v: number[]): number[] {
  const n = Math.hypot(...v) || 1;
  return v.map((x) => x / n);
}

const vec = (v: number[]) => `[${v.join(",")}]`;

let ready: Promise<void> | null = null;

type AdminDb = { from: (t: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any
async function adminDb(): Promise<AdminDb> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as AdminDb;
}

/** Read-only: which chunk ids and handbook versions are stored in the index. */
export async function readIndexedVersions(): Promise<{ id: string; version: string }[]> {
  const { data, error } = await (await adminDb()).from("knowledge_chunks").select("id,version");
  if (error) throw new Error(`knowledge table: ${error.message}`);
  return (data ?? []) as { id: string; version: string }[];
}

/** Read-only hybrid retrieval: Gemini query embedding + match_knowledge (vector + keyword, RRF). Never re-indexes. */
export async function matchHandbook(
  key: string,
  query: string,
  count = 4,
): Promise<HandbookMatch[]> {
  const q = query.trim().slice(0, 300);
  if (!q) return [];
  const [qv] = await embed(key, [q], "RETRIEVAL_QUERY");
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const rpc = (
    supabaseAdmin as unknown as {
      rpc: (
        f: string,
        a: Record<string, unknown>,
      ) => Promise<{ data: unknown; error: { message: string } | null }>;
    }
  ).rpc;
  const { data, error } = await rpc.call(supabaseAdmin, "match_knowledge", {
    query_embedding: vec(qv!),
    query_text: q,
    match_count: Math.max(1, Math.min(RETRIEVAL.maxResults, count)),
  });
  if (error) throw new Error(error.message);
  return (data ?? []) as HandbookMatch[];
}

/** Read-only: chunk ids the keyword (full-text, websearch syntax) retriever matches, as match_knowledge does. */
export async function keywordMatchIds(query: string): Promise<string[]> {
  const q = query.trim().slice(0, 300);
  if (!q) return [];
  const { data, error } = await (
    await adminDb()
  )
    .from("knowledge_chunks")
    .select("id")
    .textSearch("fts", q, { type: "websearch", config: RETRIEVAL.keywordConfig });
  if (error) throw new Error(`keyword search: ${error.message}`);
  return ((data ?? []) as { id: string }[]).map((r) => r.id);
}

/** Make sure the stored chunks match the current handbook version; embed and upsert if not. */
async function ensureIndexed(key: string): Promise<void> {
  const db = await adminDb();
  const chunks = chunkHandbook();
  const stored = new Map<string, string>(
    (await readIndexedVersions()).map((r) => [r.id, r.version]),
  );
  const stale = chunks.filter((c) => stored.get(c.id) !== KNOWLEDGE_VERSION);
  const removed = [...stored.keys()].filter((id) => !chunks.some((c) => c.id === id));
  if (stale.length) {
    const vectors: number[][] = [];
    for (let i = 0; i < stale.length; i += 50) {
      const batch = stale.slice(i, i + 50);
      // Contextual chunks: the document/section header is embedded together with the text.
      vectors.push(...(await embed(key, batch.map((c) => `${c.context}\n${c.content}`), "RETRIEVAL_DOCUMENT", batch.map((c) => c.title))));
    }
    const rows = stale.map((c: KnowledgeChunk, i) => ({
      id: c.id, doc: c.doc, title: c.title, section: c.section, content: c.content, context: c.context,
      version: KNOWLEDGE_VERSION, embedding: vec(vectors[i]!), updated_at: new Date().toISOString(),
    }));
    const up = await db.from("knowledge_chunks").upsert(rows);
    if (up.error) throw new Error(`knowledge upsert: ${up.error.message}`);
  }
  if (removed.length) await db.from("knowledge_chunks").delete().in("id", removed);
}

export async function searchHandbook(key: string, query: string): Promise<string> {
  const q = query.trim().slice(0, 300);
  if (!q) return "Empty question.";
  try {
    ready ??= ensureIndexed(key).catch((e) => { ready = null; throw e; });
    await ready;
    const rows = await matchHandbook(key, q, 4);
    if (rows.length === 0) return "Nothing in the NurseCare handbook matches this question.";
    return [
      "Handbook passages (cite the source in brackets when you use one):",
      ...rows.map((r) => `[${r.title} > ${r.section}] ${r.content}`),
    ].join("\n\n");
  } catch (e) {
    console.error(JSON.stringify({ event: "ask_nursecare_rag_error", message: String((e as Error).message).slice(0, 120) }));
    return "The handbook search is not available right now. Answer only from the live data tools, and say you could not check the handbook.";
  }
}
