import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown, Copy, Download, GitBranch, GitCommit, GitPullRequest, History, Loader2, RefreshCw, Trash2, X } from 'lucide-react';
import { Badge } from './ui.jsx';
import { api } from '../lib/api.js';
import { historyTokens, tokenFor } from '../lib/runState.js';

const withToken = (id) => {
  const t = tokenFor(id);
  return t ? `?token=${encodeURIComponent(t)}` : '';
};
const fmtDur = (ms) => (ms == null ? '-' : ms >= 60000 ? `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s` : `${(ms / 1000).toFixed(1)}s`);
const usd = (n) => `$${Math.round(n || 0).toLocaleString('en-US')}`;
const ago = (t) => {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)}m ago` : s < 86400 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86400)}d ago`;
};

function Stat({ label, value, sub, tone = 'text-ink' }) {
  return (
    <div className="border border-line bg-panel p-3">
      <div className="text-[9px] uppercase tracking-[0.18em] text-dim">{label}</div>
      <div className={`mt-1 text-2xl font-extrabold tabular-nums tracking-tight ${tone}`}>{value}</div>
      <div className="mt-0.5 text-[10px] text-dim">{sub}</div>
    </div>
  );
}

function MttrTrend({ trend, baselineMs }) {
  if (!trend?.length) return <div className="border border-line bg-panel p-3 text-[11px] text-dim">MTTR trend appears after the first healed incident.</div>;
  const max = Math.max(...trend.map((t) => t.mttrMs), 1);
  return (
    <div className="border border-line bg-panel p-3">
      <div className="mb-2 flex items-center justify-between text-[10px]">
        <span className="uppercase tracking-[0.18em] text-dim">MTTR trend (last {trend.length} healed)</span>
        <span className="text-dim">manual baseline {fmtDur(baselineMs)}</span>
      </div>
      <div className="flex h-16 items-end gap-1" role="img" aria-label="MTTR trend bars">
        {trend.map((t) => (
          <div key={t.id} className="group relative flex-1" title={`${t.id}: ${fmtDur(t.mttrMs)}`}>
            <motion.div className="w-full bg-ops-green" initial={{ height: 0 }} animate={{ height: `${Math.max(8, (t.mttrMs / max) * 100)}%` }} />
          </div>
        ))}
      </div>
    </div>
  );
}

function DiffLines({ patch }) {
  return (
    <pre className="max-h-72 overflow-auto border border-line bg-carbon py-1 text-[10.5px] leading-[1.55]">
      {patch.split('\n').map((l, i) => {
        const c = l.startsWith('+++') || l.startsWith('---') || l.startsWith('diff ') ? 'text-dim' : l.startsWith('+') ? 'bg-ops-green/10 text-ops-green' : l.startsWith('-') ? 'bg-ops-red/10 text-ops-red' : l.startsWith('@@') ? 'text-ops-amber' : 'text-mute';
        return (
          <div key={i} className={`whitespace-pre px-3 ${c}`}>
            {l || ' '}
          </div>
        );
      })}
    </pre>
  );
}

function PrPreview({ pr, sandbox, notify }) {
  const [showBody, setShowBody] = useState(false);
  const copy = async (text, what) => {
    try {
      await navigator.clipboard.writeText(text);
      notify(`${what} copied`, 'ok');
    } catch {
      notify('Clipboard unavailable in this browser');
    }
  };
  const f = pr.files[0];
  return (
    <div className="border border-line-hi bg-panel">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
        <GitPullRequest size={15} className="text-ops-green" />
        <span className="text-xs font-bold text-ink">{pr.title}</span>
        <Badge tone="green">Open · dry-run</Badge>
      </div>
      <div className="space-y-2 px-3 py-3 text-[11px]">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="flex items-center gap-1.5 text-mute"><GitBranch size={12} className="text-ops-amber" /> <code className="break-all text-ink">{pr.branch}</code> <span className="text-dim">→ {pr.base}</span></span>
          <span className="flex items-center gap-1.5 text-mute"><GitCommit size={12} className="text-ops-amber" /> <code className="text-ink">{pr.commitSha}</code></span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {pr.labels.map((l) => <Badge key={l}>{l}</Badge>)}
          <Badge tone="green">+{f.additions}</Badge>
          <Badge tone="red">-{f.deletions}</Badge>
          <span className="self-center text-dim">{pr.repo}</span>
        </div>
        <button type="button" onClick={() => setShowBody((o) => !o)} className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-mute hover:text-ink">
          <ChevronDown size={12} className={showBody ? 'rotate-180' : ''} /> PR description
        </button>
        {showBody && <pre className="max-h-60 overflow-auto whitespace-pre-wrap border border-line bg-carbon p-3 text-[10.5px] leading-relaxed text-mute">{pr.body}</pre>}
        <div>
          <div className="mb-1 flex items-center justify-between text-[10px]">
            <code className="text-ink">{f.path}</code>
            <span className="text-dim">{f.status}</span>
          </div>
          <DiffLines patch={f.patch} />
        </div>
        {sandbox && (
          <ul className="space-y-0.5 text-[10.5px]">
            {sandbox.checks.map((c) => (
              <li key={c.name} className={c.ok ? 'text-mute' : 'text-ops-red'}>
                <span className={c.ok ? 'text-ops-green' : 'text-ops-red'}>{c.ok ? '✓' : '✗'}</span> {c.name}: {c.detail}
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap gap-2 pt-1">
          <button type="button" onClick={() => copy(JSON.stringify(pr.requests, null, 2), 'GitHub API payload')} className="flex items-center gap-1.5 border border-line-hi px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider text-ink hover:border-ops-amber hover:text-ops-amber">
            <Copy size={12} /> Copy GitHub API payload
          </button>
          <button type="button" onClick={() => copy(pr.branch, 'Branch name')} className="flex items-center gap-1.5 border border-line-hi px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider text-mute hover:text-ink">
            <Copy size={12} /> Branch
          </button>
        </div>
        <p className="text-[10px] text-dim">{pr.note} {pr.requests.length} REST requests prepared: create ref, commit file, open PR, label.</p>
      </div>
    </div>
  );
}

function Detail({ id, notify }) {
  const [inc, setInc] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true;
    api(`/history/${id}${withToken(id)}`).then((r) => live && setInc(r.incident)).catch((e) => live && setErr(e.message));
    return () => {
      live = false;
    };
  }, [id]);

  const downloadPm = async () => {
    try {
      const res = await api(`/history/${id}/postmortem${withToken(id)}`);
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = `kiro-ops-${id}.md`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      notify(e.message);
    }
  };

  if (err) return <div className="px-4 py-3 text-xs text-ops-red">{err}</div>;
  if (!inc) return <div className="flex items-center gap-2 px-4 py-3 text-xs text-mute"><Loader2 size={13} className="animate-spin" /> Loading…</div>;
  const g = inc.guardrails ?? {};
  return (
    <div className="space-y-3 border-t border-line bg-carbon px-4 py-4">
      {inc.alert && <div className="border border-ops-red/60 bg-ops-red/10 px-3 py-2 text-[11px] text-ops-red"><b>{inc.alert.title}</b> ({inc.alert.layer}): {inc.alert.message}</div>}
      {inc.analysis && <p className="text-[11px] leading-relaxed text-mute"><span className="font-bold text-ink">Root cause:</span> {inc.analysis.rootCause} <span className="text-dim">[{inc.analysis.source}]</span></p>}

      <div className="grid gap-px bg-line sm:grid-cols-4">
        {inc.steps.map((s) => (
          <div key={s.key} className="bg-panel px-3 py-2">
            <div className="text-[9px] uppercase tracking-widest text-dim">{s.stage}</div>
            <div className="truncate text-[10.5px] font-bold text-ink">{s.label}</div>
            <div className={`text-[10px] font-bold ${s.status === 'done' ? 'text-ops-green' : s.status === 'failed' ? 'text-ops-red' : 'text-dim'}`}>
              {s.status === 'done' ? 'PASSED' : s.status.toUpperCase()} · {s.status === 'skipped' ? '-' : `${s.ms} ms`}
            </div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap gap-2 text-[10px]">
        <Badge tone={g.l1?.blocked ? 'red' : 'green'}>L1 {g.l1?.status ?? 'n/a'} · {g.l1?.redactions?.total ?? 0} redacted</Badge>
        <Badge tone={g.l2 ? (g.l2.passed ? 'green' : 'red') : 'neutral'}>L2 {g.l2 ? (g.l2.passed ? 'PASSED' : `BLOCKED (${g.l2.findings.length})`) : 'not reached'}</Badge>
        <Badge tone={g.l3 ? (g.l3.passed ? 'green' : 'red') : 'neutral'}>L3 judge {g.l3 ? `${g.l3.score}/100` : 'not reached'}</Badge>
      </div>

      {inc.pr ? <PrPreview pr={inc.pr} sandbox={inc.sandbox} notify={notify} /> : inc.status === 'blocked' ? <p className="text-[11px] text-dim">No pull request was opened: the patch never passed the guardrail gate.</p> : null}

      <button type="button" onClick={downloadPm} className="flex items-center gap-1.5 border border-line-hi px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider text-ink hover:border-ops-amber hover:text-ops-amber">
        <Download size={12} /> Post-mortem (.md)
      </button>
    </div>
  );
}

export default function HistoryDrawer({ open, onClose, refreshKey, notify }) {
  const [data, setData] = useState(null);
  const [openId, setOpenId] = useState(null);
  const [err, setErr] = useState('');

  const load = useCallback(() => api('/history/query', { method: 'POST', body: { tokens: historyTokens() } }).then((d) => { setData(d); setErr(''); }).catch((e) => setErr(e.message)), []);
  useEffect(() => {
    if (open) load();
  }, [open, refreshKey, load]);

  const clear = async () => {
    if (!window.confirm('Delete all stored incident history? This cannot be undone.')) return;
    try {
      await api('/history/clear', { method: 'POST' });
      setOpenId(null);
      load();
    } catch (e) {
      notify(e.message);
    }
  };

  const a = data?.analytics;
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[110] flex justify-end bg-black/60 backdrop-blur-sm" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
          <motion.aside
            role="dialog"
            aria-label="Incident history and MTTR analytics"
            className="flex h-full w-full max-w-3xl flex-col border-l border-line-hi bg-carbon"
            initial={{ x: 60, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: 60, opacity: 0 }}
            transition={{ duration: 0.2 }}
          >
            <header className="flex items-center gap-3 border-b border-line px-5 py-3">
              <History size={16} className="text-ops-amber" />
              <h2 className="text-xs font-bold uppercase tracking-[0.2em]">Incident History &amp; MTTR Analytics</h2>
              <span className="text-[10px] text-dim">persisted to incidents.json</span>
              <div className="ml-auto flex items-center gap-1">
                <button type="button" onClick={load} aria-label="Refresh" className="p-1.5 text-mute hover:text-ink"><RefreshCw size={14} /></button>
                <button type="button" onClick={clear} aria-label="Clear history" className="p-1.5 text-mute hover:text-ops-red"><Trash2 size={14} /></button>
                <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 text-mute hover:text-ink"><X size={16} /></button>
              </div>
            </header>

            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              {err && <p className="text-xs text-ops-red">{err}</p>}
              {!data && !err && <div className="flex items-center gap-2 text-xs text-mute"><Loader2 size={14} className="animate-spin" /> Loading history…</div>}
              {a && (
                <>
                  <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                    <Stat label="Incidents" value={a.total} sub={`${a.resolved} healed · ${a.blocked} blocked`} />
                    <Stat label="Mean MTTR" tone="text-ops-green" value={a.mttr.meanMs != null ? fmtDur(a.mttr.meanMs) : '-'} sub={a.mttrImprovementPct != null ? `${a.mttrImprovementPct}% faster than 42 min manual` : 'no healed incidents yet'} />
                    <Stat label="Guardrail block rate" tone={a.blocked ? 'text-ops-amber' : 'text-ink'} value={`${a.blockRatePct}%`} sub={`L1 ${a.layerBlocks.l1} · L2 ${a.layerBlocks.l2} · L3 ${a.layerBlocks.l3}`} />
                    <Stat label="Downtime cost saved" tone="text-ops-green" value={usd(a.totalSavedUsd)} sub="simulated estimate" />
                  </div>
                  <div className="grid grid-cols-4 gap-px border border-line bg-line text-[11px]">
                    {[['Median', a.mttr.medianMs], ['p95', a.mttr.p95Ms], ['Best', a.mttr.bestMs], ['Worst', a.mttr.worstMs]].map(([k, v]) => (
                      <div key={k} className="bg-panel px-3 py-2"><div className="text-dim">MTTR {k}</div><div className="font-bold tabular-nums text-ink">{v != null ? fmtDur(v) : '-'}</div></div>
                    ))}
                  </div>
                  <MttrTrend trend={a.trend} baselineMs={a.mttr.baselineMs} />
                </>
              )}

              {data && data.incidents.length === 0 && (
                <div className="border border-dashed border-line-hi p-8 text-center text-xs text-mute">No incidents yet. Trigger one from the simulator and it will be stored here, surviving page refreshes and server restarts.</div>
              )}

              <ul className="space-y-2">
                {data?.incidents.map((r) => {
                  const resolved = r.status === 'resolved';
                  const expanded = openId === r.id;
                  return (
                    <li key={r.id} className="border border-line bg-panel">
                      <button type="button" onClick={() => setOpenId(expanded ? null : r.id)} aria-expanded={expanded} className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-left hover:bg-raised">
                        <span className={`h-2 w-2 shrink-0 ${resolved ? 'bg-ops-green' : 'bg-ops-red'}`} />
                        <code className="text-[11px] font-bold text-ink">{r.id}</code>
                        <span className="min-w-0 flex-1 truncate text-xs text-mute">{r.title}</span>
                        <Badge tone={resolved ? 'green' : 'red'}>{resolved ? `healed · MTTR ${fmtDur(r.mttrMs)}` : `blocked by ${r.blockedBy ?? '?'}`}</Badge>
                        {r.guardrails?.l3 && <Badge>judge {r.guardrails.l3.score}</Badge>}
                        {r.pr && <Badge tone="amber"><GitPullRequest size={11} /> PR {r.pr.commitSha.slice(0, 7)}</Badge>}
                        <span className="text-[10px] text-dim">{ago(r.endedAt ?? r.startedAt)}</span>
                        <ChevronDown size={14} className={`text-mute transition-transform ${expanded ? 'rotate-180' : ''}`} />
                      </button>
                      {expanded && <Detail id={r.id} notify={notify} />}
                    </li>
                  );
                })}
              </ul>
            </div>
          </motion.aside>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
