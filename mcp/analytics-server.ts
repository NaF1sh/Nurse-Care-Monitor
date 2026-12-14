// Operational Analytics MCP (workload, strain trends, interventions, notifications). Read-only; see MCP-VERIFICATION.md.
// Run:  npm run mcp:analytics   (stdio transport)
import { runStdio } from "./lib/run";
import { createAnalyticsServer } from "./servers/analytics";

await runStdio(createAnalyticsServer);
