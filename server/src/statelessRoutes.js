/**
 * Route overrides for stateless deterministic mode. Registered before the stateful routes, so on Vercel these
 * handlers answer first; locally (stateful) none of this runs.
 */
import { INCIDENT_TYPES, CUSTOM_INPUT_MIN, CUSTOM_INPUT_MAX } from './core/scenarios.js';
import { REGION_PROFILES } from './cluster.js';
import { GUARDRAIL_RULES } from './core/guardrails.js';
import { BASELINE_MANUAL_MTTR_MS } from './agent.js';
import { computeAnalytics, summarize } from './incidentStore.js';
import { getPlan, isFinished, newRunDesc, parseLedger, recordFromDesc, signRun, snapshotFor, verifyRun } from './stateless.js';

const num = (v) => {
  const n = Number.parseInt(String(v ?? '0'), 10);
  return Number.isFinite(n) && n >= 0 ? n : 0;
};
const regionOf = (req) => {
  const r = req.get('x-kiro-region');
  return r && REGION_PROFILES[r] ? r : 'ap-south-1';
};
const ctxOf = (req) => ({ desc: verifyRun(req.get('x-kiro-run')), region: regionOf(req), ledger: parseLedger(req.get('x-kiro-ledger')) });

/** Union of the /tmp store and every finished run rebuilt from the tokens the browser remembers. */
export async function collectHistory(store, tokens = []) {
  const byId = new Map(store.records.map((r) => [r.id, r]));
  const now = Date.now();
  for (const token of tokens.slice(0, 12)) {
    const desc = verifyRun(token);
    if (!desc || byId.has(desc.id)) continue;
    const plan = await getPlan(desc);
    if (!isFinished(desc, plan, now)) continue;
    const rec = await recordFromDesc(desc);
    byId.set(rec.id, rec);
    store.add(rec); // cache in /tmp so this instance can serve it without recomputing
  }
  const all = [...byId.values()].sort((a, b) => (a.endedAt ?? 0) - (b.endedAt ?? 0));
  return { incidents: [...all].reverse().map(summarize), analytics: computeAnalytics(all, BASELINE_MANUAL_MTTR_MS) };
}

export function registerStateless(app, { cluster, actionLimiter, asyncHandler, aiModel }) {
  app.get('/api/snapshot', asyncHandler(async (req, res) => {
    const { desc, region, ledger } = ctxOf(req);
    res.json(await snapshotFor({
      desc, region, ledger, now: Date.now(), cursors: { logs: num(req.query.logs), mcp: num(req.query.mcp) }, hostInfo: cluster.hostInfo(), aiModel,
    }));
  }));

  const start = async (req, res, make) => {
    const { desc: current, region } = ctxOf(req);
    if (current) {
      const plan = await getPlan(current);
      if (!isFinished(current, plan, Date.now())) return res.status(409).json({ error: 'busy', message: 'An incident is already being handled. Wait for the agent or reset the console.' });
    }
    const desc = newRunDesc({ ...make, region, op: req.user.name });
    await getPlan(desc); // build (and cache) the run now so the very next poll is instant on this instance
    return res.status(202).json({ accepted: true, runId: Math.floor(desc.t0 / 1000), type: make.type, token: signRun(desc) });
  };

  app.post('/api/incidents', actionLimiter, asyncHandler(async (req, res) => {
    const type = req.body?.type;
    if (typeof type !== 'string' || !INCIDENT_TYPES.includes(type)) {
      return res.status(400).json({ error: 'invalid_input', message: `type must be one of: ${INCIDENT_TYPES.join(', ')}` });
    }
    return start(req, res, { type });
  }));

  app.post('/api/incident', actionLimiter, asyncHandler(async (req, res) => {
    const input = typeof req.body?.input === 'string' ? req.body.input.trim() : '';
    // eslint-disable-next-line no-control-regex
    const clean = input.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
    if (clean.length < CUSTOM_INPUT_MIN || clean.length > CUSTOM_INPUT_MAX) {
      return res.status(400).json({ error: 'invalid_input', message: `Paste between ${CUSTOM_INPUT_MIN} and ${CUSTOM_INPUT_MAX} characters of error log, stack trace or code.` });
    }
    return start(req, res, { type: 'custom', input: clean });
  }));

  app.post('/api/region', actionLimiter, (req, res) => {
    const region = req.body?.region;
    if (typeof region !== 'string' || !REGION_PROFILES[region]) {
      return res.status(400).json({ error: 'invalid_input', message: `region must be one of: ${Object.keys(REGION_PROFILES).join(', ')}` });
    }
    return res.json({ region });
  });

  // Nothing is held server-side: the client simply forgets its run token.
  app.post('/api/reset', actionLimiter, (_req, res) => res.json({ ok: true }));

  app.get('/api/postmortem', asyncHandler(async (req, res) => {
    const { desc } = ctxOf(req);
    let md = null;
    if (desc) {
      const plan = await getPlan(desc);
      if (isFinished(desc, plan, Date.now())) md = (await recordFromDesc(desc)).postmortemMd;
    }
    if (!md) return res.status(404).json({ error: 'not_found', message: 'No completed incident yet. Trigger one first.' });
    return res.type('text/markdown').set('Content-Disposition', 'attachment; filename="kiro-ops-postmortem.md"').send(md);
  }));

  app.get('/api/hackathon', (req, res) => {
    const l = ctxOf(req).ledger;
    const credits = Number(process.env.KIRO_CREDITS_USED);
    res.json({
      kiroCreditsUsed: Number.isFinite(credits) && credits > 0 ? credits : 10.49,
      guardrailRules: GUARDRAIL_RULES.length,
      mcpTools: 3,
      stats: { resolved: l.resolved, blocked: l.blocked, scans: l.scans },
      mcpMessages: l.count * 6,
      geminiConfigured: Boolean((process.env.GEMINI_API_KEY || '').trim()),
    });
  });
}
