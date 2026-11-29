import { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { Download, GitPullRequest, Loader2, TrendingUp } from 'lucide-react';
import { AnimatedNumber, Badge, Panel } from './ui.jsx';
import { api } from '../lib/api.js';

const SOURCE = {
  gemini: ['Gemini 2.5 Flash · live', 'green'],
  'fallback-offline': ['Offline SRE playbook (fail-safe)', 'amber'],
  'simulated-compromised-model': ['Simulated compromised model', 'red'],
};

function DiffColumn({ title, tone, code, other }) {
  const otherSet = useMemo(() => new Set(other.split('\n').map((l) => l.trim())), [other]);
  const lines = code ? code.split('\n') : [];
  const red = tone === 'red';
  return (
    <div className="min-w-0">
      <div className={`flex items-center gap-2 border-b border-line px-4 py-2 text-[10px] font-bold uppercase tracking-[0.18em] ${red ? 'text-ops-red' : 'text-ops-green'}`}>
        <span className={`h-1.5 w-1.5 ${red ? 'bg-ops-red' : 'bg-ops-green'}`} />
        {title}
      </div>
      <pre className="max-h-96 overflow-auto py-2 text-[11px] leading-[1.6]">
        {lines.length === 0 && <span className="px-4 text-dim">Awaiting incident…</span>}
        {lines.map((l, i) => {
          const changed = l.trim() !== '' && !otherSet.has(l.trim());
          return (
            <div
              key={i}
              className={`flex ${changed ? (red ? 'bg-ops-red/10 text-ink' : 'bg-ops-green/10 text-ink') : 'text-mute'}`}
              style={changed ? { boxShadow: `inset 2px 0 0 ${red ? '#EF4444' : '#10B981'}` } : undefined}
            >
              <span className="w-9 shrink-0 select-none pr-2 text-right text-dim">{i + 1}</span>
              <span className={`w-4 shrink-0 select-none ${red ? 'text-ops-red' : 'text-ops-green'}`}>{changed ? (red ? '-' : '+') : ' '}</span>
              <code className="whitespace-pre">{l || ' '}</code>
            </div>
          );
        })}
      </pre>
    </div>
  );
}

export function CostTicker({ cost, active }) {
  const value = (cost?.totalSavedUsd ?? 0) + (cost?.liveAvoidedUsd ?? 0);
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 border-t border-line px-4 py-3">
      <div className="flex items-center gap-3">
        <TrendingUp size={16} className="text-ops-green" />
        <div>
          <div className="text-[10px] uppercase tracking-[0.18em] text-dim">Downtime Cost Saved</div>
          <div className="text-2xl font-extrabold tabular-nums tracking-tight text-ops-green">
            $<AnimatedNumber value={value} />
          </div>
        </div>
      </div>
      <div className="text-right text-[10px] leading-relaxed text-dim">
        {active ? (
          <span className="text-ops-amber">● accruing ${Math.round(cost?.perSec ?? 0).toLocaleString('en-US')}/s of avoided outage cost</span>
        ) : (
          <span>vs. {cost?.baselineMttrMin ?? 42} min manual MTTR baseline</span>
        )}
        <div>simulated estimate</div>
      </div>
    </div>
  );
}

export default function DiffViewer({ agent, notify }) {
  const [busy, setBusy] = useState(false);
  const a = agent?.analysis;
  const src = a ? SOURCE[a.source] ?? [a.source, 'neutral'] : null;

  const download = async () => {
    setBusy(true);
    try {
      const res = await api('/postmortem');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const el = document.createElement('a');
      el.href = url;
      el.download = `kiro-ops-postmortem-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.md`;
      document.body.appendChild(el);
      el.click();
      el.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      notify(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel
      title="Code Diff · AI Generated Fix"
      icon={GitPullRequest}
      right={
        <button
          type="button"
          onClick={download}
          disabled={!agent?.hasPostmortem || busy || agent?.status === 'running'}
          className="flex items-center gap-1.5 border border-line-hi px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-ink transition-colors hover:border-ops-amber hover:text-ops-amber disabled:cursor-not-allowed disabled:opacity-40"
        >
          {busy ? <Loader2 size={12} className="animate-spin" /> : <Download size={12} />}
          Download Post-Mortem (.md)
        </button>
      }
    >
      {a && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="border-b border-line px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <code className="text-xs font-bold text-ink">{a.filePath}</code>
            {src && <Badge tone={src[1]}>{src[0]}</Badge>}
            <Badge>{a.severity}</Badge>
            <Badge>confidence {Math.round(a.confidence * 100)}%</Badge>
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-mute"><span className="font-bold text-ink">Root cause:</span> {a.rootCause}</p>
          {a.note && <p className="mt-1 text-[10px] text-dim">{a.note}</p>}
        </motion.div>
      )}
      <div className="grid divide-line md:grid-cols-2 md:divide-x">
        <DiffColumn title="Before · buggy code" tone="red" code={a?.buggyCode ?? ''} other={a?.fixedCode ?? ''} />
        <DiffColumn title="After · AI-generated fix" tone="green" code={a?.fixedCode ?? ''} other={a?.buggyCode ?? ''} />
      </div>
      <CostTicker cost={agent?.cost} active={agent?.status === 'running'} />
    </Panel>
  );
}
