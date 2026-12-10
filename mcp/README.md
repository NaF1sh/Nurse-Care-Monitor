# NurseCare MCP server

Lets an AI assistant answer questions like *"Which ward is under the most strain?"*,
*"Who in ICU can take an urgent admission?"* or *"How has Ayesha's stress changed in the
last hour?"* by calling NurseCare directly.

- **Read-only.** No tool sends, changes or deletes anything.
- **Demo data only.** The fictional demo shift, plus the five band nurses from the always-on
  demo simulation (Supabase `demo_band_state` / `demo_band_history`). Never real hospital data.
- **Public key only.** Uses the same publishable Supabase key the website uses.
- **Transport:** stdio (the assistant starts it as a local process).

## Tools

| Tool | What it answers |
| --- | --- |
| `get_ward_status` | Hospital summary and each ward's strain (Stable, Elevated, High, Critical) |
| `list_nurses` | Nurses on shift (optionally one ward) with status and reasons |
| `recommend_nurse` | Who should take an admission, help, task or break cover on a ward, and who is skipped |
| `get_band_history` | A band nurse's AI results over recent minutes: model states, probability, heart rate sent |

## Try it

```powershell
npx tsx mcp/test-client.ts
```

Starts the server, lists the tools and calls each one with real demo data.

## Add to Claude Desktop

Settings, Developer, Edit config, then add (use your own path to the project):

```json
{
  "mcpServers": {
    "nursecare": {
      "command": "npx",
      "args": ["tsx", "C:/path/to/Nurse-Care-Monitor/mcp/nursecare-server.ts"]
    }
  }
}
```

Restart Claude Desktop and ask: *"Using NurseCare, which ward needs help right now?"*

## Add to Claude Code

```powershell
claude mcp add nursecare -- npx tsx mcp/nursecare-server.ts
```

The server reads `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` from the project's
`.env`, or `NURSECARE_SUPABASE_URL` / `NURSECARE_SUPABASE_KEY` from the environment.
