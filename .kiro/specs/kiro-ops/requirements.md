# Requirements: Kiro-Ops

## R1 Live Mission Control
- WHEN the dashboard is open THE SYSTEM SHALL refresh CPU, memory, API latency and error rate every second.
- THE SYSTEM SHALL show an OPERATIONAL or pulsing CRITICAL OUTAGE health pill derived from cluster state.
- THE SYSTEM SHALL let the operator switch between `ap-south-1` and `us-east-1`.

## R2 Incident and Security Simulation
- WHEN an operator triggers a memory leak, SQL deadlock or DDoS spike THE SYSTEM SHALL degrade cluster metrics and start the autonomous agent.
- WHEN an operator triggers the guardrail test THE SYSTEM SHALL feed a destructive patch into the pipeline without causing an outage.

## R3 Autonomous Remediation
- THE AGENT SHALL run: ingest logs (MCP) -> Gemini root cause -> guardrail audit -> verified deploy (MCP).
- WHEN a patch is deployed THE SYSTEM SHALL return metrics to baseline and record MTTR and downtime cost saved.

## R4 AI Guardrails
- THE SYSTEM SHALL scan every patch and block `rm -rf`, `DROP TABLE`, `process.exit`, `eval` and related destructive patterns.
- WHEN a patch is blocked THE SYSTEM SHALL raise a SECURITY BLOCKED alert and never deploy it.

## R5 Reliability
- IF GEMINI_API_KEY is missing, the request fails or exceeds 9 s THEN THE SYSTEM SHALL use the offline playbook and continue.
- THE BACKEND SHALL NOT crash on malformed input, handler exceptions or unhandled rejections.

## R6 MCP Server
- THE SYSTEM SHALL expose `get_live_cloudwatch_logs`, `analyze_stack_trace` and `apply_hotfix_patch` over MCP (stdio).

## R7 Enterprise guardrails (v2.0)
- THE SYSTEM SHALL block prompt-injection input and redact secrets/PII before any model or MCP tool receives it (Layer 1).
- THE SYSTEM SHALL score every generated patch 0 to 100 with an LLM judge and block deployment below 80 (Layer 3).

## R8 Persistence and analytics (v2.0)
- WHEN an incident is resolved or blocked THE SYSTEM SHALL store it in server/data/incidents.json so history survives refreshes and restarts.
- THE SYSTEM SHALL show MTTR, guardrail block rate and a GitHub PR preview (branch, commit SHA, diff) for every healed incident.
