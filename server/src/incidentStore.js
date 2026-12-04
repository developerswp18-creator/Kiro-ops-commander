/**
 * Persistent incident history: a single JSON file (server/data/incidents.json).
 * Writes are serialized and atomic (temp file + rename). A corrupt file is moved aside, never fatal.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Vercel's deployment filesystem is read-only: only /tmp is writable, and it is ephemeral per instance.
const DEFAULT_FILE = process.env.VERCEL
  ? join(tmpdir(), 'kiro-ops', 'incidents.json')
  : resolve(dirname(fileURLToPath(import.meta.url)), '../data/incidents.json');
const MAX_RECORDS = 100;

export class IncidentStore {
  constructor(file = process.env.INCIDENTS_FILE || DEFAULT_FILE) {
    this.file = file;
    this.records = [];
    this.writing = Promise.resolve();
    this.#load();
  }

  #load() {
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      if (!existsSync(this.file)) return;
      const parsed = JSON.parse(readFileSync(this.file, 'utf8'));
      if (!Array.isArray(parsed?.incidents)) throw new Error('unexpected file shape');
      this.records = parsed.incidents.filter((r) => r && typeof r.id === 'string');
    } catch (err) {
      console.error('[store] could not read incident history, starting empty:', err.message);
      try {
        renameSync(this.file, `${this.file}.corrupt-${Date.now()}`);
      } catch { /* nothing to move */ }
      this.records = [];
    }
  }

  #persist() {
    const snapshot = JSON.stringify({ version: 1, incidents: this.records });
    this.writing = this.writing
      .then(() => {
        const tmp = `${this.file}.tmp`;
        writeFileSync(tmp, snapshot, 'utf8');
        renameSync(tmp, this.file);
      })
      .catch((err) => console.error('[store] write failed:', err.message));
    return this.writing;
  }

  count() {
    return this.records.length;
  }

  add(record) {
    this.records.push(record);
    if (this.records.length > MAX_RECORDS) this.records.splice(0, this.records.length - MAX_RECORDS);
    return this.#persist();
  }

  get(id) {
    return this.records.find((r) => r.id === id) ?? null;
  }

  latest() {
    return this.records[this.records.length - 1] ?? null;
  }

  /** Newest first, summary fields only (code, diffs and markdown are fetched per incident). */
  list() {
    return [...this.records].reverse().map(summarize);
  }

  /** One incident without the markdown body. */
  detail(id) {
    const r = this.get(id);
    if (!r) return null;
    const { postmortemMd, ...rest } = r; // eslint-disable-line no-unused-vars
    return rest;
  }

  clear() {
    this.records = [];
    return this.#persist();
  }

  flush() {
    return this.writing;
  }

  analytics(baselineMs) {
    return computeAnalytics(this.records, baselineMs);
  }
}

/** Pure analytics over any list of incident records (store records, or records rebuilt in stateless mode). */
export function computeAnalytics(rs, baselineMs) {
  const resolved = rs.filter((r) => r.status === 'resolved');
  const blocked = rs.filter((r) => r.status === 'blocked');
  const mttrs = resolved.map((r) => r.mttrMs).filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  const mean = mttrs.length ? mttrs.reduce((a, b) => a + b, 0) / mttrs.length : null;
  const pick = (q) => (mttrs.length ? mttrs[Math.min(mttrs.length - 1, Math.floor(q * mttrs.length))] : null);
  const count = (fn) => rs.reduce((n, r) => n + (fn(r) ? 1 : 0), 0);
  return {
    total: rs.length,
    resolved: resolved.length,
    blocked: blocked.length,
    blockRatePct: rs.length ? Math.round((blocked.length / rs.length) * 1000) / 10 : 0,
    mttr: { meanMs: mean, medianMs: pick(0.5), p95Ms: pick(0.95), bestMs: mttrs[0] ?? null, worstMs: mttrs[mttrs.length - 1] ?? null, baselineMs },
    mttrImprovementPct: mean && baselineMs ? Math.round((1 - mean / baselineMs) * 1000) / 10 : null,
    totalSavedUsd: Math.round(resolved.reduce((a, r) => a + (r.savedUsd || 0), 0)),
    layerBlocks: { l1: count((r) => r.blockedBy === 'L1'), l2: count((r) => r.blockedBy === 'L2'), l3: count((r) => r.blockedBy === 'L3') },
    bySource: { gemini: count((r) => r.analysis?.source === 'gemini'), offline: count((r) => r.analysis?.source === 'fallback-offline') },
    trend: resolved.slice(-20).map((r) => ({ id: r.id, at: r.endedAt, mttrMs: r.mttrMs })),
  };
}

export function summarize(r) {
  const { postmortemMd, analysis, pr, guardrails, sandbox, ...rest } = r; // eslint-disable-line no-unused-vars
  return {
    ...rest,
    analysis: analysis ? { source: analysis.source, model: analysis.model, severity: analysis.severity, rootCause: analysis.rootCause, filePath: analysis.filePath } : null,
    guardrails: guardrails
      ? {
          blockedBy: guardrails.blockedBy,
          l1: guardrails.l1 ? { status: guardrails.l1.status, injection: guardrails.l1.injection?.length ?? 0, redactions: guardrails.l1.redactions?.total ?? 0 } : null,
          l2: guardrails.l2 ? { passed: guardrails.l2.passed, findings: guardrails.l2.findings?.length ?? 0 } : null,
          l3: guardrails.l3 ? { score: guardrails.l3.score, threshold: guardrails.l3.threshold, status: guardrails.l3.status } : null,
        }
      : null,
    pr: pr ? { branch: pr.branch, commitSha: pr.commitSha, title: pr.title, additions: pr.files?.[0]?.additions ?? 0, deletions: pr.files?.[0]?.deletions ?? 0 } : null,
  };
}
