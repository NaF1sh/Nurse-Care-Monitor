// Knowledge & RAG MCP (handbook hybrid search). Read-only; see MCP-VERIFICATION.md.
// Run:  npm run mcp:knowledge   (stdio transport)
import { runStdio } from "./lib/run";
import { createKnowledgeServer } from "./servers/knowledge";

await runStdio(createKnowledgeServer);
