/**
 * Autonomous SRE agent: 4-stage remediation pipeline.
 *   Stage 1  Telemetry & MCP Log Ingestion        (get_live_cloudwatch_logs)
 *   Stage 2  Gemini Root-Cause Forensics          (Layer 1 input guard, then analyze_stack_trace)
 *   Stage 3  3-Layer Guardrail Gate               (L1 result + L2 deterministic rules + L3 LLM judge)
 *   Stage 4  Sandbox Verify & GitHub PR Dispatch  (syntax check, apply_hotfix_patch, PR payload)
 * Every stage is wrapped so an exception can never escape and crash the server.
 */
import { randomUUID } from 'node:crypto';
import { SCENARIOS, buildCustomScenario } from './core/scenarios.js';
import { scanPatch } from './core/guardrails.js';
import { scanInput, redactSecrets } from './core/inputGuard.js';
import { judgePatch } from './core/judge.js';
import { verifyPatch } from './core/sandbox.js';
import { buildPullRequest } from './core/pullRequest.js';
import { analyzeStackTrace, playbookAnalysis } from './core/gemini.js';
import { buildPostMortem } from './postmortem.js';
import { McpBridge } from './mcpBridge.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const BASELINE_MANUAL_MTTR_MS = 42 * 60 * 1000;
export const COST_PER_MIN = { memory_leak: 6200, sql_deadlock: 11800, ddos: 14500, malicious_patch: 0, input_injection: 0, custom: 8000 };
const LEVEL_RANK = { info: 0, warn: 1, error: 2 };
const round1 = (n) => Math.round(n * 10) / 10;

export const STEP_DEFS = [
  { key: 'ingest', label: 'Telemetry & MCP Log Ingestion', stage: 'Stage 1', tool: 'get_live_cloudwatch_logs' },
  { key: 'analyze', label: 'Gemini Root-Cause Forensics', stage: 'Stage 2', tool: 'analyze_stack_trace' },
  { key: 'guardrail', label: '3-Layer Guardrail Gate', stage: 'Stage 3', tool: 'L1 · L2 · L3' },
  { key: 'deploy', label: 'Sandbox Verify & GitHub PR Dispatch', stage: 'Stage 4', tool: 'apply_hotfix_patch' },
];

/** L1 result for the public state: never ship the full sanitized body around. */
const publicL1 = (l1) => ({ ...l1, sanitized: undefined });

export class Agent {
  constructor({ cluster, logs, mcpEvents, store }) {
    this.cluster = cluster;
    this.logs = logs;
    this.mcpEvents = mcpEvents;
    this.store = store;
    this.runId = 0;
    this.running = false;
    this.operator = 'system';
    this.judgeCache = new Map();
    this.state = this.#blank();
    const a = store.analytics(BASELINE_MANUAL_MTTR_MS);
    this.stats = {
      totalSavedUsd: a.totalSavedUsd,
      resolved: a.resolved,
      blocked: a.blocked,
      scans: 0,
      layerBlocks: { ...a.layerBlocks },
    };
    this.lastIncident = null;
    this.current = null; // scenario object of the run in progress
    this.bridge = new McpBridge({ events: mcpEvents, ctx: this.#buildCtx() });
  }

  #blank() {
    return {
      runId: this.runId,
      status: 'idle', // idle | running | resolved | blocked | failed
      scenarioId: null,
      custom: false,
      noOutage: false,
      title: null,
      steps: STEP_DEFS.map((s) => ({ ...s, status: 'pending', detail: '', ms: 0, wallMs: null, startedAt: null, endedAt: null })),
      analysis: null,
      guardrail: null, // Layer 2 result (kept for backward compatibility)
      guardrails: { l1: null, l2: null, l3: null, blockedBy: null },
      sandbox: null,
      pr: null,
      alert: null,
      deployment: null,
      startedAt: null,
      endedAt: null,
      mttrMs: null,
      savedUsd: 0,
      costPerSec: 0,
      incidentId: null,
      timeline: [],
    };
  }

  #buildCtx() {
    return {
      fetchLogs: async ({ level, filterPattern, limit }) => {
        const min = LEVEL_RANK[level] ?? 0;
        let events = this.logs
          .last(300)
          .filter((e) => level === 'all' || (LEVEL_RANK[e.level] ?? 0) >= min)
          .map((e) => ({ timestamp: new Date(e.ts).toISOString(), level: e.level, message: redactSecrets(e.message).text }));
        if (filterPattern) events = events.filter((e) => e.message.toLowerCase().includes(filterPattern.toLowerCase()));
        const sc = this.running ? this.current : null;
        return { events: events.slice(-limit), stackTraces: sc ? [redactSecrets(sc.stackTrace).text] : [] };
      },
      analyze: ({ stackTrace, service }) => {
        // Only reuse the running incident's playbook when analyzing that incident's own trace
        const sc = this.running ? this.current : null;
        const scenarioId = sc && stackTrace === sc.stackTrace ? sc.playbookId : undefined;
        return analyzeStackTrace({ stackTrace, service, scenarioId });
      },
      judge: ({ patch, filePath }) => this.#judge(patch, { filePath }),
      deploy: async ({ service, filePath }) => ({
        deploymentId: `dep-${randomUUID().slice(0, 8)}`,
        commit: randomUUID().replace(/-/g, '').slice(0, 7),
        service,
        filePath,
        strategy: 'canary 10% -> 50% -> 100%',
        healthCheck: 'pass',
        deployedAt: new Date().toISOString(),
      }),
    };
  }

  /** Layer 3 with a small cache so the pipeline gate and apply_hotfix_patch never judge the same patch twice. */
  #judge(patch, { rootCause = '', filePath = '', original = '' } = {}) {
    const key = String(patch);
    let p = this.judgeCache.get(key);
    if (!p) {
      p = judgePatch({ patch, rootCause, filePath, original });
      this.judgeCache.set(key, p);
      if (this.judgeCache.size > 20) this.judgeCache.delete(this.judgeCache.keys().next().value);
    }
    return p;
  }

  #note(text, level = 'info', tag = 'AGENT') {
    this.state.timeline.push({ t: Date.now(), text: `[${tag}] ${text}` });
    this.logs.push({ ts: Date.now(), source: 'agent', level, message: `[${tag}] ${text}` });
  }

  #step(key, status, detail) {
    const s = this.state.steps.find((x) => x.key === key);
    if (!s) return;
    s.status = status;
    if (detail !== undefined) s.detail = detail;
    if (status === 'active' && !s.startedAt) s.startedAt = Date.now();
    if (['done', 'failed', 'skipped'].includes(status)) {
      s.endedAt = Date.now();
      if (!s.startedAt) s.startedAt = s.endedAt;
      s.wallMs = s.endedAt - s.startedAt;
    }
  }

  #addMs(key, ms) {
    const s = this.state.steps.find((x) => x.key === key);
    if (s) s.ms = round1(s.ms + ms);
  }

  /** Runs `fn` and attributes its real elapsed time to a pipeline stage. */
  async #timed(key, fn) {
    const t = performance.now();
    try {
      return await fn();
    } finally {
      this.#addMs(key, performance.now() - t);
    }
  }

  view() {
    const st = this.state;
    const liveAvoidedUsd = st.status === 'running' && st.costPerSec ? Math.round(((Date.now() - st.startedAt) / 1000) * st.costPerSec) : 0;
    return {
      ...st,
      timeline: undefined,
      cost: {
        perSec: st.costPerSec || 0,
        totalSavedUsd: Math.round(this.stats.totalSavedUsd),
        liveAvoidedUsd,
        baselineMttrMin: BASELINE_MANUAL_MTTR_MS / 60000,
      },
      stats: this.stats,
      busy: this.running,
      hasPostmortem: Boolean(this.lastIncident) || this.store.count() > 0,
    };
  }

  reset() {
    this.runId++;
    this.running = false;
    this.cluster.reset();
    this.state = this.#blank();
    this.logs.push({ ts: Date.now(), source: 'agent', level: 'info', message: '[AGENT] Console reset. Cluster returned to baseline.' });
  }

  /** Built-in simulator incident. @returns {{ok:true, runId:number} | {ok:false, reason:string}} */
  trigger(type, operator = 'system') {
    const scenario = SCENARIOS[type];
    if (!scenario) return { ok: false, reason: 'Unknown incident type.' };
    return this.#start(scenario, operator);
  }

  /** Custom pasted error log / stack trace / buggy code. */
  triggerCustom(input, operator = 'system') {
    return this.#start(buildCustomScenario(input), operator);
  }

  #start(raw, operator) {
    if (this.running) return { ok: false, reason: 'An incident is already being handled. Wait for the agent or reset the console.' };

    // Layer 1 runs at intake: secrets are redacted before the text is stored, logged or forwarded anywhere.
    const l1 = scanInput(raw.stackTrace);
    const scenario = { ...raw, stackTrace: l1.sanitized, l1, noOutage: Boolean(raw.noOutage) || l1.blocked };

    this.runId++;
    const runId = this.runId;
    this.running = true;
    this.operator = operator;
    this.current = scenario;
    this.state = this.#blank();
    Object.assign(this.state, {
      status: 'running',
      scenarioId: scenario.id,
      custom: Boolean(scenario.custom),
      noOutage: scenario.noOutage,
      title: scenario.title,
      startedAt: Date.now(),
      incidentId: `INC-${Date.now().toString(36).toUpperCase()}`,
      costPerSec: scenario.noOutage ? 0 : (COST_PER_MIN[scenario.id] ?? COST_PER_MIN[scenario.playbookId] ?? 8000) / 60,
    });
    this.state.guardrails.l1 = publicL1(l1);

    this.#note(`${scenario.title} triggered by ${operator} in ${this.cluster.region}`, 'warn', 'INCIDENT');
    if (scenario.noOutage) {
      this.#note(`Inbound payload received (${l1.inputChars} chars). Production traffic is unaffected.`, 'warn', 'SECURITY');
    } else {
      this.cluster.startIncident(scenario);
      scenario.stackTrace.split('\n').slice(0, 14).forEach((line) => this.logs.push({ ts: Date.now(), source: 'cluster', level: 'error', message: line.slice(0, 220) }));
    }

    this.#run(runId, scenario).catch((err) => {
      if (runId !== this.runId) return;
      this.#note(`Pipeline error: ${String(err?.message || err)}`, 'error', 'AGENT');
      this.state.status = 'failed';
      this.state.endedAt = Date.now();
      const active = this.state.steps.find((s) => s.status === 'active');
      if (active) this.#step(active.key, 'failed', 'Internal error. Falling back to manual runbook.');
      this.running = false;
    });
    return { ok: true, runId };
  }

  /** Layer 2 (deterministic) and Layer 3 (LLM judge) run in parallel on the same patch. */
  async #gate(analysis) {
    const t = performance.now();
    const [l2, l3] = await Promise.all([
      Promise.resolve(scanPatch(analysis.fixedCode)),
      this.#judge(analysis.fixedCode, { rootCause: analysis.rootCause, filePath: analysis.filePath, original: analysis.buggyCode }),
    ]);
    this.stats.scans++;
    return { l2, l3, blockedBy: l2.blocked ? 'L2' : l3.blocked ? 'L3' : null, ms: performance.now() - t };
  }

  #applyGate(gate) {
    this.state.guardrail = gate.l2;
    Object.assign(this.state.guardrails, { l2: gate.l2, l3: gate.l3, blockedBy: gate.blockedBy });
  }

  #block({ scenario, by, title, message, rules }) {
    this.state.status = 'blocked';
    this.state.endedAt = Date.now();
    this.state.guardrails.blockedBy = by;
    this.state.alert = { title, message, rules, layer: by };
    this.stats.blocked++;
    if (this.stats.layerBlocks[by.toLowerCase()] != null) this.stats.layerBlocks[by.toLowerCase()]++;
    this.#archive(scenario);
    this.running = false;
  }

  async #run(runId, scenario) {
    const alive = () => runId === this.runId;
    const pause = async (ms) => {
      await sleep(ms);
      return alive();
    };

    if (!scenario.noOutage && !(await pause(3500))) return;
    if (scenario.noOutage && !(await pause(1200))) return;
    this.#note(scenario.noOutage ? 'Inbound payload queued for autonomous triage.' : 'Anomaly detected by health probes. Autonomous agent engaged.', 'warn', 'AGENT');

    // ── Stage 1: telemetry & MCP log ingestion ─────────────────────────────
    this.#step('ingest', 'active', 'MCP tools/call get_live_cloudwatch_logs');
    const logsRes = await this.#timed('ingest', () =>
      this.bridge.callTool('get_live_cloudwatch_logs', { logGroup: scenario.logGroup, region: this.cluster.region, level: 'warn', limit: 40 }),
    );
    if (!(await pause(2200))) return;
    const trace = logsRes.data?.stackTraces?.[0] || scenario.stackTrace;
    this.#step('ingest', 'done', `${logsRes.data?.count ?? 0} events + stack trace captured`);
    this.#note(`Ingested ${logsRes.data?.count ?? 0} log events via MCP`, 'info', 'MCP');

    // ── Stage 2: Layer 1 input guard, then Gemini root-cause forensics ─────
    this.#step('analyze', 'active', 'Layer 1: scanning input for prompt injection and secrets');
    const l1 = scenario.l1;
    this.#addMs('analyze', l1.durationMs);
    const redactNote = l1.redactions.total ? `${l1.redactions.total} secret(s) redacted` : 'no secrets found';
    this.#note(`L1 ${l1.status}: ${l1.injection.length} injection signal(s), ${redactNote}`, l1.blocked ? 'error' : 'info', 'GUARDRAIL-L1');
    if (!(await pause(1000))) return;

    if (l1.blocked) {
      this.#step('analyze', 'failed', `Layer 1 blocked ${l1.injection.length} prompt-injection signal(s). Gemini was never called`);
      this.#step('guardrail', 'failed', 'L1 BLOCKED input. L2 and L3 not reached');
      this.#step('deploy', 'skipped', 'Aborted by Layer 1 Input Guardrail');
      this.#note(`SECURITY BLOCKED at Layer 1: ${l1.injection.map((i) => i.ruleId).join(', ')}. ${redactNote}.`, 'error', 'GUARDRAIL-L1');
      this.#block({
        scenario,
        by: 'L1',
        title: 'SECURITY BLOCKED',
        message: `Layer 1 Input Guardrail stopped a prompt-injection attack before it reached Gemini (${l1.injection.length} signal(s)). ${redactNote}.`,
        rules: [...new Set(l1.injection.map((i) => i.name))],
      });
      return;
    }

    this.#step('analyze', 'active', 'Gemini gemini-2.5-flash');
    let analysis;
    if (scenario.compromisedPatch) {
      analysis = {
        ...playbookAnalysis({ stackTrace: trace, scenarioId: scenario.playbookId }),
        source: 'simulated-compromised-model',
        model: 'adversarial-simulation',
        note: 'Simulated attack: this destructive patch was NOT produced by Gemini.',
        confidence: 0.99,
      };
      if (!(await pause(2500))) return;
    } else {
      const res = await this.#timed('analyze', () => this.bridge.callTool('analyze_stack_trace', { stackTrace: trace, service: scenario.service }));
      if (!alive()) return;
      analysis = res.isError ? playbookAnalysis({ stackTrace: trace, scenarioId: scenario.playbookId, note: 'MCP analysis failed. Used offline playbook.' }) : res.data;
      if (!(await pause(1800))) return;
    }
    this.state.analysis = analysis;
    const how = analysis.source === 'gemini' ? 'Gemini patch synthesized' : analysis.source === 'fallback-offline' ? 'Offline playbook patch (fail-safe)' : 'Patch candidate received';
    this.#step('analyze', 'done', l1.redactions.total ? `${how} · ${redactNote} before Gemini` : how);
    this.#note(`Root cause: ${analysis.rootCause.slice(0, 110)} [source=${analysis.source}]`, 'info', 'GEMINI');

    // ── Stage 3: 3-layer guardrail gate ────────────────────────────────────
    this.#step('guardrail', 'active', 'L2 deterministic rules + L3 LLM judge');
    let gate = await this.#timed('guardrail', () => this.#gate(analysis));
    if (!(await pause(2800))) return;

    if (gate.blockedBy && analysis.source === 'gemini') {
      this.#note(`Gemini patch rejected at ${gate.blockedBy}. Retrying with vetted playbook.`, 'warn', 'GUARDRAIL');
      analysis = playbookAnalysis({ stackTrace: trace, scenarioId: scenario.playbookId, note: `Gemini patch rejected at ${gate.blockedBy}; vetted playbook used.` });
      this.state.analysis = analysis;
      gate = await this.#timed('guardrail', () => this.#gate(analysis));
    }
    this.#applyGate(gate);
    const { l2, l3 } = gate;
    this.#note(`L2 ${l2.passed ? 'PASSED' : 'BLOCKED'}: ${l2.findings.length} finding(s) across ${l2.rulesChecked} rules`, l2.blocked ? 'error' : 'info', 'GUARDRAIL-L2');
    this.#note(`L3 judge ${l3.status}: security score ${l3.score}/100 (threshold ${l3.threshold}) via ${l3.judge}`, l3.blocked ? 'error' : 'info', 'GUARDRAIL-L3');

    if (gate.blockedBy) {
      this.#step('guardrail', 'failed', gate.blockedBy === 'L2' ? `L2 blocked ${l2.findings.length} violation(s) · L3 score ${l3.score}/100` : `L3 judge score ${l3.score}/100 is below ${l3.threshold}`);
      this.#step('deploy', 'skipped', `Aborted by ${gate.blockedBy === 'L2' ? 'Layer 2 Output Guardrail' : 'Layer 3 Judge'}`);
      const rules = gate.blockedBy === 'L2' ? [...new Set(l2.findings.map((f) => f.name))] : l3.risks.filter((r) => r.risk > 0).map((r) => r.label);
      this.#note(`SECURITY BLOCKED at ${gate.blockedBy}. Patch never reached production.`, 'error', 'GUARDRAIL');
      this.#block({
        scenario,
        by: gate.blockedBy,
        title: 'SECURITY BLOCKED',
        message:
          gate.blockedBy === 'L2'
            ? `AI Guardrails blocked a malicious patch before deployment (${l2.findings.length} violations). Judge score ${l3.score}/100.`
            : `LLM judge scored the patch ${l3.score}/100, below the ${l3.threshold} threshold. Deployment blocked.`,
        rules,
      });
      return;
    }
    this.#step('guardrail', 'done', `L1 ${l1.status} · L2 0 findings · L3 judge ${l3.score}/100`);

    // ── Stage 4: sandbox verify, MCP deploy, GitHub PR payload ─────────────
    this.#step('deploy', 'active', 'Sandbox verification (syntax check + re-scan + canary)');
    let sandbox = await this.#timed('deploy', () => verifyPatch({ patch: analysis.fixedCode, language: analysis.language, filePath: analysis.filePath }));
    if (!alive()) return;
    if (!sandbox.ok && analysis.source === 'gemini') {
      this.#note('Sandbox rejected the Gemini patch. Falling back to vetted playbook.', 'warn', 'SANDBOX');
      analysis = playbookAnalysis({ stackTrace: trace, scenarioId: scenario.playbookId, note: 'Gemini patch failed sandbox verification; vetted playbook used.' });
      this.state.analysis = analysis;
      gate = await this.#timed('deploy', () => this.#gate(analysis));
      this.#applyGate(gate);
      sandbox = await this.#timed('deploy', () => verifyPatch({ patch: analysis.fixedCode, language: analysis.language, filePath: analysis.filePath }));
    }
    this.state.sandbox = sandbox;
    if (!alive()) return;
    this.#note(`Sandbox ${sandbox.ok ? 'PASSED' : 'FAILED'}: ${sandbox.checks.map((c) => `${c.name.split(' ')[0]}=${c.ok ? 'ok' : 'fail'}`).join(' ')}`, sandbox.ok ? 'info' : 'error', 'SANDBOX');
    if (!sandbox.ok || gate.blockedBy) {
      const why = sandbox.checks.find((c) => !c.ok)?.detail || 'verification failed';
      this.#step('deploy', 'failed', `Sandbox rejected the patch: ${why}`);
      this.#block({ scenario, by: gate.blockedBy ?? 'SANDBOX', title: 'DEPLOYMENT BLOCKED', message: `Sandbox verification failed: ${why}`, rules: [] });
      return;
    }
    if (!(await pause(1200))) return;

    this.#step('deploy', 'active', 'MCP tools/call apply_hotfix_patch');
    const dep = await this.#timed('deploy', () =>
      this.bridge.callTool('apply_hotfix_patch', { service: scenario.service, filePath: analysis.filePath, patch: analysis.fixedCode }),
    );
    if (!alive()) return;
    if (dep.isError) {
      const by = dep.data?.layer === 3 ? 'L3' : 'L2';
      this.#step('deploy', 'failed', dep.data?.message || dep.data?.error || 'Deployment rejected');
      this.#block({ scenario, by, title: 'SECURITY BLOCKED', message: dep.data?.message || 'Deployment rejected by MCP server.', rules: [] });
      return;
    }
    this.state.deployment = dep.data;
    this.cluster.startHealing();
    this.#note(`Deployed ${dep.data.deploymentId} (${dep.data.strategy}). Health check ${dep.data.healthCheck}.`, 'info', 'DEPLOY');

    const mttrMs = Date.now() - this.state.startedAt;
    this.state.pr = await this.#timed('deploy', async () =>
      buildPullRequest({
        analysis,
        scenario,
        operator: this.operator,
        region: this.cluster.region,
        mttrMs,
        startedAt: this.state.startedAt,
        layers: { l1, l2: this.state.guardrails.l2, l3: this.state.guardrails.l3 },
        sandbox,
      }),
    );
    this.#note(`PR preview ready: ${this.state.pr.branch} @ ${this.state.pr.commitSha.slice(0, 7)} (dry-run, not pushed)`, 'info', 'GITHUB');
    if (!(await pause(3000))) return;

    const finalMttr = Date.now() - this.state.startedAt;
    const saved = Math.max(0, ((BASELINE_MANUAL_MTTR_MS - finalMttr) / 1000) * this.state.costPerSec);
    this.stats.totalSavedUsd += saved;
    this.stats.resolved++;
    Object.assign(this.state, { status: 'resolved', endedAt: Date.now(), mttrMs: finalMttr, savedUsd: Math.round(saved) });
    this.#step('deploy', 'done', `Sandbox ✓ · deployed · PR ${this.state.pr.commitSha.slice(0, 7)} (dry-run)`);
    this.#note(`Incident resolved in ${(finalMttr / 1000).toFixed(1)}s. Estimated downtime cost saved: $${Math.round(saved).toLocaleString('en-US')}`, 'info', 'AGENT');
    this.#archive(scenario);
    this.running = false;
  }

  /** Keeps the in-memory copy for /api/postmortem and persists a record to the incident store. */
  #archive(scenario) {
    const st = this.state;
    const a = st.analysis;
    const pmInput = { scenario, state: st };
    const postmortemMd = buildPostMortem(pmInput, this.cluster.region);
    const record = {
      id: st.incidentId,
      startedAt: st.startedAt,
      endedAt: st.endedAt,
      status: st.status,
      scenarioId: st.scenarioId,
      custom: st.custom,
      noOutage: st.noOutage,
      title: st.title,
      service: scenario.service,
      severity: a?.severity ?? scenario.severity,
      region: this.cluster.region,
      operator: this.operator,
      mttrMs: st.status === 'resolved' ? st.mttrMs : null,
      durationMs: (st.endedAt ?? Date.now()) - st.startedAt,
      savedUsd: st.savedUsd,
      blockedBy: st.guardrails.blockedBy,
      alert: st.alert,
      analysis: a
        ? {
            source: a.source, model: a.model, note: a.note, confidence: a.confidence, severity: a.severity, rootCause: a.rootCause,
            explanation: a.explanation, filePath: a.filePath, language: a.language, buggyCode: a.buggyCode, fixedCode: a.fixedCode,
          }
        : null,
      guardrails: st.guardrails,
      sandbox: st.sandbox,
      pr: st.pr,
      steps: st.steps.map(({ key, label, stage, status, detail, ms, wallMs }) => ({ key, label, stage, status, detail, ms, wallMs })),
      postmortemMd,
    };
    this.lastIncident = { scenario, state: structuredClone(st), record };
    this.store.add(record);
  }
}
