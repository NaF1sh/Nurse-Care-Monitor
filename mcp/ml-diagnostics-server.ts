// ML Diagnostics MCP (read-only model health, metadata, calibration, prediction diagnostics). Read-only; see MCP-VERIFICATION.md.
// Run:  npm run mcp:ml   (stdio transport)
import { runStdio } from "./lib/run";
import { createMlDiagnosticsServer } from "./servers/ml-diagnostics";

await runStdio(createMlDiagnosticsServer);
