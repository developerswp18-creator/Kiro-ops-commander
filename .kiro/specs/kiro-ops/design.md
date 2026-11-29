# Design: Kiro-Ops

See the root README.md for the architecture diagram.

- `server/src/core/*`: dependency-free guardrails, scenarios and Gemini client (shared).
- `mcp-server/src/tools.js`: transport-agnostic tool definitions with zod schemas.
- `mcp-server/src/index.js`: stdio MCP server built on `@modelcontextprotocol/sdk`.
- `server/src/mcpBridge.js`: runs the same tool handlers in-process and records JSON-RPC envelopes for the inspector.
- `server/src/agent.js`: 4-step pipeline state machine.
- `server/src/cluster.js`: simulated cluster blended with real `os` telemetry.
- `client/`: React + Vite + Tailwind + Framer Motion. Scrollytelling hero uses `useScroll` + `useTransform` on a 300vh sticky container.
