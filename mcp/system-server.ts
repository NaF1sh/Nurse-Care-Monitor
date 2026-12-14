// System Diagnostics MCP (service, scheduler, database health, capabilities). Read-only; see MCP-VERIFICATION.md.
// Run:  npm run mcp:system   (stdio transport)
import { runStdio } from "./lib/run";
import { createSystemServer } from "./servers/system";

await runStdio(createSystemServer);
