# Kiro-Ops: Autonomous Self-Healing SRE Agent with Custom MCP Server & AI Guardrails

Kiro-Ops detects an incident, ingests logs through a **custom MCP server**, asks **Gemini** for a root cause and a structured code patch, passes the patch through an **AI Guardrails engine**, and deploys it. The whole loop is visible in a live mission-control dashboard fronted by a scroll-driven architecture story.

Built with Kiro spec-driven development for MLH x AWS Hack Day Lahore. Specs live in [`.kiro/specs/kiro-ops`](.kiro/specs/kiro-ops).

## Quick start

```bash
npm install            # installs all workspaces (client, server, mcp-server)
cp .env.example .env   # optional: add GEMINI_API_KEY
npm run dev            # API on :3001 + UI on http://localhost:5173
```

Requires Node 20.12 or newer. Without `GEMINI_API_KEY` (or when the network is slow or down) the agent uses a built-in offline playbook, so the demo always completes. The UI labels which source produced each patch.

| Command | What it does |
|---|---|
| `npm run dev` | Backend (`node --watch`) and Vite frontend together via `concurrently` |
| `npm run build` | Production build of the frontend |
| `npm run mcp` | Run the standalone MCP server on stdio |
| `npm run test:mcp` | Spawn the MCP server with the SDK client and call all 3 tools |

## Demo script

1. Scroll through the 300vh hero (or click **Skip to Live Console**).
2. Click **1. Inject Memory Leak**. Health flips to a pulsing `CRITICAL OUTAGE`, the charts spike, and the 4-step pipeline runs. The MCP Inspector shows each `tools/call`, and the diff viewer shows buggy vs fixed code. Health returns to `OPERATIONAL` after the deploy.
3. Click **4. Test Guardrail**. A destructive patch (`rm -rf`, `DROP TABLE`, `eval`, `process.exit`) is blocked at step 3 and a `SECURITY BLOCKED` alert appears. Production stays healthy.
4. Click **Download Post-Mortem (.md)**.
5. Switch **Voice Alerts** to ON in the top bar and trigger an incident: the browser speaks the outage, healed and security-blocked announcements (Web Speech API; needs a browser with `speechSynthesis`, no backend involved).
6. Expand **Custom Stack Trace / Error Healer** in the simulator, paste any error log or code, and click **Analyze & Heal Custom Error**. The pipeline, MCP inspector and code diff show a live diagnosis. Without Gemini, a known failure class (OOM, deadlock, DDoS) uses its vetted playbook and anything else gets a generic timeout-and-retry guard.
7. Open **View Kiro Specs & MCP Docs**, then the **Hackathon Engineering Metrics** tab, to see credits, the live guardrail rule count and one-click tests for all 3 MCP tools.

## Architecture

```
 Browser (React, Vite, Tailwind, Framer Motion)
   │  1 s polling  GET /api/snapshot  (JWT)
   ▼
 Express API :3001 ── helmet · cors · rate-limit · zod-free validators · global error handler
   ├─ cluster.js    simulated microservice cluster + REAL os telemetry (CPU, memory, load)
   ├─ agent.js      pipeline: ingest → analyze → guardrail → deploy
   ├─ mcpBridge.js  runs MCP tool handlers in-process, records JSON-RPC envelopes
   └─ core/         guardrails.js · scenarios.js · gemini.js   (no dependencies)
                       ▲
 MCP Server (stdio) ───┘  mcp-server/src/tools.js is the single source of truth for the 3 tools
```

The backend and the standalone MCP server execute the **same** tool handlers (`mcp-server/src/tools.js`), so what the dashboard's MCP Inspector shows is exactly what an external MCP client (Kiro IDE, Claude Desktop) would get. See [`mcp-server/README.md`](mcp-server/README.md).

### Fail-safes

- Gemini: 9 s timeout, any HTTP/JSON/shape error leads to the offline playbook. The API key is only read server-side and sent in a header, never logged or returned.
- Guardrails run twice: in the pipeline (step 3) and inside `apply_hotfix_patch` itself. If Gemini returns an unsafe patch, the agent retries with the vetted playbook.
- Backend: `uncaughtException` and `unhandledRejection` are logged and ignored, every route is wrapped by the global error handler, the simulation tick and pipeline have their own try/catch.

### API

| Route | Auth | Purpose |
|---|---|---|
| `GET /api/health` | no | liveness, Gemini configured flag |
| `POST /api/auth/demo \| login \| signup` | no | issue JWT (demo auth: any well-formed credentials) |
| `GET /api/snapshot?logs=&mcp=` | JWT | metrics, history, agent state, new logs and MCP events |
| `POST /api/incidents {type}` | JWT | `memory_leak`, `sql_deadlock`, `ddos`, `malicious_patch` |
| `POST /api/incident {input}` | JWT | custom error log / stack trace / code (10 to 8000 chars) through the full pipeline |
| `POST /api/mcp/call {name, args}` | JWT | run one MCP tool live (used by the metrics tab) |
| `GET /api/hackathon` | JWT | credits, guardrail rule count, agent stats |
| `POST /api/region {region}` | JWT | `ap-south-1`, `us-east-1` |
| `POST /api/reset` | JWT | back to baseline |
| `GET /api/postmortem` | JWT | Markdown post-mortem of the last incident |
| `GET /api/mcp/tools` | JWT | tool metadata and guardrail rules |

### Notes on what is simulated

- CPU and memory blend the host's real `os` readings into the simulated cluster. Latency, error rate and incidents are simulated.
- Downtime cost saved is an estimate: per-incident cost per minute (simulated) times the gap between a 42 min manual MTTR baseline and the agent's MTTR.
- Auth is demo-grade by design (no user store) so live demos never get blocked. Set `JWT_SECRET` for anything beyond a demo.
