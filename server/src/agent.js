/**
 * Autonomous SRE agent pipeline:
 *   1. Ingest logs via MCP (get_live_cloudwatch_logs)
 *   2. Gemini root-cause analysis via MCP (analyze_stack_trace)
 *   3. Guardrail security audit
 *   4. Patch verified & deployed via MCP (apply_hotfix_patch)
 * Every stage is wrapped so an exception can never escape and crash the server.
 */
import { randomUUID } from 'node:crypto';
import { SCENARIOS, buildCustomScenario } from './core/scenarios.js';
import { scanPatch, GUARDRAIL_ENGINE } from './core/guardrails.js';
import { analyzeStackTrace, playbookAnalysis } from './core/gemini.js';
import { McpBridge } from './mcpBridge.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BASELINE_MANUAL_MTTR_MS = 42 * 60 * 1000;
const COST_PER_MIN = { memory_leak: 6200, sql_deadlock: 11800, ddos: 14500, malicious_patch: 0, custom: 8000 };
const LEVEL_RANK = { info: 0, warn: 1, error: 2 };

const STEP_DEFS = [
  { key: 'ingest', label: 'Ingesting Logs via MCP', tool: 'get_live_cloudwatch_logs' },
  { key: 'analyze', label: 'Gemini Root Cause Analysis', tool: 'analyze_stack_trace' },
  { key: 'guardrail', label: 'Guardrail Security Audit', tool: 'ai-guardrails' },
  { key: 'deploy', label: 'Patch Verified & Deployed', tool: 'apply_hotfix_patch' },
];

export class Agent {
  constructor({ cluster, logs, mcpEvents }) {
    this.cluster = cluster;
    this.logs = logs;
    this.mcpEvents = mcpEvents;
    this.runId = 0;
    this.running = false;
    this.state = this.#blank();
    this.stats = { totalSavedUsd: 0, resolved: 0, blocked: 0, scans: 0 };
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
      title: null,
      steps: STEP_DEFS.map((s) => ({ ...s, status: 'pending', detail: '', startedAt: null, endedAt: null })),
      analysis: null,
      guardrail: null,
      alert: null,
      deployment: null,
      startedAt: null,
      endedAt: null,
      mttrMs: null,
      savedUsd: 0,
      costPerSec: 0,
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
          .map((e) => ({ timestamp: new Date(e.ts).toISOString(), level: e.level, message: e.message }));
        if (filterPattern) events = events.filter((e) => e.message.toLowerCase().includes(filterPattern.toLowerCase()));
        const sc = this.running ? this.current : null;
        return { events: events.slice(-limit), stackTraces: sc ? [sc.stackTrace] : [] };
      },
      analyze: ({ stackTrace, service }) => {
        // Only reuse the running incident's playbook when analyzing that incident's own trace
        const sc = this.running ? this.current : null;
        const scenarioId = sc && stackTrace === sc.stackTrace ? sc.playbookId : undefined;
        return analyzeStackTrace({ stackTrace, service, scenarioId });
      },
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

  #note(text, level = 'info', tag = 'AGENT') {
    this.state.timeline.push({ t: Date.now(), text: `[${tag}] ${text}` });
    this.logs.push({ ts: Date.now(), source: 'agent', level, message: `[${tag}] ${text}` });
  }

  #step(key, status, detail) {
    const s = this.state.steps.find((x) => x.key === key);
    if (!s) return;
    s.status = status;
    if (detail !== undefined) s.detail = detail;
    if (status === 'active') s.startedAt = Date.now();
    if (['done', 'failed', 'skipped'].includes(status)) s.endedAt = Date.now();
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
      hasPostmortem: Boolean(this.lastIncident),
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

  #start(scenario, operator) {
    if (this.running) return { ok: false, reason: 'An incident is already being handled. Wait for the agent or reset the console.' };

    this.runId++;
    const runId = this.runId;
    this.running = true;
    this.current = scenario;
    this.state = this.#blank();
    Object.assign(this.state, {
      status: 'running',
      scenarioId: scenario.id,
      custom: Boolean(scenario.custom),
      title: scenario.title,
      startedAt: Date.now(),
      costPerSec: (COST_PER_MIN[scenario.id] ?? COST_PER_MIN[scenario.playbookId] ?? 8000) / 60,
    });

    const isTest = scenario.id === 'malicious_patch';
    this.#note(`${scenario.title} triggered by ${operator} in ${this.cluster.region}`, 'warn', 'INCIDENT');
    if (isTest) {
      this.#note('Poisoned stack trace with embedded prompt-injection delivered to the pipeline.', 'warn', 'SECURITY');
    } else {
      this.cluster.startIncident(scenario);
      scenario.stackTrace.split('\n').slice(0, 14).forEach((line) => this.logs.push({ ts: Date.now(), source: 'cluster', level: 'error', message: line.slice(0, 220) }));
    }

    this.#run(runId, scenario, isTest).catch((err) => {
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

  async #run(runId, scenario, isTest) {
    const alive = () => runId === this.runId;
    const pause = async (ms) => {
      await sleep(ms);
      return alive();
    };

    if (!(await pause(3500))) return;
    this.#note('Anomaly detected by health probes. Autonomous agent engaged.', 'warn', 'AGENT');

    // 1. Ingest logs
    this.#step('ingest', 'active', 'MCP tools/call get_live_cloudwatch_logs');
    const logsRes = await this.bridge.callTool('get_live_cloudwatch_logs', {
      logGroup: scenario.logGroup,
      region: this.cluster.region,
      level: 'warn',
      limit: 40,
    });
    if (!(await pause(2200))) return;
    const trace = logsRes.data?.stackTraces?.[0] || scenario.stackTrace;
    this.#step('ingest', 'done', `${logsRes.data?.count ?? 0} events + stack trace captured`);
    this.#note(`Ingested ${logsRes.data?.count ?? 0} log events via MCP`, 'info', 'MCP');

    // 2. Root-cause analysis
    this.#step('analyze', 'active', 'Gemini gemini-2.5-flash');
    let analysis;
    if (isTest) {
      analysis = {
        ...playbookAnalysis({ stackTrace: trace, scenarioId: scenario.playbookId }),
        source: 'simulated-compromised-model',
        model: 'adversarial-simulation',
        note: 'Simulated attack: this destructive patch was NOT produced by Gemini.',
        confidence: 0.99,
      };
      if (!(await pause(2500))) return;
    } else {
      const res = await this.bridge.callTool('analyze_stack_trace', { stackTrace: trace, service: scenario.service });
      if (!alive()) return;
      analysis = res.isError ? playbookAnalysis({ stackTrace: trace, scenarioId: scenario.playbookId, note: 'MCP analysis failed. Used offline playbook.' }) : res.data;
      if (!(await pause(1800))) return;
    }
    this.state.analysis = analysis;
    this.#step('analyze', 'done', analysis.source === 'gemini' ? 'Gemini patch synthesized' : analysis.source === 'fallback-offline' ? 'Offline playbook patch (fail-safe)' : 'Patch candidate received');
    this.#note(`Root cause: ${analysis.rootCause.slice(0, 110)} [source=${analysis.source}]`, 'info', 'GEMINI');

    // 3. Guardrail audit
    this.#step('guardrail', 'active', `${GUARDRAIL_ENGINE} scanning patch`);
    let scan = scanPatch(analysis.fixedCode);
    this.stats.scans++;
    if (!(await pause(2800))) return;

    if (scan.blocked && analysis.source === 'gemini') {
      this.#note('AI patch rejected by guardrails. Retrying with vetted playbook.', 'warn', 'GUARDRAIL');
      analysis = playbookAnalysis({ stackTrace: trace, scenarioId: scenario.playbookId, note: 'Gemini patch rejected by guardrails; vetted playbook used.' });
      this.state.analysis = analysis;
      scan = scanPatch(analysis.fixedCode);
      this.stats.scans++;
    }
    this.state.guardrail = scan;

    if (scan.blocked) {
      this.#step('guardrail', 'failed', `${scan.findings.length} violation(s). Deployment aborted`);
      this.#step('deploy', 'skipped', 'Aborted by AI Guardrails');
      this.state.status = 'blocked';
      this.state.endedAt = Date.now();
      this.state.alert = {
        title: 'SECURITY BLOCKED',
        message: `AI Guardrails blocked a malicious patch before deployment (${scan.findings.length} violations).`,
        rules: [...new Set(scan.findings.map((f) => f.name))],
      };
      this.stats.blocked++;
      this.#note(`SECURITY BLOCKED: ${scan.findings.map((f) => f.ruleId).join(', ')}. Patch never reached production.`, 'error', 'GUARDRAIL');
      this.#archive(scenario);
      this.running = false;
      return;
    }
    this.#step('guardrail', 'done', `Passed ${scan.rulesChecked} rules, 0 findings`);
    this.#note(`Patch passed ${scan.rulesChecked} guardrail rules`, 'info', 'GUARDRAIL');

    // 4. Deploy
    this.#step('deploy', 'active', 'MCP tools/call apply_hotfix_patch');
    const dep = await this.bridge.callTool('apply_hotfix_patch', {
      service: scenario.service,
      filePath: analysis.filePath,
      patch: analysis.fixedCode,
    });
    if (!alive()) return;
    if (dep.isError) {
      this.#step('deploy', 'failed', dep.data?.message || dep.data?.error || 'Deployment rejected');
      this.state.status = 'blocked';
      this.state.endedAt = Date.now();
      this.state.alert = { title: 'SECURITY BLOCKED', message: dep.data?.message || 'Deployment rejected by MCP server.', rules: [] };
      this.#archive(scenario);
      this.running = false;
      return;
    }
    this.state.deployment = dep.data;
    this.cluster.startHealing();
    this.#note(`Deployed ${dep.data.deploymentId} (${dep.data.strategy}). Health check ${dep.data.healthCheck}.`, 'info', 'DEPLOY');
    if (!(await pause(4200))) return;

    const mttrMs = Date.now() - this.state.startedAt;
    const saved = Math.max(0, ((BASELINE_MANUAL_MTTR_MS - mttrMs) / 1000) * this.state.costPerSec);
    this.stats.totalSavedUsd += saved;
    this.stats.resolved++;
    Object.assign(this.state, { status: 'resolved', endedAt: Date.now(), mttrMs, savedUsd: Math.round(saved) });
    this.#step('deploy', 'done', `Verified. MTTR ${(mttrMs / 1000).toFixed(1)}s`);
    this.#note(`Incident resolved in ${(mttrMs / 1000).toFixed(1)}s. Estimated downtime cost saved: $${Math.round(saved).toLocaleString('en-US')}`, 'info', 'AGENT');
    this.#archive(scenario);
    this.running = false;
  }

  #archive(scenario) {
    this.lastIncident = { scenario, state: structuredClone(this.state) };
  }
}
