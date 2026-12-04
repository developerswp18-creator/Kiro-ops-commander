import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import os from 'node:os';

import { Ring } from './ring.js';
import { Cluster, REGION_PROFILES } from './cluster.js';
import { Agent, BASELINE_MANUAL_MTTR_MS } from './agent.js';
import { IncidentStore } from './incidentStore.js';
import { judgeThreshold } from './core/judge.js';
import { GEMINI_MODEL } from './core/gemini.js';
import { INCIDENT_TYPES, CUSTOM_INPUT_MIN, CUSTOM_INPUT_MAX } from './core/scenarios.js';
import { GUARDRAIL_RULES } from './core/guardrails.js';
import { buildPostMortem } from './postmortem.js';
import { isStateless, verifyRun, finishedRecord } from './stateless.js';
import { registerStateless, collectHistory } from './statelessRoutes.js';
import { OPERATORS, issueToken, requireAuth, validateCredentials, userFromEmail } from './auth.js';

const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const intParam = (v) => {
  const n = Number.parseInt(String(v ?? '0'), 10);
  return Number.isFinite(n) && n >= 0 ? n : 0;
};

export function createRuntime() {
  const logs = new Ring(500);
  const mcpEvents = new Ring(200);
  const cluster = new Cluster({ log: (e) => logs.push({ ts: Date.now(), ...e }) });
  const store = new IncidentStore();
  const agent = new Agent({ cluster, logs, mcpEvents, store });
  return { logs, mcpEvents, cluster, agent, store };
}

export function createApp(rt = createRuntime()) {
  const { logs, mcpEvents, cluster, agent, store } = rt;
  const stateless = isStateless();
  const app = express();
  app.disable('x-powered-by');
  // Behind Vercel's edge the client IP arrives via X-Forwarded-For; trust exactly one hop so rate limiting keys on the real client.
  app.set('trust proxy', process.env.VERCEL ? 1 : 'loopback');

  const allowed = (process.env.CORS_ORIGINS || 'http://localhost:5173,http://127.0.0.1:5173')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  app.use(helmet());
  app.use(
    cors({
      origin: (origin, cb) => cb(null, !origin || allowed.includes(origin)),
      methods: ['GET', 'POST'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Kiro-Run', 'X-Kiro-Region', 'X-Kiro-Ledger'],
      maxAge: 600,
    }),
  );
  app.use(express.json({ limit: '32kb' }));

  const limitMsg = (message) => ({ error: 'rate_limited', message });
  app.use('/api', rateLimit({ windowMs: 60_000, limit: 600, standardHeaders: 'draft-7', legacyHeaders: false, message: limitMsg('Too many requests. Slow down.') }));
  const authLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 100, standardHeaders: 'draft-7', legacyHeaders: false, message: limitMsg('Too many auth attempts.') });
  const actionLimiter = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false, message: limitMsg('Too many actions. Wait a moment.') });

  // Real HTTP request log (the dashboard polls /snapshot every second, so skip that one)
  app.use((req, res, next) => {
    const started = Date.now();
    res.on('finish', () => {
      if (req.path === '/api/snapshot') return;
      logs.push({
        ts: Date.now(),
        source: 'http',
        level: res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
        message: `${req.method} ${req.originalUrl.split('?')[0]} ${res.statusCode} ${Date.now() - started}ms`,
      });
    });
    next();
  });

  // ---- public ----
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, uptimeSec: Math.round(process.uptime()), geminiConfigured: geminiConfigured(), model: GEMINI_MODEL });
  });

  app.post('/api/auth/demo', authLimiter, (req, res) => {
    const op = OPERATORS[req.body?.operator] ?? OPERATORS['lead-sre'];
    res.json(issueToken(op));
  });

  app.post('/api/auth/login', authLimiter, (req, res) => {
    const v = validateCredentials(req.body);
    if (!v.ok) return res.status(400).json({ error: 'invalid_input', message: v.message });
    res.json(issueToken(userFromEmail(v.value.email)));
  });

  app.post('/api/auth/signup', authLimiter, (req, res) => {
    const v = validateCredentials(req.body, { signup: true });
    if (!v.ok) return res.status(400).json({ error: 'invalid_input', message: v.message });
    res.status(201).json(issueToken(userFromEmail(v.value.email, v.value.name)));
  });

  // ---- protected ----
  app.use('/api', requireAuth);

  app.get('/api/auth/me', (req, res) => res.json({ user: req.user }));
  app.get('/api/operators', (_req, res) => res.json({ operators: Object.values(OPERATORS) }));

  // Serverless: every instance rebuilds the run from the client's signed token (see stateless.js). These handlers
  // are registered first, so they shadow the in-memory ones below.
  if (stateless) registerStateless(app, { cluster, actionLimiter, asyncHandler, aiModel: GEMINI_MODEL });

  app.get('/api/mcp/tools', (_req, res) => res.json({ tools: agent.bridge.tools(), guardrailRules: GUARDRAIL_RULES }));

  app.get('/api/snapshot', (req, res) => {
    const logCursor = intParam(req.query.logs);
    const mcpCursor = intParam(req.query.mcp);
    const view = agent.view();
    res.json({
      serverTime: Date.now(),
      region: cluster.region,
      regions: Object.entries(REGION_PROFILES).map(([id, p]) => ({ id, label: p.label })),
      health: cluster.health,
      incidentActive: cluster.severity > 0.05,
      metrics: Object.fromEntries(Object.entries(cluster.metrics).map(([k, v]) => [k, Math.round(v * 100) / 100])),
      history: cluster.history,
      host: cluster.hostInfo(),
      agent: view,
      guardrails: {
        enforced: true,
        rules: GUARDRAIL_RULES.length,
        blocked: agent.stats.blocked,
        scans: agent.stats.scans,
        layerBlocks: agent.stats.layerBlocks,
        judgeThreshold: judgeThreshold(),
      },
      historyCount: store.count(),
      mcp: { tools: 3, active: 3 },
      ai: { model: GEMINI_MODEL, geminiConfigured: geminiConfigured() },
      logs: logs.since(logCursor, 150),
      mcpEvents: mcpEvents.since(mcpCursor, 40),
      cursors: { logs: logs.lastId, mcp: mcpEvents.lastId },
    });
  });

  app.post('/api/region', actionLimiter, (req, res) => {
    const region = req.body?.region;
    if (typeof region !== 'string' || !cluster.setRegion(region)) {
      return res.status(400).json({ error: 'invalid_input', message: `region must be one of: ${Object.keys(REGION_PROFILES).join(', ')}` });
    }
    logs.push({ ts: Date.now(), source: 'agent', level: 'info', message: `[AGENT] Region switched to ${region} by ${req.user.name}` });
    res.json({ region });
  });

  app.post('/api/incidents', actionLimiter, (req, res) => {
    const type = req.body?.type;
    if (typeof type !== 'string' || !INCIDENT_TYPES.includes(type)) {
      return res.status(400).json({ error: 'invalid_input', message: `type must be one of: ${INCIDENT_TYPES.join(', ')}` });
    }
    const r = agent.trigger(type, req.user.name);
    if (!r.ok) return res.status(409).json({ error: 'busy', message: r.reason });
    res.status(202).json({ accepted: true, runId: r.runId, type });
  });

  // Custom stack trace / error log / buggy code -> Gemini + MCP pipeline
  app.post('/api/incident', actionLimiter, (req, res) => {
    const input = typeof req.body?.input === 'string' ? req.body.input.trim() : '';
    // eslint-disable-next-line no-control-regex
    const clean = input.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
    if (clean.length < CUSTOM_INPUT_MIN || clean.length > CUSTOM_INPUT_MAX) {
      return res.status(400).json({
        error: 'invalid_input',
        message: `Paste between ${CUSTOM_INPUT_MIN} and ${CUSTOM_INPUT_MAX} characters of error log, stack trace or code.`,
      });
    }
    const r = agent.triggerCustom(clean, req.user.name);
    if (!r.ok) return res.status(409).json({ error: 'busy', message: r.reason });
    res.status(202).json({ accepted: true, runId: r.runId, type: 'custom' });
  });

  // Live tool tester for the "Hackathon Engineering Metrics" tab (also appears in the MCP inspector)
  app.post('/api/mcp/call', actionLimiter, asyncHandler(async (req, res) => {
    const name = req.body?.name;
    const args = req.body?.args ?? {};
    const known = agent.bridge.tools().map((t) => t.name);
    if (typeof name !== 'string' || !known.includes(name)) {
      return res.status(400).json({ error: 'invalid_input', message: `name must be one of: ${known.join(', ')}` });
    }
    if (typeof args !== 'object' || Array.isArray(args) || args === null) {
      return res.status(400).json({ error: 'invalid_input', message: 'args must be an object.' });
    }
    const started = Date.now();
    const result = await agent.bridge.callTool(name, args);
    res.json({ tool: name, isError: result.isError, durationMs: Date.now() - started, data: result.data });
  }));

  app.get('/api/hackathon', (_req, res) => {
    const credits = Number(process.env.KIRO_CREDITS_USED);
    res.json({
      kiroCreditsUsed: Number.isFinite(credits) && credits > 0 ? credits : 10.49,
      guardrailRules: GUARDRAIL_RULES.length,
      mcpTools: agent.bridge.tools().length,
      stats: agent.stats,
      mcpMessages: mcpEvents.lastId,
      geminiConfigured: geminiConfigured(),
    });
  });

  app.post('/api/reset', actionLimiter, (_req, res) => {
    agent.reset();
    res.json({ ok: true });
  });

  app.get('/api/postmortem', (_req, res) => {
    const md = agent.lastIncident?.record?.postmortemMd ?? buildPostMortem(agent.lastIncident, cluster.region) ?? store.latest()?.postmortemMd ?? null;
    if (!md) return res.status(404).json({ error: 'not_found', message: 'No completed incident yet. Trigger one first.' });
    res.type('text/markdown').set('Content-Disposition', 'attachment; filename="kiro-ops-postmortem.md"').send(md);
  });

  // ---- persistent incident history & MTTR analytics ----
  const ID_RE = /^INC-[A-Z0-9]{1,16}$/;
  app.get('/api/history', (_req, res) => {
    res.json({ incidents: store.list(), analytics: store.analytics(BASELINE_MANUAL_MTTR_MS) });
  });
  // Body: { tokens: string[] } (run tokens the browser remembers). Only used in stateless mode; always safe to call.
  app.post('/api/history/query', asyncHandler(async (req, res) => {
    const tokens = Array.isArray(req.body?.tokens) ? req.body.tokens.filter((t) => typeof t === 'string') : [];
    res.json(stateless ? await collectHistory(store, tokens) : { incidents: store.list(), analytics: store.analytics(BASELINE_MANUAL_MTTR_MS) });
  }));
  // Stateless: an instance that never saw the run rebuilds it from the signed token (?token=...).
  const findRecord = async (req) => {
    if (!ID_RE.test(req.params.id)) return null;
    const stored = store.get(req.params.id);
    if (stored) return stored;
    if (!stateless) return null;
    const desc = verifyRun(req.query.token);
    return desc && desc.id === req.params.id ? finishedRecord(desc) : null;
  };
  app.get('/api/history/:id', asyncHandler(async (req, res) => {
    const rec = await findRecord(req);
    if (!rec) return res.status(404).json({ error: 'not_found', message: 'Incident not found.' });
    const { postmortemMd, ...rest } = rec; // eslint-disable-line no-unused-vars
    return res.json({ incident: rest });
  }));
  app.get('/api/history/:id/postmortem', asyncHandler(async (req, res) => {
    const rec = await findRecord(req);
    if (!rec?.postmortemMd) return res.status(404).json({ error: 'not_found', message: 'Incident not found.' });
    return res.type('text/markdown').set('Content-Disposition', `attachment; filename="kiro-ops-${rec.id}.md"`).send(rec.postmortemMd);
  }));
  app.post('/api/history/clear', actionLimiter, asyncHandler(async (req, res) => {
    await store.clear();
    agent.stats.totalSavedUsd = 0;
    agent.stats.resolved = 0;
    agent.stats.blocked = 0;
    agent.stats.layerBlocks = { l1: 0, l2: 0, l3: 0 };
    agent.lastIncident = null;
    logs.push({ ts: Date.now(), source: 'agent', level: 'warn', message: `[AGENT] Incident history cleared by ${req.user.name}` });
    res.json({ ok: true });
  }));

  app.use('/api', (_req, res) => res.status(404).json({ error: 'not_found', message: 'Unknown API route.' }));

  // ---- global error handler (always JSON, never throws) ----
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    const status = err?.type === 'entity.parse.failed' ? 400 : err?.type === 'entity.too.large' ? 413 : Number(err?.status) || 500;
    if (status >= 500) console.error('[server] unhandled route error:', err);
    if (res.headersSent) return;
    res.status(status).json({
      error: status === 400 ? 'bad_request' : status === 413 ? 'payload_too_large' : 'internal_error',
      message: status >= 500 ? 'Internal server error. The incident console is still running.' : 'Malformed request.',
    });
  });

  // ---- simulation loop (stateful mode only; stateless mode derives metrics from the clock) ----
  const timer = stateless ? null : setInterval(() => {
    try {
      cluster.tick();
    } catch (err) {
      console.error('[server] tick failed:', err);
    }
  }, 1000);
  cluster.tick();
  logs.push({ ts: Date.now(), source: 'agent', level: 'info', message: `[AGENT] Kiro-Ops online on ${os.hostname()}. Gemini ${geminiConfigured() ? 'configured' : 'offline mode (fail-safe playbook)'}.` });

  app.locals.stop = () => timer && clearInterval(timer);
  app.locals.store = store;
  return app;
}

function geminiConfigured() {
  const k = (process.env.GEMINI_API_KEY || '').trim();
  return Boolean(k) && k !== 'your_gemini_api_key_here';
}
