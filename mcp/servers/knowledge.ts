// 2. Knowledge & RAG MCP: the NurseCare handbook that Ask NurseCare cites. Reuses the production
// retrieval pipeline in src/lib/rag.server.ts (Gemini embeddings, pgvector, full-text search, RRF in
// match_knowledge) and the handbook/chunker in src/lib/knowledge.ts. Read-only: it never embeds or
// upserts the corpus; a stale index is reported, not rebuilt.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { chunkHandbook, HANDBOOK, KNOWLEDGE_VERSION } from "../../src/lib/knowledge";
import {
  DIMS,
  EMBED_MODEL,
  keywordMatchIds,
  matchHandbook,
  readIndexedVersions,
  RETRIEVAL,
} from "../../src/lib/rag.server";
import type { McpConfig } from "../lib/config";
import { nowIso, registerReadOnly, round, ToolError } from "../lib/tool";

export const KNOWLEDGE_INFO = { name: "nursecare-knowledge", version: "1.0.0" } as const;

const pipeline = {
  embedding_model: EMBED_MODEL,
  dimensions: DIMS,
  vector_index: "pgvector cosine distance on public.knowledge_chunks",
  keyword_index: `PostgreSQL full-text search (websearch syntax, '${RETRIEVAL.keywordConfig}' configuration)`,
  fusion: `Reciprocal Rank Fusion: score = 1/(${RETRIEVAL.rrfK} + vector rank) + 1/(${RETRIEVAL.rrfK} + keyword rank), top ${RETRIEVAL.candidatesPerRetriever} candidates per retriever`,
  chunking:
    "One chunk per handbook section, split at paragraphs above 900 characters; each chunk is embedded with a document/section context header.",
};

type IndexStatus = {
  checked: boolean;
  reason: string | null;
  indexed_chunks: number | null;
  current_version_chunks: number | null;
  stale_chunks: number | null;
  up_to_date: boolean | null;
};

function requireRetrieval(cfg: McpConfig): string {
  if (!cfg.geminiKey || !cfg.serviceRoleConfigured || !cfg.supabaseUrl) {
    throw new ToolError(
      "retrieval_not_configured",
      "Hybrid retrieval needs GEMINI_API_KEY (query embedding) and SUPABASE_SERVICE_ROLE_KEY (the knowledge index is server-only) in this MCP server's environment. list_knowledge_sources and retrieve_document_section work without them.",
    );
  }
  return cfg.geminiKey;
}

async function indexStatus(cfg: McpConfig): Promise<IndexStatus> {
  if (!cfg.serviceRoleConfigured || !cfg.supabaseUrl) {
    return {
      checked: false,
      reason: "SUPABASE_SERVICE_ROLE_KEY not configured",
      indexed_chunks: null,
      current_version_chunks: null,
      stale_chunks: null,
      up_to_date: null,
    };
  }
  try {
    const stored = await readIndexedVersions();
    const expected = chunkHandbook();
    const current = stored.filter((r) => r.version === KNOWLEDGE_VERSION).length;
    const stale = expected.filter(
      (c) => !stored.some((r) => r.id === c.id && r.version === KNOWLEDGE_VERSION),
    ).length;
    return {
      checked: true,
      reason: null,
      indexed_chunks: stored.length,
      current_version_chunks: current,
      stale_chunks: stale,
      up_to_date: stale === 0 && stored.length === expected.length,
    };
  } catch {
    return {
      checked: false,
      reason: "knowledge index could not be read",
      indexed_chunks: null,
      current_version_chunks: null,
      stale_chunks: null,
      up_to_date: null,
    };
  }
}

const indexStatusSchema = z.object({
  checked: z.boolean(),
  reason: z.string().nullable(),
  indexed_chunks: z.number().nullable(),
  current_version_chunks: z.number().nullable(),
  stale_chunks: z.number().nullable(),
  up_to_date: z.boolean().nullable(),
});
const passage = z.object({
  rank: z.number(),
  chunk_id: z.string(),
  document: z.string(),
  section: z.string(),
  citation: z.string(),
  content: z.string(),
  cosine_similarity: z.number(),
});

export function createKnowledgeServer(cfg: McpConfig): McpServer {
  const server = new McpServer(KNOWLEDGE_INFO, {
    instructions:
      "Search and read the NurseCare handbook: privacy, the wristband and AI model, capacity colours, fair assignment, rest, reports and alerts. Cite passages as [Document > Section]. Read-only; the handbook describes product behaviour, not medical guidance.",
  });

  registerReadOnly(
    server,
    "search_handbook",
    {
      title: "Search the handbook",
      description:
        "Hybrid semantic + keyword search of the NurseCare handbook, exactly as Ask NurseCare retrieves it (Gemini query embedding, pgvector, full-text search, Reciprocal Rank Fusion). Returns ranked passages with citations.",
      inputSchema: {
        query: z
          .string()
          .min(2)
          .max(300)
          .describe("Question or keywords, e.g. 'who can see stress numbers'"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(RETRIEVAL.maxResults)
          .default(4)
          .describe("Passages to return (1-8)"),
      },
      outputSchema: {
        query: z.string(),
        handbook_version: z.string(),
        results: z.array(passage),
        index: indexStatusSchema,
        generated_at: z.string(),
      },
      openWorld: true,
    },
    async ({ query, limit }) => {
      const key = requireRetrieval(cfg);
      const [rows, index] = await Promise.all([
        matchHandbook(key, query, limit).catch(() => {
          throw new ToolError(
            "retrieval_failed",
            "Hybrid retrieval failed (embedding service or knowledge index unavailable).",
          );
        }),
        indexStatus(cfg),
      ]);
      const results = rows.map((r, i) => ({
        rank: i + 1,
        chunk_id: r.id,
        document: r.title,
        section: r.section,
        citation: `[${r.title} > ${r.section}]`,
        content: r.content,
        cosine_similarity: round(r.similarity, 4),
      }));
      return {
        summary: results.length
          ? `${results.length} passages; top: ${results[0]!.citation}`
          : "No handbook passage matches.",
        data: {
          query,
          handbook_version: KNOWLEDGE_VERSION,
          results,
          index,
          generated_at: nowIso(),
        },
      };
    },
  );

  registerReadOnly(
    server,
    "retrieve_document_section",
    {
      title: "Read a handbook section",
      description:
        "Returns the full text of a handbook document or one of its sections, exactly as chunked for the search index. Use after search_handbook to read around a citation. Works offline from the repository's handbook.",
      inputSchema: {
        document_id: z
          .string()
          .max(40)
          .describe("Document id from list_knowledge_sources, e.g. privacy, band, capacity"),
        section: z
          .string()
          .max(120)
          .optional()
          .describe(
            "Section heading (case-insensitive) or chunk id, e.g. 'Consent and deleting data' or 'privacy-3'. Omit for the whole document.",
          ),
      },
      outputSchema: {
        document_id: z.string(),
        document: z.string(),
        handbook_version: z.string(),
        sections: z.array(
          z.object({
            chunk_id: z.string(),
            section: z.string(),
            citation: z.string(),
            content: z.string(),
          }),
        ),
      },
      openWorld: false,
    },
    async ({ document_id, section }) => {
      const doc = HANDBOOK.find((d) => d.id === document_id.trim().toLowerCase());
      if (!doc)
        throw new ToolError(
          "unknown_document",
          `Unknown document "${document_id}". Documents: ${HANDBOOK.map((d) => d.id).join(", ")}.`,
        );
      const chunks = chunkHandbook([doc]);
      const q = section?.trim().toLowerCase();
      const picked = q
        ? chunks.filter((c) => c.id.toLowerCase() === q || c.section.toLowerCase() === q)
        : chunks;
      if (!picked.length)
        throw new ToolError(
          "unknown_section",
          `No section "${section}" in ${doc.title}. Sections: ${chunks.map((c) => c.section).join("; ")}.`,
        );
      return {
        summary: `${doc.title}: ${picked.length} section(s)`,
        data: {
          document_id: doc.id,
          document: doc.title,
          handbook_version: KNOWLEDGE_VERSION,
          sections: picked.map((c) => ({
            chunk_id: c.id,
            section: c.section,
            citation: `[${c.title} > ${c.section}]`,
            content: c.content,
          })),
        },
      };
    },
  );

  registerReadOnly(
    server,
    "list_knowledge_sources",
    {
      title: "List knowledge sources",
      description:
        "Lists the handbook documents and sections that make up the corpus, the handbook version, the retrieval pipeline settings, and (when server credentials allow) whether the stored vector index matches the current handbook version.",
      inputSchema: {},
      outputSchema: {
        handbook_version: z.string(),
        documents: z.array(
          z.object({
            id: z.string(),
            title: z.string(),
            chunks: z.number(),
            sections: z.array(z.string()),
          }),
        ),
        total_chunks: z.number(),
        pipeline: z.object({
          embedding_model: z.string(),
          dimensions: z.number(),
          vector_index: z.string(),
          keyword_index: z.string(),
          fusion: z.string(),
          chunking: z.string(),
        }),
        index: indexStatusSchema,
      },
      openWorld: true,
    },
    async () => {
      const chunks = chunkHandbook();
      const documents = HANDBOOK.map((d) => {
        const own = chunks.filter((c) => c.doc === d.id);
        return {
          id: d.id,
          title: d.title,
          chunks: own.length,
          sections: [...new Set(own.map((c) => c.section))],
        };
      });
      const index = await indexStatus(cfg);
      return {
        summary: `${documents.length} documents, ${chunks.length} chunks, handbook ${KNOWLEDGE_VERSION}; index ${index.checked ? (index.up_to_date ? "up to date" : "stale") : "not checked"}`,
        data: {
          handbook_version: KNOWLEDGE_VERSION,
          documents,
          total_chunks: chunks.length,
          pipeline,
          index,
        },
      };
    },
  );

  registerReadOnly(
    server,
    "get_retrieval_details",
    {
      title: "Explain a retrieval",
      description:
        "Shows how hybrid retrieval ranked passages for a query: fused (RRF) rank, cosine similarity and its rank, whether the keyword retriever matched each chunk, and how many chunks each retriever matched. Use to debug or justify a citation.",
      inputSchema: {
        query: z.string().min(2).max(300).describe("The query to explain"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(RETRIEVAL.maxResults)
          .default(RETRIEVAL.maxResults)
          .describe("Fused results to inspect (1-8)"),
      },
      outputSchema: {
        query: z.string(),
        pipeline: z.object({
          embedding_model: z.string(),
          dimensions: z.number(),
          vector_index: z.string(),
          keyword_index: z.string(),
          fusion: z.string(),
          chunking: z.string(),
        }),
        keyword_matched_chunks: z.number(),
        corpus_chunks: z.number(),
        results: z.array(
          z.object({
            fused_rank: z.number(),
            chunk_id: z.string(),
            citation: z.string(),
            cosine_similarity: z.number(),
            similarity_rank_in_results: z.number(),
            keyword_match: z.boolean(),
            retrieved_by: z.enum(["vector+keyword", "vector"]),
          }),
        ),
        notes: z.array(z.string()),
      },
      openWorld: true,
    },
    async ({ query, limit }) => {
      const key = requireRetrieval(cfg);
      let rows: Awaited<ReturnType<typeof matchHandbook>>;
      let keywordIds: string[];
      try {
        [rows, keywordIds] = await Promise.all([
          matchHandbook(key, query, limit),
          keywordMatchIds(query),
        ]);
      } catch {
        throw new ToolError(
          "retrieval_failed",
          "Hybrid retrieval failed (embedding service or knowledge index unavailable).",
        );
      }
      const kw = new Set(keywordIds);
      const bySim = [...rows].sort((a, b) => b.similarity - a.similarity).map((r) => r.id);
      const results = rows.map((r, i) => ({
        fused_rank: i + 1,
        chunk_id: r.id,
        citation: `[${r.title} > ${r.section}]`,
        cosine_similarity: round(r.similarity, 4),
        similarity_rank_in_results: bySim.indexOf(r.id) + 1,
        keyword_match: kw.has(r.id),
        retrieved_by: kw.has(r.id) ? ("vector+keyword" as const) : ("vector" as const),
      }));
      return {
        summary: `${results.length} fused results; ${keywordIds.length} chunks matched the keyword retriever`,
        data: {
          query,
          pipeline,
          keyword_matched_chunks: keywordIds.length,
          corpus_chunks: chunkHandbook().length,
          results,
          notes: [
            `The ${RETRIEVAL.candidatesPerRetriever} nearest chunks by cosine distance are vector candidates; only chunks matching the full-text query contribute a keyword rank.`,
            "similarity_rank_in_results orders the returned rows by cosine similarity; the database does not expose ranks beyond them.",
            "Retrieval is read-only here: the MCP server never re-embeds or writes the index.",
          ],
        },
      };
    },
  );

  return server;
}
