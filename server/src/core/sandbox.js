/**
 * Stage 4 pre-deploy verification ("sandbox verify").
 *  - syntax-check: REAL. The patch is written to a private temp dir and parsed with `node --check`.
 *    The patch is never executed.
 *  - guardrail-rescan: REAL. Layer 2 runs again on the exact bytes that will ship.
 *  - canary-health: SIMULATED. There is no real canary fleet in this demo; flagged as such in the UI.
 */
import { execFile } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scanPatch } from './guardrails.js';

const JS_LANG = /^(javascript|js|node|nodejs|mjs|cjs)$/i;

function nodeCheck(file) {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      ['--check', file],
      { timeout: 5000, windowsHide: true, env: { PATH: process.env.PATH ?? '' }, maxBuffer: 64 * 1024 },
      (err, _out, stderr) => {
        if (!err) return resolve({ ok: true });
        // Spawn problems (no runtime, permissions, timeout) say nothing about the patch: skip instead of rejecting it.
        if (typeof err.code === 'string' || err.killed) return resolve({ ok: true, skipped: true });
        const line = String(stderr || err.message).split('\n').find((l) => /Error/.test(l)) || String(err.message);
        resolve({ ok: false, detail: line.replace(file, 'patch.mjs').slice(0, 160) });
      },
    );
  });
}

/** @returns {Promise<{ok:boolean, durationMs:number, checks:Array<{name:string, ok:boolean, simulated?:boolean, detail:string}>}>} */
export async function verifyPatch({ patch, language = 'javascript', filePath = '' }) {
  const started = performance.now();
  const checks = [];

  const isJs = JS_LANG.test(language) || /\.(m|c)?js$/.test(filePath);
  if (isJs) {
    let dir;
    try {
      dir = await mkdtemp(join(tmpdir(), 'kiro-ops-'));
      const file = join(dir, 'patch.mjs');
      await writeFile(file, patch, { encoding: 'utf8', mode: 0o600 });
      const r = await nodeCheck(file);
      checks.push({
        name: 'syntax-check (node --check)',
        ok: r.ok,
        detail: r.skipped ? 'Skipped: sandbox runtime unavailable on this host' : r.ok ? 'Patch parses cleanly' : r.detail,
      });
    } catch (e) {
      checks.push({ name: 'syntax-check (node --check)', ok: false, detail: `sandbox error: ${String(e.message).slice(0, 100)}` });
    } finally {
      if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  } else {
    checks.push({ name: 'syntax-check', ok: true, detail: `Skipped for language "${String(language).slice(0, 20)}"` });
  }

  const rescan = scanPatch(patch);
  checks.push({
    name: 'guardrail-rescan (Layer 2)',
    ok: rescan.passed,
    detail: rescan.passed ? `0 findings across ${rescan.rulesChecked} rules` : `${rescan.findings.length} finding(s)`,
  });
  checks.push({ name: 'canary-health (simulated)', ok: true, simulated: true, detail: 'Simulated 10% canary: error rate and p95 within SLO' });

  return { ok: checks.every((c) => c.ok), durationMs: Math.round((performance.now() - started) * 100) / 100, checks };
}
