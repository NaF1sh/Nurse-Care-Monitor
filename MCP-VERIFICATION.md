# NurseCare MCP ecosystem: verification

Branch `feature/mcp-ecosystem`, verified 2026-12-14. Five independent, read-only MCP servers
built with the official MCP TypeScript SDK (`@modelcontextprotocol/sdk` 1.32.2) on stdio. Each
server reuses NurseCare's existing service code rather than re-implementing business logic.

| # | Server id | Launch | Purpose |
| - | --------- | ------ | ------- |
| 1 | `nursecare` | `npm run mcp:monitoring` (and the original `npm run mcp`) | Ward capacity, nurses on shift, fair recommendations, band history |
| 2 | `nursecare-knowledge` | `npm run mcp:knowledge` | Handbook search and reading through the production hybrid RAG pipeline |
| 3 | `nursecare-ml-diagnostics` | `npm run mcp:ml` | Model health, documented limitations, calibration, prediction behaviour |
| 4 | `nursecare-analytics` | `npm run mcp:analytics` | Workload, strain trends, interventions, notification statistics |
| 5 | `nursecare-system` | `npm run mcp:system` | Service, scheduler and database health; ecosystem self-description |

**Results at a glance**

- Live run through a real MCP client over stdio (the public demo database and the public model
  Space): 17 of 20 tools succeeded. The other 3 returned the expected, documented refusals,
  because this machine has no retrieval secrets and no hospital session token.
- Isolated integration tests: 42 of 42 pass. Every tool on every server succeeds against an
  embedded Postgres that runs the real migrations and RLS, including hospital isolation.
- Full regression: 28 files and 243 tests pass. The baseline before this work was 26 files and
  201 tests.
- TypeScript: the root project and the new `mcp/` project both report 0 errors (the baseline was
  also 0). The production build succeeds.

## 0. Submission table

All five servers are built with the official MCP TypeScript SDK (`@modelcontextprotocol/sdk` 1.32.2) and use the stdio transport. Every tool is read-only. Repository: `Nurse-Care-Monitor`, branch `feature/mcp-ecosystem`.

| Server | Tools | Tool names | SDK | Transport | Purpose | Repository path |
| ------ | ----: | ---------- | --- | --------- | ------- | --------------- |
| `nursecare` (Monitoring) | 4 | `get_ward_status`, `list_nurses`, `recommend_nurse`, `get_band_history` | MCP TypeScript SDK 1.32.2 | stdio | Ward capacity, nurses on shift, fair assignment recommendations, band stress history (demo data) | `mcp/nursecare-server.ts` → `mcp/servers/monitoring.ts` |
| `nursecare-knowledge` (Knowledge & RAG) | 4 | `search_handbook`, `retrieve_document_section`, `list_knowledge_sources`, `get_retrieval_details` | MCP TypeScript SDK 1.32.2 | stdio | Search and read the NurseCare handbook through the production hybrid RAG pipeline (Gemini embeddings, pgvector, full-text search, RRF) | `mcp/knowledge-server.ts` → `mcp/servers/knowledge.ts` |
| `nursecare-ml-diagnostics` (ML Diagnostics) | 4 | `get_model_health`, `get_model_metadata`, `get_calibration_status`, `get_prediction_diagnostics` | MCP TypeScript SDK 1.32.2 | stdio | Model health, documented limitations, calibration and prediction behaviour. Calls only the model's `health` function | `mcp/ml-diagnostics-server.ts` → `mcp/servers/ml-diagnostics.ts` |
| `nursecare-analytics` (Operational Analytics) | 4 | `get_workload_summary`, `get_strain_trends`, `get_intervention_history`, `get_notification_statistics` | MCP TypeScript SDK 1.32.2 | stdio | Workload, strain trends, interventions and notification statistics (demo data, or one hospital under RLS with your own login) | `mcp/analytics-server.ts` → `mcp/servers/analytics.ts` |
| `nursecare-system` (System Diagnostics) | 4 | `get_service_health`, `get_scheduler_status`, `get_database_health`, `get_system_capabilities` | MCP TypeScript SDK 1.32.2 | stdio | Service, scheduler and database health, tenant-isolation probes, live catalogue of all servers and tools | `mcp/system-server.ts` → `mcp/servers/system.ts` |
| **Total** | **20** | | | | | Shared code: `mcp/lib/`; tests: `src/test/mcp/`; config: `.mcp.json`, `mcp/inspector.config.json` |

## 0.1 Live verification compared with isolated testing

| | Live verification | Isolated testing |
| - | ----------------- | ---------------- |
| What runs | Each server as its own process over stdio, driven by a real MCP client (`npm run mcp:test`) | Real MCP client over the SDK in-memory transport (`npm run test:mcp`, 37 tests), plus each entry file launched over stdio (5 tests) |
| Data | The **real** public demo database and the **real** public model Space | Embedded Postgres running the real migrations and RLS, with fictional fixtures; test doubles for the model's health reply and for Gemini embeddings |
| Last run | 2026-12-14 17:02 UTC: 5 of 5 servers discovered, 4 tools each; **17 of 20 tools succeeded** | **42 of 42 tests pass**: all 20 tools succeed, including hospital scope and isolation |
| Not covered | `search_handbook` and `get_retrieval_details` (no Gemini or service-role key here); `get_notification_statistics` (no hospital login). All three refused with documented error codes | Real Gemini vectors, the production database's hospital data, real-time model behaviour |

A result counts as **live** only if it came from the real services in the left column. Results from the isolated environment show the code and security policies behave correctly, not that production holds that data.

## 1. Architecture

```
 MCP client (Claude Code, MCP Inspector, SDK Client)
      │ stdio (JSON-RPC)
 ┌────┴──────────── mcp/<name>-server.ts → lib/run.ts → servers/<name>.ts (createXServer(config))
 │  lib/tool.ts      registerReadOnly(): read-only annotations, zod input + output schema,
 │                   structuredContent + text, ToolError → isError with redacted message
 │  lib/rest.ts      GET/HEAD-only PostgREST reads; public key or the user's own token
 │  lib/config.ts    env + .env; secrets held in memory, only yes/no flags ever reported
 │  lib/demo-data.ts public demo-band tables (columns granted to anon)
 │  lib/model-facts.ts documented model facts with repository sources
 └── reused production code (src/):
      nurse-tools.ts (Ask NurseCare tools) · capacity.ts · knowledge.ts · rag.server.ts
      simulation.functions.ts (callGradio, parseHealthReply)
      ├─ Supabase (Postgres + RLS): demo_band_state/_history, knowledge_chunks (pgvector),
      │  hospital_memberships, manual_actions, nurse_notifications
      ├─ Hugging Face Space aahsann/JUSTNOva_Deepfake_Detector: health ONLY
      └─ Gemini embeddings (query only; knowledge server, when configured)
```

**Reuse, not duplication.** I made small refactors to production code so the MCP servers call the
same functions the website calls:

- `src/lib/rag.server.ts`: now exports `matchHandbook`, `readIndexedVersions`,
  `keywordMatchIds`, `embed` and the retrieval constants. `searchHandbook` (Ask NurseCare) now
  calls `matchHandbook`, and its behaviour is unchanged.
- `src/lib/simulation.functions.ts`: `parseHealthReply` was extracted from `checkModelHealth`,
  which now uses it. One hardening change: the health `detail` text now passes through
  `safeDiagnosticText`.
- `src/lib/nurse-tools.ts`: now exports `currentTeam`, `bandRows`, `STATUS` and `STRAIN`.
  There are no logic changes.

**Transport.** All servers use stdio, launched as `node --import tsx mcp/<name>-server.ts`. Logs
go to stderr, and stdout carries only the protocol.

**Every tool** has:

- a title and a description
- a zod input schema with bounds
- a zod output schema
- `structuredContent` plus a JSON text rendering
- annotations `readOnlyHint: true, destructiveHint: false, idempotentHint: true`, and an
  `openWorldHint` that is true when the tool reaches the network

Expected failures come back as `isError` results with a stable code, such as
`retrieval_not_configured:`, `auth_required:`, `not_a_member:`, `unknown_ward:` or
`unknown_nurse:`. Unexpected failures come back as `internal_error` with a redacted message.

## 2. Safety properties and how they are enforced

| Property | Enforcement | Test evidence |
| -------- | ----------- | ------------- |
| Read-only | `lib/rest.ts` sends only GET/HEAD. The one POST is `rpc/match_knowledge`, a `STABLE` SQL function. In tests, every database request runs in `BEGIN READ ONLY`, so any write fails | "never writes or re-indexes the knowledge table"; emulator throws on any other method |
| Knowledge index never rebuilt | MCP calls `matchHandbook` / `readIndexedVersions` only; `ensureIndexed` (upsert) is not reachable from MCP | same test |
| Model untouched | Only `callGradio("health")`. No `predict`, no `reset_subject`, no retraining | "never calls predict or reset_subject on the model" (test double returns 418 for any other function, and the log is asserted to be `health` only) |
| Hospital isolation | Hospital scope reads as the user's own session token (`NURSECARE_ACCESS_TOKEN`), so RLS decides. A membership pre-check turns "zero rows" into `not_a_member` | Hospital B admin and an outsider are refused for hospital A; B's critical notification is invisible to A's admin; a nurse sees only her own notifications |
| No privilege widening | Hospital scope without a token → `auth_required`. The service role is used only by the knowledge server, and only for the non-tenant `knowledge_chunks` index | "hospital scope without a session token is refused, never widened" |
| Consent | Tools never read `sensor_readings` or `predictions`. Analytics returns aggregates without notes, message text or nurse identities | "...without notes", "never message text" |
| No secrets or infrastructure leakage | Config reports booleans only. Errors pass through `redact()` (tokens, keys, URLs, connection strings) | "no response anywhere contains a key, token, endpoint or connection string"; live outputs grep-checked: no keys, JWTs or Supabase host |
| Truthful ML reporting | Model facts are cited to `FRESH-SUBJECT-VALIDATION.md`. Stored AUROC 0.4982 is labelled chance level, and "not clinically validated" appears in every model answer | "get_model_metadata: documented limitations, truthfully" |
| Fictional data | Demo: fictional nurses and simulated bands. Tests: synthetic fixtures in an embedded database | — |

## 3. Servers and tools

### 3.1 NurseCare Monitoring (`nursecare`, preserved)

These are the original four tools, with the same names, inputs and plain-language answers
(shared with the Ask NurseCare chatbot through `src/lib/nurse-tools.ts`). They now also return
`structuredContent`, and `get_ward_status` and `list_nurses` add per-ward and per-nurse arrays.

| Tool | Data source |
| ---- | ----------- |
| `get_ward_status` | Fictional demo shift with live band stress applied (`demo_band_state`), `wardStrain` |
| `list_nurses {ward?}` | Same as `get_ward_status`, plus `computeCapacity` |
| `recommend_nurse {ward, need, urgent}` | `recommendForRequest` (fair ranking, escalation). Sends nothing |
| `get_band_history {nurse, minutes}` | `demo_band_history` (model states, probability, heart rate sent) |

### 3.2 Knowledge & RAG (`nursecare-knowledge`)

| Tool | Data source |
| ---- | ----------- |
| `search_handbook {query, limit}` | Production pipeline: Gemini `gemini-embedding-001` query embedding (768 dims) → `match_knowledge` (pgvector cosine top 20 + full-text top 20, Reciprocal Rank Fusion with k = 60). Returns cited passages plus an index-freshness check |
| `retrieve_document_section {document_id, section?}` | `HANDBOOK` + `chunkHandbook()`: the exact indexed text. Works offline |
| `list_knowledge_sources` | Corpus (6 documents, 30 chunks, version 2026-12-11.2), pipeline settings, and stored index version compared with the current handbook |
| `get_retrieval_details {query, limit}` | `matchHandbook` + `keywordMatchIds` (the same `websearch` full-text query): fused rank, cosine similarity and its rank, keyword match, retriever attribution |

`search_handbook` and `get_retrieval_details` need `GEMINI_API_KEY` and
`SUPABASE_SERVICE_ROLE_KEY`, because the index is service-role only by design (migration 0005).
Without them, both tools return `retrieval_not_configured`. They never fall back to an invented
search.

### 3.3 ML Diagnostics (`nursecare-ml-diagnostics`, read-only)

| Tool | Data source |
| ---- | ----------- |
| `get_model_health` | Space `health` through `callGradio` + `parseHealthReply`: loaded, status, sample rate, window, calibration length, latency |
| `get_model_metadata {include_live_config}` | `lib/model-facts.ts`, each fact cited to the repository (thresholds 0.13/0.05, stored AUROC 0.4982, MCC 0.1466, isolated validation outcome, ACC 64.5 and temperature 32.2 °C training references), plus live health config |
| `get_calibration_status {nurse?}` | `demo_band_state` (phase, model calibration status and state, freshness), plus the model-reported calibration minutes |
| `get_prediction_diagnostics {minutes, nurse?}` | `demo_band_history`: per-band result counts, state distribution, probability spread, share above the enter threshold, cadence and gaps, and inputs sent compared with training feature means (standardized) |

### 3.4 Operational Analytics (`nursecare-analytics`)

| Tool | Demo scope (default) | Hospital scope (`hospital_id` + own token, RLS) |
| ---- | -------------------- | ----------------------------------------------- |
| `get_workload_summary {ward?}` | Demo shift: patients, high acuity, weighted load per nurse against the safe load of 8, pending tasks, missed breaks, overtime, heavy tasks, resting nurses, capacity colours | — |
| `get_strain_trends {minutes, bucket_minutes, ward?}` | `demo_band_history` bucketed per ward: share classed high, mean probability, trend, today's minutes per level | — |
| `get_intervention_history {hospital_id?, days}` | Latest rest and raised-stress period per band (`demo_band_state`) | `manual_actions` aggregated by type and day, linked predictions and notifications, distinct nurses. No notes |
| `get_notification_statistics {hospital_id, days}` | — (no public data) | `nurse_notifications`: by category and priority, read and acknowledgement rates, responses, median minutes to read and to respond, unanswered over 15 min. Subject and message columns are never selected |

### 3.5 System Diagnostics (`nursecare-system`)

| Tool | Data source |
| ---- | ----------- |
| `get_service_health` | Database API probe (latency), Space health, configuration flags for retrieval and push |
| `get_scheduler_status {minutes}` | `demo_band_state.updated_at` and history cadence: running, delayed or stopped, per-band freshness and results in the window |
| `get_database_health` | Row counts for public tables; a public-key probe of 12 tenant and server-only tables (must be `denied` or `no_rows_visible`, otherwise `ROWS_EXPOSED`); repository migrations |
| `get_system_capabilities` | Discovers all 5 servers' tools live over MCP (in-memory transport), plus configured flags, scopes and safety guarantees |

## 4. Proposed tools: data-source audit (no fabrication)

None of the 16 proposed tools had to be dropped. Seven were re-specified to the data that really
exists:

| Tool | Finding | Resolution |
| ---- | ------- | ---------- |
| `get_model_metadata` | The Space exposes no metadata endpoint, only `health`, `predict` and `reset_subject` | Repository-documented facts with sources, plus live `health` config. Nothing is presented as live that is not |
| `get_calibration_status` | Reading a subject's calibration from the Space would need `predict` (sending data) | Read from the scheduler's stored rows (`demo_band_state`) and the model-reported calibration length |
| `get_prediction_diagnostics` | The per-request `PredictionDiagnostic` is logged or returned only to the caller. OOD flags are not stored | Computed from stored `demo_band_history`. The OOD rate is not claimed; the mismatch is explained from documented training references |
| `get_intervention_history` (demo) | The demo keeps only the latest rest and raised-stress period per band | Labelled as "latest only". Full history comes from hospital scope (`manual_actions`) |
| `get_notification_statistics` | Notifications exist only for real tenants (RLS) | Hospital scope only. Without a token: `auth_required`, never sample numbers |
| `get_scheduler_status` | `cron.job_run_details` cannot be read with the public key | Inferred from the rows the scheduler writes, stated in `notes` |
| `get_database_health` | Applied-migration state cannot be read with the public key | The repository's migration list, stated as such |

## 5. Configuration

**Claude Code.** `.mcp.json` at the repository root registers all five servers
(`node --import tsx mcp/<name>-server.ts`). `claude mcp list` detects all five. It shows them as
"Pending approval", because approving project servers is the user's decision. Manual form:

```powershell
claude mcp add nursecare-system -- node --import tsx mcp/system-server.ts
```

**MCP Inspector.** Config file: `mcp/inspector.config.json`.

```powershell
npx @modelcontextprotocol/inspector --config mcp/inspector.config.json --server nursecare-ml-diagnostics
```

**Environment.** Public demo values are read from `.env`. Optional values:

- `NURSECARE_ACCESS_TOKEN` (analytics hospital scope)
- `GEMINI_API_KEY` and `SUPABASE_SERVICE_ROLE_KEY` (knowledge retrieval)
- `GRADIO_SPACE_URL` and `HF_API_TOKEN` (same meaning as on the website)

**Other scripts.**

- `npm run test:mcp`: isolated tests
- `npm run mcp:test`: live smoke test of all servers
- `npm run mcp:typecheck`: typecheck for `mcp/`

## 6. Actual tool execution: live run through a real MCP client

`npm run mcp:test` (`mcp/test-client.ts`) uses the SDK `Client` with `StdioClientTransport`. It
spawns each server as its own process, as Claude Code does, and calls every tool against the
**public demo database and the public model Space**.

Run at 2026-12-14T16:57:27Z. A final re-run at 17:02:52Z gave the same outcome: 17 succeeded and the same 3 refused.

| Server | Tool | Result | ms | First line of the answer |
| ------ | ---- | ------ | -: | ------------------------ |
| nursecare | get_ward_status | ok | 549 | On shift: 14 · Available 5 · Limited 4 · At capacity 5 · Resting 1 |
| nursecare | list_nurses {ICU} | ok | 104 | 4 nurses on ICU |
| nursecare | recommend_nurse {ICU, admission, urgent} | ok | 95 | Urgent New admission on ICU: 1. Shirin: Available… |
| nursecare | get_band_history {Ayesha, 60} | ok | 177 | Ayesha (ICU), last 60 min: 44 AI results |
| knowledge | list_knowledge_sources | ok | 5 | 6 documents, 30 chunks, handbook 2026-12-11.2; index not checked |
| knowledge | retrieve_document_section {privacy} | ok | 1 | Privacy and who sees what: 1 section(s) |
| knowledge | search_handbook | **refused (expected)** | 1 | `retrieval_not_configured`: no Gemini or service-role key on this machine |
| knowledge | get_retrieval_details | **refused (expected)** | 1 | `retrieval_not_configured` |
| ml | get_model_health | ok | 3146 | Model loaded (status ready): 4 Hz, 60 s window, calibration 1 min |
| ml | get_model_metadata | ok | 1741 | stored AUROC 0.4982 (chance level); not clinically validated |
| ml | get_calibration_status | ok | 957 | 5 producing results, 0 calibrating, 0 in error |
| ml | get_prediction_diagnostics {60} | ok | 188 | 236 model results in the last 60 minutes across 5 bands |
| analytics | get_workload_summary | ok | 138 | Heaviest load: General at 11.33 weighted patients per nurse (safe 8) |
| analytics | get_strain_trends {120, 30} | ok | 203 | ICU: falling; Emergency: steady; Pediatrics: steady; Surgery: falling; General: steady |
| analytics | get_intervention_history {7} | ok | 72 | Demo: 4 bands with a rest period, 4 with a raised-stress period |
| analytics | get_notification_statistics | **refused (expected)** | 1 | `auth_required`: needs your own session token |
| system | get_service_health | ok | 2781 | Overall ok: database ok (121 ms), model loaded (2758 ms) |
| system | get_scheduler_status {30} | ok | 122 | Scheduler running; last tick 26 s ago |
| system | get_database_health | ok | 356 | Database reachable; isolation OK across 12 protected tables |
| system | get_system_capabilities | ok | 100 | 5 servers, 20 tools, all read-only |

### Live findings worth reporting

These are real data, reported truthfully.

**Model behaviour** (`get_prediction_diagnostics`, last 60 min):

- 236 results: ALERT 156, NORMAL 80.
- Probability range 0.496 to 0.644 (mean 0.565).
- **100% of probabilities are above the stored 0.13 enter threshold.** ALERT therefore dominates
  whatever the simulated scenario, which is consistent with the stored AUROC of 0.4982.

**Inputs compared with training references** (same tool):

- Temperature sent averages 36.45 °C, which is +1.86 training scales above the 32.2 °C training
  wrist mean.
- Acceleration is about 1 g against a training feature mean of 64.5 (−14.5 scales). This
  explains the out-of-distribution flags.

**Scheduler cadence:**

- The median gap is 60.6 s per band.
- There were 3 gaps over 150 s, and the longest was 244 s, so the minute scheduler is not
  perfectly regular.
- Band N-001 produced 22 results in the last 30 min. The other bands produced 25 to 27.

**Isolation from the public key** (`get_database_health`): all 12 tenant and server-only tables
returned HTTP 401 (denied). These were hospitals, hospital_memberships, nurses, sensor_readings,
predictions, manual_actions, nurse_notifications, push_devices, consent_records, audit_logs,
simulated_band_links and knowledge_chunks.

## 7. Test evidence

### Isolated environment (`src/test/mcp/harness.ts`)

These tests use no network and no real service:

- **Database.** Embedded PostgreSQL 17 (PGlite) with pgvector (`@electric-sql/pglite-pgvector`,
  new devDependency). It runs the repository's real migrations 0000 to 0009, the RLS policies,
  the existing synthetic tenant fixtures and MCP-specific fictional rows.
- **API layer.** A minimal PostgREST emulator maps the bearer token to `anon`, `authenticated`
  (with `request.jwt.claim.sub`) or `service_role`. Every request runs as `BEGIN READ ONLY` and
  is rolled back.
- **Test doubles.** The Space `health` function and the Gemini embeddings use test doubles. The
  embedding double is deterministic, so the real `match_knowledge` SQL (pgvector, full-text
  search and RRF) runs end to end.

### Results

`npm run test:mcp` passes 42 of 42:

- `mcp-servers.test.ts` (37 tests), using a real MCP `Client` over the SDK's `InMemoryTransport`:
  - **Discovery, 6 tests.** Each server lists exactly its 4 tools, with a description over 60
    characters, a title, input and output schemas and read-only annotations. Server name and
    instructions are checked, and tool names are unique across servers.
  - **Execution, 20 of 20 tools succeed**, with assertions on real values, for example:
    - 4 × 58 prediction results
    - 30 ALERT
    - median gap of about 60 s
    - General ward with 30 patients
    - hospital A admin seeing 4 notifications and 2 support actions
  - **Error paths.** Unknown document, ward and nurse; retrieval not configured; Space down
    (`reachable: false`, overall `degraded`).
  - **Isolation.** Hospital B admin (U7) and outsider (U16) get `not_a_member` for hospital A. A
    nurse (U4) sees 2 notifications. B's admin sees B's 1 notification only. A request without a
    token gets `auth_required`.
  - **Safety.** The model is called only through `health`. Knowledge reads are GET or
    `rpc/match_knowledge`. No output contains a key, token, test host or Space host.
- `mcp-stdio.test.ts` (5 tests) launches each entry file as a separate process
  (`node --import tsx`), lists 4 tools and calls one offline-capable tool, with network
  endpoints pointed at a closed port.

### Regression, type checks and build

| Check | Before (HEAD fd769eb) | After |
| ----- | --------------------- | ----- |
| `npx vitest run` | 26 files, 201 tests pass | **28 files, 243 tests pass** |
| `npx tsc --noEmit` (root) | 0 errors | **0 errors** |
| `npm run mcp:typecheck` (mcp/ + src) | n/a | **0 errors** |
| `npm run build` (production) | — | **succeeds** |
| ESLint on new files (`mcp/`, `src/test/mcp/`) | n/a | **0 problems** |
| ESLint on the 3 edited `src/lib` files | 135 Prettier-only findings (existing debt) | 130 Prettier-only, all on lines that predate this branch; no rule errors |

The task brief expected about 14 pre-existing type errors. HEAD already had 0, so there was
nothing to compare against.

## 8. Blockers and unverified functionality

1. **Live hybrid search was not run.** This machine has no `GEMINI_API_KEY` or
   `SUPABASE_SERVICE_ROLE_KEY`, so live `search_handbook` and `get_retrieval_details` returned
   the documented refusal. Their SQL path is verified in the isolated database with an embedding
   test double, not with real Gemini vectors. To verify live, set both variables in the MCP
   server's environment, not in the repository, and run `npm run mcp:test -- knowledge`.
2. **Live hospital scope was not run.** No session token was used. Hospital isolation is verified
   against the real migrations and RLS in the embedded database, not against production.
   Hospital IDs in tests are synthetic fixtures.
3. **MCP Inspector was not run.** Downloading `@modelcontextprotocol/inspector` through `npx` was
   blocked by this session's permission policy. The config and commands are provided. The
   Inspector uses the same SDK client protocol that the stdio tests and the live smoke test
   exercised.
4. **Claude Code connection is pending approval.** `claude mcp list` detects all five servers
   from `.mcp.json` as "Pending approval". Approving project MCP servers is the user's decision,
   so I did not approve them.
5. **Dependency lockfiles.** `package-lock.json` is updated. `bun.lock` is not, because bun is
   not installed here. It already lacked `@electric-sql/pglite` before this change. If Lovable
   installs with bun, check that it resolves the two devDependencies.

Nothing was deployed or pushed, no production data was modified, RLS was not changed, and the
model was not called except through `health`.

## 9. Hackathon submission recommendations (MCP server development criterion)

1. **Lead with the ecosystem, not the count.** Use this sentence: "Five independently launchable,
   read-only MCP servers (official TypeScript SDK) that expose NurseCare's real operations, RAG
   pipeline, ML model diagnostics and platform health. Every tool has input and output schemas,
   structured results and read-only annotations."
2. **Demo in Claude Code, about 90 seconds.** Approve the five servers, then ask, in order:
   - "Is NurseCare healthy right now?" (`get_service_health`, `get_scheduler_status`)
   - "Which ward needs help and who should take an urgent ICU admission?" (`get_ward_status`,
     `recommend_nurse`)
   - "How trustworthy is the stress model?" (`get_model_metadata`, `get_prediction_diagnostics`).
     The honest answer is a strength: chance-level AUROC, 100% of probabilities above threshold,
     and an input-unit mismatch.
   - "Prove tenant isolation." (`get_database_health`: 12 tables denied to the public key)
3. **Show the engineering evidence.**
   - `npm run test:mcp` (42 tests, real migrations and RLS in embedded Postgres, a read-only
     transaction for every query)
   - `npm run mcp:test` (live stdio run of every tool)
   - this document's audit table (section 4)
4. **State the safety design explicitly.** Read-only by construction (GET/HEAD and a `STABLE`
   RPC). Hospital data only through the user's own session under RLS. The model is called only
   through `health`. Secrets are never returned.
5. **Before submitting,** set the two knowledge secrets in your local environment and re-run
   `npm run mcp:test -- knowledge`, so the RAG server is shown live too (blocker 1). Optionally,
   open MCP Inspector with `mcp/inspector.config.json` for a screenshot.
6. **Avoid these claims:** clinical accuracy, "detects stress", or "real nurses". Say instead:
   experimental model on simulated readings, diagnostics included.

## 10. Website MCP Playground (`/mcp`) and Streamable HTTP gateway

Judges can discover and run all five servers and twenty tools from the website, with no Claude Code, Inspector, terminal or AI subscription.

### Architecture

```
Browser /mcp page ── official SDK Client + StreamableHTTPClientTransport
        │  POST /api/mcp/<server-id>   (JSON-RPC: initialize, tools/list, tools/call)
        ▼
src/routes/api/mcp.$server.ts ─► mcp/lib/http-gateway.ts  (policy, limits, timeout)
        │  fresh McpServer from mcp/catalog.ts per request (same factories as stdio)
        ▼
WebStandardStreamableHTTPServerTransport (stateless, JSON responses) ─► the existing tool handlers
```

- **Why HTTP:** the site builds with nitro for serverless hosting (Vercel). Serverless functions cannot keep stdio subprocesses, so the gateway serves the same servers over MCP Streamable HTTP. The stdio entry points, `.mcp.json` and Inspector configs are unchanged.
- **Genuine calls:** every server card, tool list and run on the page is a real MCP JSON-RPC exchange. Nothing is mocked or cached (`Cache-Control: no-store`).
- **No duplicated logic:** the gateway only wraps `SERVERS[i].create(cfg)`.

### Public-gateway policy (enforced before a server sees the request)

| Control | Behaviour |
|---|---|
| Methods | Only `initialize`, `notifications/initialized`, `ping`, `tools/list` and `tools/call`. Anything else returns 400 (-32601). Batches return 400. GET and DELETE return 405. |
| Credentials | Any `Authorization` header returns 401. The server's `NURSECARE_ACCESS_TOKEN` is always dropped, so hospital-scoped tools return `auth_required` and only fictional demo data and the handbook are readable. |
| Input | Content-Type must be JSON (415). Body at most 32 KB (413). The tool name must match `^[a-z_]{1,64}$` and `arguments` must be an object (400). Each tool's own zod schema then validates the values. |
| Rate limit | 20 tool calls and 120 requests per minute per client IP; beyond that, 429 with `Retry-After`. Best effort: counted per function instance. |
| Timeout | 25 s per request, then 504. Every tool is read-only, so an abandoned call changes nothing. |
| Secrets | `GEMINI_API_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are read only on the server. Tool output passes through `redact()`. A test asserts that no key, token or host appears in responses. |

### Tools that need credentials

| Tool | Requirement | Through the public gateway |
|---|---|---|
| `search_handbook`, `get_retrieval_details` | `GEMINI_API_KEY` and `SUPABASE_SERVICE_ROLE_KEY` set as server environment variables | Works where the deployment has them. Otherwise it returns the genuine `retrieval_not_configured` error (as on the local dev server). |
| `get_notification_statistics` | A signed-in hospital member (row-level security) | Always returns `auth_required` by design. Use the stdio server with `NURSECARE_ACCESS_TOKEN` for an authorised run. |

All other 17 tools need no credentials.

### Verification

- **Gateway tests** (`src/test/mcp/mcp-gateway.test.ts`, 17 tests): the SDK `StreamableHTTPClientTransport` is routed into the real handler against the isolated PGlite database.
  - All 5 servers initialize and list 4 tools each.
  - All 20 tools execute: 19 succeed, and `get_notification_statistics` is refused with `auth_required`, with no authenticated database request made.
  - The model is called only via `health`.
  - Rejections are covered: unknown server, GET/DELETE, credentials, bad Content-Type/JSON, batches, oversized bodies, disallowed methods, malformed params, unknown tool, schema-invalid arguments, and the rate limit (a second client stays unaffected). Responses contain no secrets.
- **Browser test** (local dev server, live Supabase demo data and the live model Space):
  - `/mcp` showed 5 of 5 servers connected and 20 tools discovered.
  - `get_prediction_diagnostics` ran successfully (about 417 ms).
  - `search_handbook` showed the genuine `retrieval_not_configured` error, because the local dev server has no Gemini or service-role key.
  - At a 375 px mobile viewport the page has no horizontal overflow.
  - The nav link appears under MAIN.
  - The browser console shows 405s from the SDK's optional GET (SSE) probe; these are expected for the stateless gateway.
- **Deployed-runtime compatibility:** `npm run build` (nitro) bundles the route, and the dynamic import of the gateway compiles. The deployed Vercel function itself has **not** been exercised, because nothing was deployed. `get_database_health` now reports `repository_migrations: null` where the source tree is not shipped.
- Full suite: 29 files and 260 tests pass. `tsc` (app and `mcp/`) reports 0 errors. ESLint is clean on all new files.

### Limitations

- The rate limiter is in memory, per function instance. Use Vercel Firewall rules for a hard global limit.
- RAG tools on the live site depend on the deployment's `GEMINI_API_KEY` and `SUPABASE_SERVICE_ROLE_KEY` environment variables. Each search spends Gemini embedding quota (rate-limited as above).
- `@modelcontextprotocol/sdk` moved from devDependencies to dependencies, because the website now imports it at runtime.

### Deploying (only with the owner's approval)

1. Merge `feature/mcp-ecosystem` into the deployed branch.
2. Confirm that Vercel has `GEMINI_API_KEY` and `SUPABASE_SERVICE_ROLE_KEY` set (server-only, never `VITE_`-prefixed).
3. After the deploy, open `/mcp` and check that it shows 5/5 connected, then run one tool per server.
