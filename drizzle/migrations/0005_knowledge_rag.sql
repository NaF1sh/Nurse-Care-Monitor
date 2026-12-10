-- Ask NurseCare document search (RAG): handbook chunks with Gemini embeddings in pgvector.
-- Holds only the public product handbook (src/lib/knowledge.ts), no patient or nurse data.
-- Only the server (service role) reads or writes it; browsers have no access.

create extension if not exists vector with schema extensions;

create table if not exists public.knowledge_chunks (
  id text primary key,
  doc text not null,
  title text not null,
  section text not null,
  content text not null,
  context text not null,
  version text not null,
  embedding extensions.vector(768) not null,
  fts tsvector generated always as (to_tsvector('english', section || ' ' || content)) stored,
  updated_at timestamptz not null default now()
);

alter table public.knowledge_chunks enable row level security;
revoke all on public.knowledge_chunks from anon, authenticated;
grant all on public.knowledge_chunks to service_role;

create index if not exists knowledge_chunks_fts on public.knowledge_chunks using gin (fts);

-- Hybrid search: vector similarity and keyword match, merged with reciprocal rank fusion.
create or replace function public.match_knowledge(query_embedding extensions.vector(768), query_text text, match_count int default 4)
returns table (id text, title text, section text, content text, similarity float)
language sql stable
set search_path = public, extensions
as $$
  with vec as (
    select k.id, row_number() over (order by k.embedding <=> query_embedding) as r
    from knowledge_chunks k
    order by k.embedding <=> query_embedding
    limit 20
  ),
  kw as (
    select k.id, row_number() over (order by ts_rank(k.fts, websearch_to_tsquery('english', query_text)) desc) as r
    from knowledge_chunks k
    where k.fts @@ websearch_to_tsquery('english', query_text)
    limit 20
  ),
  fused as (
    select coalesce(vec.id, kw.id) as id,
           coalesce(1.0 / (60 + vec.r), 0) + coalesce(1.0 / (60 + kw.r), 0) as score
    from vec full outer join kw on vec.id = kw.id
  )
  select k.id, k.title, k.section, k.content, 1 - (k.embedding <=> query_embedding) as similarity
  from fused f join knowledge_chunks k on k.id = f.id
  order by f.score desc
  limit greatest(1, least(match_count, 8));
$$;

revoke all on function public.match_knowledge(extensions.vector, text, int) from public, anon, authenticated;
grant execute on function public.match_knowledge(extensions.vector, text, int) to service_role;
