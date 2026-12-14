// NurseCare Monitoring MCP (ward capacity, nurses, recommendations, band history). Read-only; see MCP-VERIFICATION.md.
// Run:  npm run mcp:monitoring   (stdio transport)
import { runStdio } from "./lib/run";
import { createMonitoringServer } from "./servers/monitoring";

await runStdio(createMonitoringServer);
