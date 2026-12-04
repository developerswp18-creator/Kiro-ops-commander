# Kiro-Ops MCP Server

A [Model Context Protocol](https://modelcontextprotocol.io) server (stdio transport, `@modelcontextprotocol/sdk`) that gives any MCP client three SRE tools.

## Architecture

```
MCP client (Kiro IDE / Claude Desktop / smoke-test)
      │  JSON-RPC 2.0 over stdio
      ▼
src/index.js            McpServer + StdioServerTransport, registers tools
      │
../server/src/mcpTools.js   tool definitions: zod schema + handler(args, ctx)
      │                 runTool() validates args, never throws, returns {isError, data}
      ├── ctx.fetchLogs  → log source
      ├── ctx.analyze    → ../server/src/core/gemini.js   (Gemini 2.5 Flash, offline fallback)
      └── ctx.deploy     → deployer, only reached AFTER ../server/src/core/guardrails.js passes
```

`ctx` is the only thing that differs between environments:

| Environment | Context | Behavior |
|---|---|---|
| Standalone (`npm run mcp`) | `src/standaloneContext.js` | synthesizes logs from incident scenarios, records deployments in memory |
| Dashboard backend | `server/src/agent.js` | serves the live log ring buffer and heals the simulated cluster |

stdout is reserved for the protocol; all diagnostics go to stderr.

## Tools

### `get_live_cloudwatch_logs`
Fetch recent log events and captured stack traces.
`logGroup` (default `/aws/ecs/orders-service`), `region` (`ap-south-1` | `us-east-1`), `level` (`all|info|warn|error`), `filterPattern?`, `limit` (1-200, default 40).

### `analyze_stack_trace`
Root-cause analysis and a structured patch: `{source, rootCause, severity, confidence, filePath, buggyCode, fixedCode, explanation}`.
Input: `stackTrace` (10-20,000 chars), `service?`. Uses Gemini when `GEMINI_API_KEY` is set; on a missing key, timeout (9 s) or any error it returns the offline playbook with `source: "fallback-offline"`. The trace is treated as untrusted data in the prompt.

### `apply_hotfix_patch`
Deploy a patch. Input: `service`, `filePath`, `patch`, `dryRun?`.
The patch is scanned by the guardrails engine first. A match returns `isError: true` with `status: "SECURITY_BLOCKED"` and the findings; nothing is deployed.

## Guardrails at the MCP boundary

- `analyze_stack_trace` runs **Layer 1** first: prompt-injection input returns `isError` with `status: "INPUT_BLOCKED"` (the model is not called); secrets and PII are redacted before Gemini sees the trace.
- `apply_hotfix_patch` runs **Layer 2** (regex rules) and then **Layer 3** (LLM judge, blocks below 80/100). Both return `status: "SECURITY_BLOCKED"` with a `layer` field.
- `get_live_cloudwatch_logs` redacts secrets in returned events.

## Layer 2 rules (14)

`rm -rf`, recursive delete APIs, `DROP TABLE|DATABASE|SCHEMA`, `TRUNCATE`, unbounded `DELETE FROM`, `process.exit|abort|kill`, `eval(`, `new Function(`, `child_process`, `curl | sh`, credential file access, fork bombs, `chmod 777`, `mkfs`/`dd` disk wipes. Patches over 20,000 characters or empty patches are also rejected. Scanning is line-based regex: it is a fast first line of defense, not a sandbox.

## Use it from Kiro or another client

`mcp-config.json` (also copied to `.kiro/settings/mcp.json`):

```json
{
  "mcpServers": {
    "kiro-ops-sre": {
      "command": "node",
      "args": ["mcp-server/src/index.js"],
      "env": { "GEMINI_API_KEY": "${GEMINI_API_KEY}" },
      "disabled": false,
      "autoApprove": ["get_live_cloudwatch_logs", "analyze_stack_trace"]
    }
  }
}
```

`apply_hotfix_patch` is intentionally not auto-approved: a human confirms deployments from an IDE.

## Verify

```bash
npm install
npm run test:mcp
```

The smoke test lists the tools, ingests logs, analyzes the trace, deploys a safe patch, and confirms a malicious patch is rejected.

## Example exchange

```json
→ {"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"apply_hotfix_patch",
    "arguments":{"service":"orders-service","filePath":"x.js","patch":"db.query('DROP TABLE users')"}}}
← {"jsonrpc":"2.0","id":3,"result":{"isError":true,"content":[{"type":"text",
    "text":"{ \"deployed\": false, \"status\": \"SECURITY_BLOCKED\", ... }"}]}}
```
