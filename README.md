# Kiro-Ops v2.0 (Enterprise SRE Edition): Autonomous Self-Healing SRE Agent with Custom MCP Server & AI Guardrails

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
7. Click **Test Input Injection** in the guardrail card: Layer 1 blocks the prompt injection, redacts the leaked credentials and Gemini is never called. Then open **Incident History** in the top bar to see MTTR analytics and the GitHub PR preview for healed incidents. Refresh the page: history persists.
8. Open **View Kiro Specs & MCP Docs**, then the **Hackathon Engineering Metrics** tab, to see credits, the live guardrail rule count and one-click tests for all 3 MCP tools.

## What's new in v2.0

- **3-layer AI guardrails**, each independently verifiable and shown live in the *3-Layer Guardrail Telemetry* card:
  1. **L1 Input guardrail**: detects prompt injection (11 patterns, Unicode-normalized) and redacts secrets/PII (keys, tokens, JWTs, passwords, emails, card numbers) *before* Gemini or any MCP tool sees the text. Redaction also applies to logs, MCP payloads, stored history and the post-mortem. **Test Input Injection** button demonstrates a block.
  2. **L2 Deterministic output guardrail**: 14 regex rules on generated patches (`rm -rf`, `DROP TABLE`, `process.exit`, `eval`, ...).
  3. **L3 LLM-as-a-judge critic**: scores every patch 0 to 100 with a five-way risk breakdown. Final score is `min(Gemini judge, deterministic critic)`, and deployment is blocked below 80 (`JUDGE_MIN_SCORE`). Offline, the deterministic critic decides alone and the UI says so.
- **4-stage pipeline visualizer** with measured execution time (ms) per stage: Telemetry & MCP Log Ingestion, Gemini Root-Cause Forensics, 3-Layer Guardrail Gate, Sandbox Verify & GitHub PR Dispatch.
- **Sandbox verify**: the patch is syntax-checked with `node --check` in a private temp dir (never executed) and re-scanned by L2. The canary health check is simulated and labelled as such.
- **GitHub PR payload generator**: branch name, git-compatible commit SHA, title, body, unified diff and the four REST requests (create ref, commit file, open PR, label). It is a **dry run**; nothing is pushed.
- **Persistent incident history**: every healed and blocked incident is stored in `server/data/incidents.json` (atomic writes, corrupt-file recovery, newest 100 kept). The **Incident History** drawer shows MTTR (mean, median, p95, best, worst, trend), guardrail block rate by layer, cost saved, and a PR preview for each healed incident. History also seeds the cost ticker, so totals survive restarts.

## 3D WebGL scrollytelling hero

The hero is a 300vh sticky `<Canvas>` (three.js, `@react-three/fiber`, `@react-three/drei`) driven by Framer Motion's `useScroll`:

- **Scene:** a multi-ring cloud core, 12 orbiting microservice nodes (one is the scroll-driven anomaly node), an MCP Protocol Bridge portal and a Gemini AI engine.
- **Custom GLSL** (`client/src/hero3d/shaders.js`): energy pulse waves, fresnel edge glow and a dynamic colour shift (emerald healthy, crimson anomaly, amber guardrail scan), plus GPU particle trails that follow cubic Bezier splines and speed up with scroll position and velocity.
- **Camera:** position, look-at and FOV interpolate across the four chapters (wide orbit, dive into the rings, anomaly + MCP close-up, pull-back reveal) with frame-rate independent damping.
- **Typography:** word and character reveals use Framer Motion spring physics (`KineticText.jsx`).
- **Fail-safes:** the 3D chunk is lazy-loaded. The lightweight SVG hero is used automatically when WebGL is missing, on low-power devices (2 cores or fewer, 2 GB RAM or less, Save-Data, reduced motion), after a lost context, a shader compile error, a render error, a failed chunk download, or sustained low FPS. Rendering pauses when the hero is off-screen, and geometries, materials and the renderer are disposed on unmount.
- **Overrides:** `?hero=3d` forces the 3D hero, `?hero=2d` forces the fallback. A runtime failure is remembered for the browser session.

## Deploying to Vercel (multi-service)

`vercel.json` defines two services in one project: `client` (Vite, served at `/`) and `server` (Express, served at `/api/*`). The API keeps its `/api` prefix, so no route or client URL changed. Local multi-service testing: `vercel dev`.

Set these in the Vercel project settings: `GEMINI_API_KEY` (optional), `JWT_SECRET`, and optionally `GITHUB_REPO`, `JUDGE_MIN_SCORE`, `KIRO_CREDITS_USED`. The `mcp-server` package is a local stdio tool and is not deployed.

### Stateless deterministic mode (default on Vercel)

Serverless instances share no memory and can start cold at any time, so on Vercel (or with `STATELESS=1`) the API runs without in-memory state:

- Starting an incident returns an **HMAC-signed run token** (id, type, start time, region, operator, and for custom errors only the Layer 1-redacted text). The browser stores it and sends it back on every request (`X-Kiro-Run`, plus `X-Kiro-Region` and an `X-Kiro-Ledger` of cumulative counters).
- Telemetry, the 60 s chart history, logs, MCP JSON-RPC traffic, the 4 pipeline stages, all three guardrail layers, sandbox checks and the PR preview are a **pure function of (token, time)**. Any instance, warm or cold, rebuilds the identical view. Tested: zero differences between two independent instances at the same timestamp. A forged or tampered token is rejected.
- No background work: nothing runs after a response is sent, there is no `setInterval`, and `server/src/vercel.js` exports the Express app without `listen`.
- History: finished runs are written to `/tmp/kiro-ops/incidents.json` as a per-instance cache. The browser also remembers the tokens of its last 12 finished runs, and any instance rebuilds those into the History drawer, MTTR analytics, PR previews and post-mortems. So history survives cold starts and instance hops for that browser without a database.
- Deliberate trade-offs: inside runs, the vetted playbook and the deterministic judge are used instead of Gemini, because Gemini's output is not reproducible across instances. The MCP tool tester still calls Gemini per request. Stage times are modelled from input size rather than measured, and the UI labels them that way. History is per browser, not shared between users.

Local `npm run dev` keeps the original stateful mode (live simulator, Gemini in the pipeline, measured timings). Set `STATELESS=1` to try the serverless behaviour locally, or `STATELESS=0` to force stateful on a long-lived host.

## Architecture

```
 Browser (React, Vite, Tailwind, Framer Motion)
   │  1 s polling  GET /api/snapshot  (JWT)
   ▼
 Express API :3001 ── helmet · cors · rate-limit · zod-free validators · global error handler
   ├─ cluster.js    simulated microservice cluster + REAL os telemetry (CPU, memory, load)
   ├─ agent.js      4-stage pipeline: ingest → forensics → 3-layer gate → sandbox + PR
   ├─ incidentStore.js  persistent history (server/data/incidents.json)
   ├─ mcpBridge.js  runs MCP tool handlers in-process, records JSON-RPC envelopes
   └─ core/         inputGuard.js (L1) · guardrails.js (L2) · judge.js (L3) · sandbox.js · pullRequest.js · diff.js · gemini.js
                       ▲
 MCP Server (stdio) ───┘  server/src/mcpTools.js is the single source of truth for the 3 tools
```

The backend and the standalone MCP server execute the **same** tool handlers (`server/src/mcpTools.js`), so what the dashboard's MCP Inspector shows is exactly what an external MCP client (Kiro IDE, Claude Desktop) would get. See [`mcp-server/README.md`](mcp-server/README.md).

### Fail-safes

- Gemini: 9 s timeout, any HTTP/JSON/shape error leads to the offline playbook. The API key is only read server-side and sent in a header, never logged or returned.
- Guardrails run in the pipeline gate and again inside the MCP tools: `analyze_stack_trace` enforces L1, `apply_hotfix_patch` enforces L2 and L3. If Gemini returns an unsafe patch, the agent retries with the vetted playbook.
- Backend: `uncaughtException` and `unhandledRejection` are logged and ignored, every route is wrapped by the global error handler, the simulation tick and pipeline have their own try/catch.

### API

| Route | Auth | Purpose |
|---|---|---|
| `GET /api/health` | no | liveness, Gemini configured flag |
| `POST /api/auth/demo \| login \| signup` | no | issue JWT (demo auth: any well-formed credentials) |
| `GET /api/snapshot?logs=&mcp=` | JWT | metrics, history, agent state, new logs and MCP events |
| `POST /api/incidents {type}` | JWT | `memory_leak`, `sql_deadlock`, `ddos`, `malicious_patch`, `input_injection` |
| `POST /api/incident {input}` | JWT | custom error log / stack trace / code (10 to 8000 chars) through the full pipeline |
| `POST /api/mcp/call {name, args}` | JWT | run one MCP tool live (used by the metrics tab) |
| `GET /api/hackathon` | JWT | credits, guardrail rule count, agent stats |
| `GET /api/history` | JWT | incident summaries + MTTR / block-rate analytics |
| `GET /api/history/:id` | JWT | full incident: steps, guardrail layers, sandbox, PR preview |
| `GET /api/history/:id/postmortem` | JWT | stored Markdown post-mortem |
| `POST /api/history/clear` | JWT | wipe stored history |
| `POST /api/region {region}` | JWT | `ap-south-1`, `us-east-1` |
| `POST /api/reset` | JWT | back to baseline |
| `GET /api/postmortem` | JWT | Markdown post-mortem of the last incident |
| `GET /api/mcp/tools` | JWT | tool metadata and guardrail rules |

### Notes on what is simulated

- CPU and memory blend the host's real `os` readings into the simulated cluster. Latency, error rate and incidents are simulated.
- Downtime cost saved is an estimate: per-incident cost per minute (simulated) times the gap between a 42 min manual MTTR baseline and the agent's MTTR.
- Auth is demo-grade by design (no user store) so live demos never get blocked. Set `JWT_SECRET` for anything beyond a demo.
