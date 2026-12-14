# NurseCare MCP servers

Five independent, read-only MCP servers (official TypeScript SDK, stdio transport). Each one is
useful on its own; together they cover operations, knowledge, the AI model and the platform.
Full documentation and evidence: [MCP-VERIFICATION.md](../MCP-VERIFICATION.md).

| Server (id)                             | npm script                                    | Tools                                                                                                  |
| --------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `nursecare` (Monitoring)                | `npm run mcp:monitoring` (also `npm run mcp`) | `get_ward_status`, `list_nurses`, `recommend_nurse`, `get_band_history`                                |
| `nursecare-knowledge` (Knowledge & RAG) | `npm run mcp:knowledge`                       | `search_handbook`, `retrieve_document_section`, `list_knowledge_sources`, `get_retrieval_details`      |
| `nursecare-ml-diagnostics`              | `npm run mcp:ml`                              | `get_model_health`, `get_model_metadata`, `get_calibration_status`, `get_prediction_diagnostics`       |
| `nursecare-analytics`                   | `npm run mcp:analytics`                       | `get_workload_summary`, `get_strain_trends`, `get_intervention_history`, `get_notification_statistics` |
| `nursecare-system`                      | `npm run mcp:system`                          | `get_service_health`, `get_scheduler_status`, `get_database_health`, `get_system_capabilities`         |

- **Read-only.** Database reads are GET/HEAD only; the model is called only through its `health`
  function (never `predict` or `reset_subject`); nothing sends notifications.
- **Demo data by default.** Fictional nurses and simulated bands, readable with the public key.
- **Hospital scope only as yourself.** Set `NURSECARE_ACCESS_TOKEN` to your own signed-in session
  token and pass `hospital_id`; the database's row-level security decides what you see.
- **No secrets in answers.** Tools report whether something is configured, never its value.

## Layout

```
mcp/
  nursecare-server.ts, knowledge-server.ts, ml-diagnostics-server.ts,
  analytics-server.ts, system-server.ts     entry points (stdio)
  servers/*.ts                              one factory per server (createXServer(config))
  lib/config.ts  rest.ts  tool.ts  demo-data.ts  model-facts.ts  run.ts
  catalog.ts                                server list (used by get_system_capabilities)
  test-client.ts                            live smoke test with a real MCP client
  inspector.config.json                     MCP Inspector config
  tsconfig.json                             typecheck for mcp/ (npm run mcp:typecheck)
```

## Configuration

| Variable                                                                                                      | Used by    | Purpose                                                                  |
| ------------------------------------------------------------------------------------------------------------- | ---------- | ------------------------------------------------------------------------ |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` (or `NURSECARE_SUPABASE_URL` / `NURSECARE_SUPABASE_KEY`) | all        | Public demo data (read from `.env` if not set)                           |
| `NURSECARE_ACCESS_TOKEN`                                                                                      | analytics  | Optional: your own session token for hospital-scoped, RLS-enforced reads |
| `GEMINI_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`                                                                 | knowledge  | Optional: hybrid search over the server-only vector index                |
| `GRADIO_SPACE_URL`, `HF_API_TOKEN`                                                                            | ml, system | Optional: same meaning as on the website                                 |

## Claude Code

The repository's `.mcp.json` registers all five servers. Open the project in Claude Code and
approve them when asked (or check with `claude mcp list`). To add one by hand:

```powershell
claude mcp add nursecare-system -- node --import tsx mcp/system-server.ts
```

## MCP Inspector

```powershell
npx @modelcontextprotocol/inspector --config mcp/inspector.config.json --server nursecare-system
```

CLI mode, for example:

```powershell
npx @modelcontextprotocol/inspector --cli --config mcp/inspector.config.json --server nursecare-ml-diagnostics --method tools/call --tool-name get_model_health
```

## Tests

```powershell
npm run test:mcp
```

```powershell
npm run mcp:test
```

`test:mcp` runs the isolated integration tests (embedded Postgres with the real migrations and RLS,
fictional fixtures; no network). `mcp:test` launches each server over stdio and calls every tool
against the public demo data and the public model Space.
