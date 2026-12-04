/**
 * Client-held run state for the server's stateless serverless mode.
 * The server is the only party that can create or read run tokens (HMAC-signed); the browser just stores them
 * and echoes them back, so any serverless instance can rebuild the same incident. Harmless in stateful mode.
 */
const KEY = 'kiro_ops_run_state_v1';
const MAX_TOKENS = 12;

const blank = () => ({
  run: null,
  region: 'ap-south-1',
  ledger: { saved: 0, resolved: 0, blocked: 0, scans: 0, l1: 0, l2: 0, l3: 0, count: 0, seen: [] },
  tokens: {}, // incidentId -> token, for finished runs (history drawer)
});

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    return s && typeof s === 'object' ? { ...blank(), ...s, ledger: { ...blank().ledger, ...s.ledger } } : blank();
  } catch {
    return blank();
  }
}
let state = load();
const save = () => {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* storage full or blocked: keep working in memory */
  }
};

export function runHeaders() {
  const { saved, resolved, blocked, scans, l1, l2, l3, count, seen } = state.ledger;
  const h = {
    'X-Kiro-Region': state.region,
    'X-Kiro-Ledger': JSON.stringify({ saved, resolved, blocked, scans, l1, l2, l3, count, seen: seen.slice(-40) }),
  };
  if (state.run) h['X-Kiro-Run'] = state.run;
  return h;
}

/** Called by api() with every successful JSON response, so state follows the server without UI changes. */
export function observeResponse(path, method, data) {
  if (method !== 'POST' || !data || typeof data !== 'object') return;
  if ((path === '/incidents' || path === '/incident') && typeof data.token === 'string') {
    state.run = data.token;
    save();
  } else if (path === '/reset') {
    state.run = null;
    save();
  } else if (path === '/region' && typeof data.region === 'string') {
    state.region = data.region;
    save();
  } else if (path === '/history/clear') {
    state.tokens = {};
    state.ledger = blank().ledger;
    save();
  }
}

/** Records a finished stateless run exactly once in the local ledger. */
export function recordFinished(agent) {
  const id = agent?.incidentId;
  if (!id || !state.run || state.ledger.seen.includes(id)) return;
  if (agent.status !== 'resolved' && agent.status !== 'blocked') return;
  const l = state.ledger;
  l.count += 1;
  if (agent.status === 'resolved') {
    l.resolved += 1;
    l.saved += agent.savedUsd || 0;
  } else {
    l.blocked += 1;
    const k = String(agent.guardrails?.blockedBy || '').toLowerCase();
    if (k in l) l[k] += 1;
  }
  if (agent.guardrails?.blockedBy !== 'L1') l.scans += 1;
  l.seen = [...l.seen, id].slice(-60);
  state.tokens[id] = state.run;
  const ids = Object.keys(state.tokens);
  if (ids.length > MAX_TOKENS) ids.slice(0, ids.length - MAX_TOKENS).forEach((k) => delete state.tokens[k]);
  save();
}

export const historyTokens = () => Object.values(state.tokens);
export const tokenFor = (id) => state.tokens[id] ?? null;
