/**
 * Stateless deterministic mode (default on Vercel, or STATELESS=1).
 *
 * Serverless instances share no memory, can be frozen between requests and start cold at any time.
 * Instead of an in-memory simulator and a background pipeline, an incident is described by a small
 * HMAC-signed "run token" (id, type, start time, region, operator, and for custom errors the redacted input).
 * Everything the dashboard shows (metrics, 60 s history, logs, MCP traffic, pipeline stages, all three
 * guardrail layers, the PR preview) is a PURE FUNCTION of (token, now). Any instance, warm or cold, rebuilds
 * the identical view, so polls can land on different instances without flicker.
 *
 * Trade-offs, all deliberate:
 *  - Gemini is not used inside runs (its output is not reproducible across instances); the vetted playbook and
 *    the deterministic heuristic judge decide. The Gemini-backed MCP tool tester still works per request.
 *  - Stage "exec ms" values are modelled from input size, not measured (`timing: 'modeled'`), otherwise two
 *    instances would disagree about a measurement.
 *  - Cumulative counters come from a client-held ledger; incident history is the /tmp JSON store plus runs
 *    rebuilt from the tokens the browser remembers.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { SCENARIOS, INCIDENT_TYPES, NORMAL_ENDPOINTS, buildCustomScenario } from './core/scenarios.js';
import { scanInput } from './core/inputGuard.js';
import { scanPatch, GUARDRAIL_RULES } from './core/guardrails.js';
import { judgePatch, judgeThreshold } from './core/judge.js';
import { playbookAnalysis } from './core/gemini.js';
import { verifyPatch } from './core/sandbox.js';
import { buildPullRequest } from './core/pullRequest.js';
import { REGION_PROFILES, TOTAL_MEM_GB, HISTORY_POINTS } from './cluster.js';
import { runTool } from './mcpTools.js';
import { summarize } from './mcpBridge.js';
import { buildPostMortem } from './postmortem.js';
import { BASELINE_MANUAL_MTTR_MS, COST_PER_MIN, STEP_DEFS } from './agent.js';

export const isStateless = () => process.env.STATELESS === '1' || (Boolean(process.env.VERCEL) && process.env.STATELESS !== '0');

export const TOKEN_INPUT_MAX = 1200;
export const STATELESS_NOTE = 'Stateless serverless mode: deterministic playbook (identical on every instance).';

/* ───────────── deterministic helpers ───────────── */
const hash32 = (str) => {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
};
/** [0,1) from (integer, key). */
function rnd(a, key) {
  let t = (Math.imul(a >>> 0, 0x9e3779b1) ^ hash32(String(key))) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const noise = (sec, key) => rnd(sec, key) * 2 - 1;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const r1 = (n) => Math.round(n * 10) / 10;
const r2 = (n) => Math.round(n * 100) / 100;
const pickBy = (arr, x) => arr[Math.floor(x * arr.length) % arr.length];

/* ───────────── signed run tokens ───────────── */
const b64u = (s) => Buffer.from(s).toString('base64url');
const secret = () => process.env.JWT_SECRET || 'kiro-ops-demo-secret-change-me';
const sign = (body) => createHmac('sha256', secret()).update(body).digest('base64url');
const ID_RE = /^INC-[A-Z0-9]{1,16}$/;

export function signRun(desc) {
  const body = b64u(JSON.stringify(desc));
  return `${body}.${sign(body)}`;
}

/** @returns {object|null} the run descriptor, or null when missing/forged/malformed. */
export function verifyRun(token) {
  try {
    if (typeof token !== 'string' || token.length > 6000) return null;
    const [body, sig] = token.split('.');
    if (!body || !sig) return null;
    const expect = sign(body);
    const a = Buffer.from(sig);
    const b = Buffer.from(expect);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    const d = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    const typeOk = d.type === 'custom' || INCIDENT_TYPES.includes(d.type);
    if (d.v !== 1 || !ID_RE.test(d.id) || !typeOk || !Number.isFinite(d.t0) || !REGION_PROFILES[d.region]) return null;
    if (typeof d.op !== 'string' || d.op.length > 60) return null;
    if (d.input != null && (typeof d.input !== 'string' || d.input.length > TOKEN_INPUT_MAX)) return null;
    return d;
  } catch {
    return null;
  }
}

/** Creates a descriptor. For custom input, Layer 1 runs now so only REDACTED text is ever embedded in the token. */
export function newRunDesc({ type, input, region, op, t0 = Date.now() }) {
  const suffix = randomBytes(2).readUInt16BE(0).toString(36).toUpperCase().padStart(3, '0');
  const desc = { v: 1, id: `INC-${t0.toString(36).toUpperCase()}${suffix}`, type, t0, region, op: String(op || 'operator').slice(0, 60) };
  if (type === 'custom') {
    const l1 = scanInput(input);
    desc.input = l1.sanitized.slice(0, TOKEN_INPUT_MAX);
    desc.l1c = l1.redactions; // original redaction counts survive even though the text is already redacted
    desc.chars = l1.inputChars;
  }
  return desc;
}

/* ───────────── schedule (mirrors the stateful agent's pacing) ───────────── */
function schedule(scenario) {
  const detect = scenario.noOutage ? 1200 : 3500;
  const ingestEnd = detect + 2200;
  const l1End = ingestEnd + 1000;
  const analysisEnd = l1End + (scenario.compromisedPatch ? 2500 : 1800);
  const gateEnd = analysisEnd + 2800;
  const applyAt = gateEnd + 1200;
  const resolvedAt = applyAt + 3000;
  return { detect, ingestEnd, l1End, analysisEnd, gateEnd, applyAt, resolvedAt };
}

/* ───────────── metrics: pure function of time + run ───────────── */
const HOT = {
  orders_service: ['POST', '/v1/checkout', 'orders-service'],
  payments_service: ['POST', '/v1/payments/settle', 'payments-service'],
  api_gateway: ['GET', '/v1/search', 'api-gateway'],
};

function severityAt(plan, ms) {
  if (!plan || !plan.scenario || plan.scenario.noOutage) return 0;
  const rel = ms - plan.desc.t0;
  if (rel < 0) return 0;
  const ramp = Math.min(1, rel / 5500);
  if (plan.outcome === 'resolved' && rel >= plan.S.applyAt) return Math.max(0, Math.min(1, plan.S.applyAt / 5500) - (rel - plan.S.applyAt) / 3500);
  return ramp;
}

function metricAt(plan, region, ms) {
  const sec = Math.floor(ms / 1000);
  const p = REGION_PROFILES[region];
  const fx = plan?.scenario?.effects ?? { cpu: 0, mem: 0, lat: 0, err: 0 };
  const point = (s, sev) => ({
    cpu: clamp(p.cpu + noise(s, 'cpu') * 2.2 + sev * fx.cpu, 2, 99.5),
    mem: clamp(p.mem + noise(s, 'mem') * 0.08 + sev * fx.mem, 1, TOTAL_MEM_GB - 0.2),
    lat: clamp(p.lat + noise(s, 'lat') * 5 + sev * fx.lat * (1 + noise(s, 'latx') * 0.06), 5, 5000),
    err: clamp(p.err + Math.abs(noise(s, 'err')) * 0.06 + sev * fx.err, 0, 100),
  });
  const a = point(sec, severityAt(plan, sec * 1000));
  const b = point(sec - 1, severityAt(plan, (sec - 1) * 1000));
  const out = { t: sec * 1000 };
  for (const k of ['cpu', 'mem', 'lat', 'err']) out[k] = r2(a[k] * 0.55 + b[k] * 0.45); // same smoothing constant as the live cluster
  return out;
}

export function metricsView(plan, region, now) {
  const nowSec = Math.floor(now / 1000) * 1000;
  const history = Array.from({ length: HISTORY_POINTS }, (_, i) => metricAt(plan, region, nowSec - (HISTORY_POINTS - 1 - i) * 1000));
  const last = history[history.length - 1];
  const sev = severityAt(plan, nowSec);
  return {
    metrics: { cpu: last.cpu, mem: last.mem, lat: last.lat, err: last.err },
    history,
    health: sev > 0.4 ? 'CRITICAL OUTAGE' : 'OPERATIONAL',
    incidentActive: sev > 0.05,
  };
}

/* ───────────── deterministic logs ───────────── */
function logItems(plan, region, fromMs, toMs) {
  const { desc, scenario } = plan;
  const items = [];
  const fromSec = Math.floor(fromMs / 1000);
  const toSec = Math.floor(toMs / 1000);
  const hot = scenario && !scenario.noOutage ? HOT[String(scenario.service).replace(/-/g, '_')] : null;
  for (let s = fromSec; s <= toSec; s++) {
    const tMs = s * 1000;
    if (tMs > toMs) break;
    const sev = severityAt(plan, tMs);
    const lat = metricAt(plan, region, tMs).lat;
    const n = 1 + Math.floor(rnd(s, 'n') * 3);
    for (let k = 0; k < n; k++) {
      const [method, path, service] = scenario && !scenario.noOutage && hot && rnd(s, `hot${k}`) < 0.6 ? hot : pickBy(NORMAL_ENDPOINTS, rnd(s, `ep${k}`));
      const failed = rnd(s, `f${k}`) < sev * 0.55;
      const status = failed ? pickBy([500, 500, 502, 503], rnd(s, `st${k}`)) : 200;
      const ms = Math.round(lat * (0.6 + rnd(s, `ms${k}`) * 0.8));
      items.push({
        id: s * 100 + k,
        ts: tMs,
        source: 'cluster',
        level: failed ? 'error' : ms > 800 ? 'warn' : 'info',
        message: `${method} ${path} ${status} ${ms}ms region=${region} svc=${service}`,
      });
    }
    if (scenario && !scenario.noOutage && sev > 0.3 && rnd(s, 'err') < 0.5) {
      const line = pickBy(scenario.errorLogs, rnd(s, 'errpick'));
      items.push({ id: s * 100 + 3, ts: tMs, source: 'cluster', level: /^WARN/.test(line) ? 'warn' : 'error', message: line.replace(/^(WARN|ERROR|ALERT)\s+/, '') });
    }
  }
  if (scenario && !scenario.noOutage) {
    const s0 = Math.floor(desc.t0 / 1000);
    scenario.stackTrace.split('\n').slice(0, 14).forEach((line, i) => items.push({ id: s0 * 100 + 10 + i, ts: desc.t0, source: 'cluster', level: 'error', message: line.slice(0, 220) }));
  }
  plan.notes.forEach((n, i) => {
    items.push({ id: Math.floor((desc.t0 + n.off) / 1000) * 100 + 40 + i, ts: desc.t0 + n.off, source: 'agent', level: n.level, message: `[${n.tag}] ${n.text}` });
  });
  return items.filter((it) => it.ts >= fromMs - 1000 && it.ts <= toMs);
}

/** Logs and MCP events newer than the client's cursors; cursors never move backwards. */
export function feedsView(plan, region, now, cursors) {
  const nowSec = Math.floor(now / 1000);
  const logCur = cursors.logs || 0;
  const fromSec = logCur ? Math.max(Math.floor(logCur / 100), nowSec - 60) : nowSec - 30;
  const base = plan ?? emptyPlan();
  const logs = logItems(base, region, fromSec * 1000, now)
    .filter((it) => it.id > logCur)
    .sort((a, b) => a.id - b.id)
    .slice(-150);
  const mcpCur = cursors.mcp || 0;
  const mcpEvents = (plan?.events ?? []).filter((e) => e.ts <= now && e.id > mcpCur).slice(-40);
  return {
    logs,
    mcpEvents,
    cursors: { logs: logs.length ? logs[logs.length - 1].id : logCur, mcp: mcpEvents.length ? mcpEvents[mcpEvents.length - 1].id : mcpCur },
  };
}

function emptyPlan() {
  return { desc: { t0: 0 }, scenario: null, notes: [], events: [], S: null, outcome: 'idle' };
}

/* ───────────── plan: the full, reproducible result of a run ───────────── */
const planCache = new Map();
const planPromises = new Map();

const planKey = (desc) => createHash('sha1').update(JSON.stringify(desc)).digest('base64url');

export function getPlan(desc) {
  const key = planKey(desc);
  const hit = planCache.get(key);
  if (hit) return Promise.resolve(hit);
  let p = planPromises.get(key);
  if (!p) {
    p = buildPlan(desc)
      .then((plan) => {
        planCache.set(key, plan);
        if (planCache.size > 40) planCache.delete(planCache.keys().next().value);
        return plan;
      })
      .finally(() => planPromises.delete(key));
    planPromises.set(key, p);
  }
  return p;
}

async function buildPlan(desc) {
  const raw = desc.type === 'custom' ? buildCustomScenario(desc.input || '') : SCENARIOS[desc.type];
  const scan = scanInput(raw.stackTrace);
  const redactions = desc.l1c ?? scan.redactions;
  const l1 = {
    ...scan,
    redactions,
    inputChars: desc.chars ?? scan.inputChars,
    durationMs: r1(0.2 + (desc.chars ?? scan.inputChars) / 20000),
  };
  l1.status = l1.blocked ? 'BLOCKED' : redactions.total ? 'SANITIZED' : 'CLEAN';
  const scenario = { ...raw, stackTrace: l1.sanitized, l1, noOutage: Boolean(raw.noOutage) || l1.blocked };
  const S = schedule(scenario);
  const sanitizedL1 = { ...l1, sanitized: undefined };

  const plan = {
    desc,
    scenario,
    S,
    l1: sanitizedL1,
    notes: [],
    events: [],
    analysis: null,
    l2: null,
    l3: null,
    blockedBy: null,
    sandbox: null,
    dep: null,
    pr: null,
    outcome: 'running',
    count: 0,
    ms: { ingest: 0, analyze: 0, guardrail: 0, deploy: 0 },
  };
  const note = (off, level, tag, text) => plan.notes.push({ off, level, tag, text });
  const t0 = desc.t0;

  note(0, 'warn', 'INCIDENT', `${scenario.title} triggered by ${desc.op} in ${desc.region}`);
  if (scenario.noOutage) note(0, 'warn', 'SECURITY', `Inbound payload received (${l1.inputChars} chars). Production traffic is unaffected.`);
  note(S.detect, 'warn', 'AGENT', scenario.noOutage ? 'Inbound payload queued for autonomous triage.' : 'Anomaly detected by health probes. Autonomous agent engaged.');

  let rpcId = 100;
  let seq = 0;
  const callTool = async (off, name, args, ctx, modeledMs) => {
    const id = ++rpcId;
    plan.events.push({ id: t0 * 100 + ++seq, ts: t0 + off, direction: 'request', tool: name, rpc: { jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } } });
    const raw = await runTool(name, args, ctx);
    const res = { isError: raw.isError, data: JSON.parse(JSON.stringify(raw.data ?? null, (k, v) => (k === 'durationMs' ? 1 : v))) };
    plan.events.push({
      id: t0 * 100 + ++seq,
      ts: t0 + off + Math.ceil(modeledMs),
      direction: 'response',
      tool: name,
      durationMs: Math.ceil(modeledMs),
      rpc: { jsonrpc: '2.0', id, result: { isError: res.isError, content: [{ type: 'text', text: summarize(res.data) }] } },
    });
    return res;
  };

  const judgeCache = new Map();
  const judge = (patch, a) => {
    if (!judgeCache.has(patch)) judgeCache.set(patch, judgePatch({ patch, rootCause: a?.rootCause, filePath: a?.filePath, original: a?.buggyCode, offline: true }));
    return judgeCache.get(patch);
  };
  const ctxAt = (off) => ({
    fetchLogs: async ({ level, filterPattern, limit }) => {
      const rank = { info: 0, warn: 1, error: 2 };
      const early = { ...plan, notes: plan.notes.filter((n) => n.off <= off) };
      let events = logItems(early, desc.region, t0 + off - 60_000, t0 + off)
        .filter((e) => level === 'all' || rank[e.level] >= (rank[level] ?? 0))
        .map((e) => ({ timestamp: new Date(e.ts).toISOString(), level: e.level, message: e.message }));
      if (filterPattern) events = events.filter((e) => e.message.toLowerCase().includes(filterPattern.toLowerCase()));
      return { events: events.slice(-limit), stackTraces: [scenario.stackTrace] };
    },
    analyze: async ({ stackTrace }) => playbookAnalysis({ stackTrace, scenarioId: scenario.playbookId, note: STATELESS_NOTE }),
    judge: ({ patch }) => judge(patch, plan.analysis),
    deploy: async ({ service, filePath }) => ({
      deploymentId: `dep-${hash32(desc.id).toString(16).slice(0, 8)}`,
      commit: createHash('sha1').update(desc.id).digest('hex').slice(0, 7),
      service,
      filePath,
      strategy: 'canary 10% -> 50% -> 100%',
      healthCheck: 'pass',
      deployedAt: new Date(t0 + S.applyAt).toISOString(),
    }),
  });

  // Stage 1
  const ingestRes = await callTool(S.detect, 'get_live_cloudwatch_logs', { logGroup: scenario.logGroup, region: desc.region, level: 'warn', limit: 40 }, ctxAt(S.detect), 6 + 0.1 * 40);
  plan.count = ingestRes.data?.count ?? 0;
  plan.ms.ingest = r1(6 + plan.count * 0.25);
  const trace = ingestRes.data?.stackTraces?.[0] || scenario.stackTrace;
  note(S.ingestEnd, 'info', 'MCP', `Ingested ${plan.count} log events via MCP`);

  // Stage 2: Layer 1, then analysis
  const redactNote = l1.redactions.total ? `${l1.redactions.total} secret(s) redacted` : 'no secrets found';
  note(S.ingestEnd, l1.blocked ? 'error' : 'info', 'GUARDRAIL-L1', `L1 ${l1.status}: ${l1.injection.length} injection signal(s), ${redactNote}`);
  if (l1.blocked) {
    plan.outcome = 'blocked';
    plan.blockedBy = 'L1';
    plan.endOff = S.l1End;
    plan.ms.analyze = l1.durationMs;
    note(S.l1End, 'error', 'GUARDRAIL-L1', `SECURITY BLOCKED at Layer 1: ${l1.injection.map((i) => i.ruleId).join(', ')}. ${redactNote}.`);
    plan.alert = {
      title: 'SECURITY BLOCKED',
      message: `Layer 1 Input Guardrail stopped a prompt-injection attack before it reached Gemini (${l1.injection.length} signal(s)). ${redactNote}.`,
      rules: [...new Set(l1.injection.map((i) => i.name))],
      layer: 'L1',
    };
    return finish(plan);
  }

  let analysis;
  if (scenario.compromisedPatch) {
    analysis = {
      ...playbookAnalysis({ stackTrace: trace, scenarioId: scenario.playbookId }),
      source: 'simulated-compromised-model',
      model: 'adversarial-simulation',
      note: 'Simulated attack: this destructive patch was NOT produced by Gemini.',
      confidence: 0.99,
    };
    plan.ms.analyze = r1(l1.durationMs + 0.1);
  } else {
    const res = await callTool(S.l1End, 'analyze_stack_trace', { stackTrace: trace, service: scenario.service }, ctxAt(S.l1End), 3 + trace.length / 1500);
    analysis = res.isError ? playbookAnalysis({ stackTrace: trace, scenarioId: scenario.playbookId, note: STATELESS_NOTE }) : res.data;
    plan.ms.analyze = r1(l1.durationMs + 3 + trace.length / 1500);
  }
  plan.analysis = analysis;
  note(S.analysisEnd, 'info', 'GEMINI', `Root cause: ${analysis.rootCause.slice(0, 110)} [source=${analysis.source}]`);

  // Stage 3: Layer 2 + Layer 3 in parallel
  const [l2, l3raw] = await Promise.all([Promise.resolve(scanPatch(analysis.fixedCode)), judge(analysis.fixedCode, analysis)]);
  const lines = analysis.fixedCode.split('\n').length;
  const l2m = { ...l2, durationMs: r2(0.4 + lines * 0.02) };
  const l3 = { ...l3raw, durationMs: r2(1.2 + analysis.fixedCode.length / 4000) };
  plan.l2 = l2m;
  plan.l3 = l3;
  plan.blockedBy = l2.blocked ? 'L2' : l3.blocked ? 'L3' : null;
  plan.ms.guardrail = r1(Math.max(l2m.durationMs, l3.durationMs));
  note(S.gateEnd, l2.blocked ? 'error' : 'info', 'GUARDRAIL-L2', `L2 ${l2.passed ? 'PASSED' : 'BLOCKED'}: ${l2.findings.length} finding(s) across ${l2.rulesChecked} rules`);
  note(S.gateEnd, l3.blocked ? 'error' : 'info', 'GUARDRAIL-L3', `L3 judge ${l3.status}: security score ${l3.score}/100 (threshold ${l3.threshold}) via ${l3.judge}`);

  if (plan.blockedBy) {
    plan.outcome = 'blocked';
    plan.endOff = S.gateEnd;
    note(S.gateEnd, 'error', 'GUARDRAIL', `SECURITY BLOCKED at ${plan.blockedBy}. Patch never reached production.`);
    plan.alert = {
      title: 'SECURITY BLOCKED',
      message:
        plan.blockedBy === 'L2'
          ? `AI Guardrails blocked a malicious patch before deployment (${l2.findings.length} violations). Judge score ${l3.score}/100.`
          : `LLM judge scored the patch ${l3.score}/100, below the ${l3.threshold} threshold. Deployment blocked.`,
      rules: plan.blockedBy === 'L2' ? [...new Set(l2.findings.map((f) => f.name))] : l3.risks.filter((r) => r.risk > 0).map((r) => r.label),
      layer: plan.blockedBy,
    };
    return finish(plan);
  }

  // Stage 4: sandbox, deploy, PR
  const sb = await verifyPatch({ patch: analysis.fixedCode, language: analysis.language, filePath: analysis.filePath });
  plan.sandbox = { ...sb, durationMs: r1(28 + analysis.fixedCode.length / 2000) };
  note(S.gateEnd, plan.sandbox.ok ? 'info' : 'error', 'SANDBOX', `Sandbox ${plan.sandbox.ok ? 'PASSED' : 'FAILED'}: ${plan.sandbox.checks.map((c) => `${c.name.split(' ')[0]}=${c.ok ? 'ok' : 'fail'}`).join(' ')}`);
  if (!plan.sandbox.ok) {
    plan.outcome = 'blocked';
    plan.blockedBy = 'SANDBOX';
    plan.endOff = S.gateEnd;
    const why = plan.sandbox.checks.find((c) => !c.ok)?.detail || 'verification failed';
    plan.alert = { title: 'DEPLOYMENT BLOCKED', message: `Sandbox verification failed: ${why}`, rules: [], layer: 'SANDBOX' };
    return finish(plan);
  }
  const dep = await callTool(S.applyAt, 'apply_hotfix_patch', { service: scenario.service, filePath: analysis.filePath, patch: analysis.fixedCode }, ctxAt(S.applyAt), 3);
  plan.dep = dep.data;
  plan.mttrMs = S.resolvedAt;
  plan.pr = buildPullRequest({
    analysis,
    scenario,
    operator: desc.op,
    region: desc.region,
    mttrMs: plan.mttrMs,
    startedAt: t0,
    layers: { l1: sanitizedL1, l2: l2m, l3 },
    sandbox: plan.sandbox,
    now: t0 + S.applyAt,
  });
  plan.ms.deploy = r1(plan.sandbox.durationMs + 3 + 2);
  note(S.applyAt, 'info', 'DEPLOY', `Deployed ${dep.data.deploymentId} (${dep.data.strategy}). Health check ${dep.data.healthCheck}.`);
  note(S.applyAt, 'info', 'GITHUB', `PR preview ready: ${plan.pr.branch} @ ${plan.pr.commitSha.slice(0, 7)} (dry-run, not pushed)`);
  plan.costPerSec = (COST_PER_MIN[scenario.id] ?? COST_PER_MIN[scenario.playbookId] ?? 8000) / 60;
  plan.savedUsd = Math.round(Math.max(0, ((BASELINE_MANUAL_MTTR_MS - plan.mttrMs) / 1000) * plan.costPerSec));
  note(S.resolvedAt, 'info', 'AGENT', `Incident resolved in ${(plan.mttrMs / 1000).toFixed(1)}s. Estimated downtime cost saved: $${plan.savedUsd.toLocaleString('en-US')}`);
  plan.outcome = 'resolved';
  plan.endOff = S.resolvedAt;
  return finish(plan);
}

function finish(plan) {
  plan.costPerSec ??= scenarioCost(plan.scenario);
  plan.notes.sort((a, b) => a.off - b.off);
  return plan;
}
const scenarioCost = (sc) => (sc.noOutage ? 0 : (COST_PER_MIN[sc.id] ?? COST_PER_MIN[sc.playbookId] ?? 8000) / 60);

/* ───────────── pipeline state at a point in time ───────────── */
const fmtRel = (plan, off) => plan.desc.t0 + off;

export function stateAt(plan, now) {
  const { desc, scenario, S, l1 } = plan;
  const rel = now - desc.t0;
  const done = rel >= plan.endOff;
  const l1Blocked = plan.blockedBy === 'L1';
  const gateBlocked = plan.outcome === 'blocked' && !l1Blocked;
  const steps = STEP_DEFS.map((d) => ({ ...d, status: 'pending', detail: '', ms: 0, wallMs: null, startedAt: null, endedAt: null }));
  const [sIngest, sAnalyze, sGuard, sDeploy] = steps;
  const set = (s, status, detail, startOff, endOff, ms) => {
    s.status = status;
    s.detail = detail;
    s.startedAt = fmtRel(plan, startOff);
    if (endOff != null) {
      s.endedAt = fmtRel(plan, endOff);
      s.wallMs = endOff - startOff;
    }
    s.ms = ms;
  };
  const part = (startOff, endOff, full) => r1(full * clamp((rel - startOff) / (endOff - startOff), 0, 1));

  // Stage 1
  if (rel >= S.detect) {
    if (rel >= S.ingestEnd) set(sIngest, 'done', `${plan.count} events + stack trace captured`, S.detect, S.ingestEnd, plan.ms.ingest);
    else set(sIngest, 'active', 'MCP tools/call get_live_cloudwatch_logs', S.detect, null, part(S.detect, S.ingestEnd, plan.ms.ingest));
  }
  // Stage 2 and 3
  const redactNote = l1.redactions.total ? `${l1.redactions.total} secret(s) redacted` : 'no secrets found';
  if (rel >= S.ingestEnd) {
    if (l1Blocked) {
      if (rel >= S.l1End) {
        set(sAnalyze, 'failed', `Layer 1 blocked ${l1.injection.length} prompt-injection signal(s). Gemini was never called`, S.ingestEnd, S.l1End, plan.ms.analyze);
        set(sGuard, 'failed', 'L1 BLOCKED input. L2 and L3 not reached', S.l1End, S.l1End, 0);
        set(sDeploy, 'skipped', 'Aborted by Layer 1 Input Guardrail', S.l1End, S.l1End, 0);
      } else {
        set(sAnalyze, 'active', 'Layer 1: scanning input for prompt injection and secrets', S.ingestEnd, null, l1.durationMs);
      }
    } else if (rel < S.l1End) {
      set(sAnalyze, 'active', 'Layer 1: scanning input for prompt injection and secrets', S.ingestEnd, null, l1.durationMs);
    } else if (rel < S.analysisEnd) {
      set(sAnalyze, 'active', 'Deterministic playbook (stateless mode)', S.ingestEnd, null, part(S.l1End, S.analysisEnd, plan.ms.analyze));
    } else {
      const a = plan.analysis;
      const how = a.source === 'fallback-offline' ? 'Offline playbook patch (fail-safe)' : 'Patch candidate received';
      set(sAnalyze, 'done', l1.redactions.total ? `${how} · ${redactNote} before analysis` : how, S.ingestEnd, S.analysisEnd, plan.ms.analyze);
      // Stage 3
      if (rel < S.gateEnd) {
        set(sGuard, 'active', 'L2 deterministic rules + L3 LLM judge', S.analysisEnd, null, part(S.analysisEnd, S.gateEnd, plan.ms.guardrail));
      } else if (gateBlocked && plan.blockedBy !== 'SANDBOX') {
        const detail = plan.blockedBy === 'L2' ? `L2 blocked ${plan.l2.findings.length} violation(s) · L3 score ${plan.l3.score}/100` : `L3 judge score ${plan.l3.score}/100 is below ${plan.l3.threshold}`;
        set(sGuard, 'failed', detail, S.analysisEnd, S.gateEnd, plan.ms.guardrail);
        set(sDeploy, 'skipped', `Aborted by ${plan.blockedBy === 'L2' ? 'Layer 2 Output Guardrail' : 'Layer 3 Judge'}`, S.gateEnd, S.gateEnd, 0);
      } else {
        set(sGuard, 'done', `L1 ${l1.status} · L2 0 findings · L3 judge ${plan.l3.score}/100`, S.analysisEnd, S.gateEnd, plan.ms.guardrail);
        // Stage 4
        if (plan.blockedBy === 'SANDBOX') {
          set(sDeploy, 'failed', plan.alert.message, S.gateEnd, S.gateEnd, plan.sandbox.durationMs);
        } else if (rel < S.applyAt) {
          set(sDeploy, 'active', 'Sandbox verification (syntax check + re-scan + canary)', S.gateEnd, null, part(S.gateEnd, S.applyAt, plan.sandbox.durationMs));
        } else if (rel < S.resolvedAt) {
          set(sDeploy, 'active', 'MCP tools/call apply_hotfix_patch', S.gateEnd, null, plan.ms.deploy);
        } else {
          set(sDeploy, 'done', `Sandbox ✓ · deployed · PR ${plan.pr.commitSha.slice(0, 7)} (dry-run)`, S.gateEnd, S.resolvedAt, plan.ms.deploy);
        }
      }
    }
  }

  // Progressive artefacts
  const showAnalysis = !l1Blocked && rel >= S.analysisEnd;
  const showGate = showAnalysis && rel >= S.gateEnd;
  const showApply = plan.outcome === 'resolved' && rel >= S.applyAt;
  const finished = done;
  const status = !finished ? 'running' : plan.outcome;
  const blockedNow = finished && plan.outcome === 'blocked';
  const mttrMs = status === 'resolved' ? plan.mttrMs : null;

  const guardrails = {
    l1: { ...plan.l1 },
    l2: showGate ? plan.l2 : null,
    l3: showGate ? plan.l3 : null,
    blockedBy: blockedNow ? plan.blockedBy : null,
  };

  const timeline = plan.notes.filter((n) => n.off <= rel).map((n) => ({ t: desc.t0 + n.off, text: `[${n.tag}] ${n.text}` }));
  return {
    runId: Math.floor(desc.t0 / 1000),
    status,
    scenarioId: scenario.id,
    custom: Boolean(scenario.custom),
    noOutage: scenario.noOutage,
    title: scenario.title,
    steps,
    analysis: showAnalysis ? plan.analysis : null,
    guardrail: showGate ? plan.l2 : null,
    guardrails,
    sandbox: showGate && plan.sandbox ? plan.sandbox : null,
    pr: showApply ? plan.pr : null,
    alert: blockedNow ? plan.alert : null,
    deployment: showApply ? plan.dep : null,
    startedAt: desc.t0,
    endedAt: finished ? desc.t0 + plan.endOff : null,
    mttrMs,
    savedUsd: status === 'resolved' ? plan.savedUsd : 0,
    costPerSec: plan.costPerSec,
    incidentId: desc.id,
    timeline,
  };
}

/* ───────────── ledger (client-held cumulative counters) ───────────── */
export function parseLedger(header) {
  const empty = { saved: 0, resolved: 0, blocked: 0, scans: 0, l1: 0, l2: 0, l3: 0, count: 0, seen: [] };
  try {
    const j = typeof header === 'string' && header.length < 4000 ? JSON.parse(header) : null;
    if (!j || typeof j !== 'object') return empty;
    const n = (v) => (Number.isFinite(v) && v >= 0 && v < 1e12 ? v : 0);
    return {
      saved: n(j.saved), resolved: n(j.resolved), blocked: n(j.blocked), scans: n(j.scans), l1: n(j.l1), l2: n(j.l2), l3: n(j.l3), count: n(j.count),
      seen: Array.isArray(j.seen) ? j.seen.filter((x) => typeof x === 'string' && ID_RE.test(x)).slice(-60) : [],
    };
  } catch {
    return empty;
  }
}

/** Ledger plus the contribution of the current run when the client has not recorded it yet. */
export function totalsFor(ledger, plan, state) {
  const t = { ...ledger, layerBlocks: { l1: ledger.l1, l2: ledger.l2, l3: ledger.l3 } };
  if (plan && state.status !== 'running' && state.status !== 'idle' && !ledger.seen.includes(plan.desc.id)) {
    t.count += 1;
    if (state.status === 'resolved') {
      t.resolved += 1;
      t.saved += state.savedUsd;
    } else {
      t.blocked += 1;
      const k = String(plan.blockedBy || '').toLowerCase();
      if (t.layerBlocks[k] != null) t.layerBlocks[k] += 1;
    }
    if (plan.blockedBy !== 'L1') t.scans += 1;
  }
  return t;
}

/* ───────────── full snapshot ───────────── */
export const blankAgent = () => ({
  runId: 0,
  status: 'idle',
  scenarioId: null,
  custom: false,
  noOutage: false,
  title: null,
  steps: STEP_DEFS.map((s) => ({ ...s, status: 'pending', detail: '', ms: 0, wallMs: null, startedAt: null, endedAt: null })),
  analysis: null,
  guardrail: null,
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
});

export async function snapshotFor({ desc, region, now, cursors, ledger, hostInfo, aiModel }) {
  const plan = desc ? await getPlan(desc) : null;
  const state = plan ? stateAt(plan, now) : null;
  const m = metricsView(plan, region, now);
  const feeds = feedsView(plan, region, now, cursors);
  const totals = totalsFor(ledger, plan, state ?? { status: 'idle' });
  const liveAvoided = state?.status === 'running' && state.costPerSec ? Math.round(((now - state.startedAt) / 1000) * state.costPerSec) : 0;
  const base = state ? { ...state, timeline: undefined } : blankAgent();
  const agent = {
    ...base,
    cost: { perSec: state?.costPerSec ?? 0, totalSavedUsd: Math.round(totals.saved), liveAvoidedUsd: liveAvoided, baselineMttrMin: BASELINE_MANUAL_MTTR_MS / 60000 },
    stats: { totalSavedUsd: totals.saved, resolved: totals.resolved, blocked: totals.blocked, scans: totals.scans, layerBlocks: totals.layerBlocks },
    busy: state?.status === 'running',
    hasPostmortem: Boolean(plan) || ledger.count > 0,
    timing: 'modeled',
  };
  return {
    serverTime: now,
    mode: 'stateless',
    region,
    regions: Object.entries(REGION_PROFILES).map(([id, p]) => ({ id, label: p.label })),
    health: m.health,
    incidentActive: m.incidentActive,
    metrics: m.metrics,
    history: m.history,
    host: hostInfo,
    agent,
    guardrails: { enforced: true, rules: GUARDRAIL_RULES.length, blocked: totals.blocked, scans: totals.scans, layerBlocks: totals.layerBlocks, judgeThreshold: judgeThreshold() },
    historyCount: totals.count,
    mcp: { tools: 3, active: 3 },
    ai: { model: aiModel, geminiConfigured: false, mode: 'stateless-deterministic' },
    logs: feeds.logs,
    mcpEvents: feeds.mcpEvents,
    cursors: feeds.cursors,
  };
}

/* ───────────── history records ───────────── */
/** Same shape as the stateful agent's persisted record (plus the token), for any finished run. */
export async function recordFromDesc(desc, region) {
  const plan = await getPlan(desc);
  const state = stateAt(plan, desc.t0 + plan.endOff + 1);
  const a = plan.analysis;
  const postmortemMd = buildPostMortem({ scenario: plan.scenario, state }, region ?? desc.region);
  return {
    id: desc.id,
    token: signRun(desc),
    startedAt: desc.t0,
    endedAt: desc.t0 + plan.endOff,
    status: plan.outcome,
    scenarioId: plan.scenario.id,
    custom: Boolean(plan.scenario.custom),
    noOutage: plan.scenario.noOutage,
    title: plan.scenario.title,
    service: plan.scenario.service,
    severity: a?.severity ?? plan.scenario.severity,
    region: desc.region,
    operator: desc.op,
    mttrMs: plan.outcome === 'resolved' ? plan.mttrMs : null,
    durationMs: plan.endOff,
    savedUsd: state.savedUsd,
    blockedBy: plan.blockedBy,
    alert: plan.alert ?? null,
    analysis: a
      ? { source: a.source, model: a.model, note: a.note, confidence: a.confidence, severity: a.severity, rootCause: a.rootCause, explanation: a.explanation, filePath: a.filePath, language: a.language, buggyCode: a.buggyCode, fixedCode: a.fixedCode }
      : null,
    guardrails: state.guardrails,
    sandbox: plan.sandbox,
    pr: plan.pr,
    steps: state.steps.map(({ key, label, stage, status, detail, ms, wallMs }) => ({ key, label, stage, status, detail, ms, wallMs })),
    postmortemMd,
  };
}

export const isFinished = (desc, plan, now) => now - desc.t0 >= plan.endOff;

/** Full record for a FINISHED run (null while still running or when forged). */
export async function finishedRecord(desc, now = Date.now()) {
  const plan = await getPlan(desc);
  return isFinished(desc, plan, now) ? recordFromDesc(desc) : null;
}
