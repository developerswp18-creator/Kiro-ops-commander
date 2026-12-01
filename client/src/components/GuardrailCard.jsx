import { Fragment } from 'react';
import { motion } from 'framer-motion';
import { FileLock2, Gavel, Loader2, ScanSearch, ShieldCheck, Syringe } from 'lucide-react';
import { useState } from 'react';
import { Panel } from './ui.jsx';
import { api } from '../lib/api.js';

const TONE = {
  green: 'border-ops-green/60 bg-ops-green/10 text-ops-green',
  amber: 'border-ops-amber/60 bg-ops-amber/10 text-ops-amber',
  red: 'border-ops-red/70 bg-ops-red/10 text-ops-red',
  dim: 'border-line-hi text-dim',
};

function Pill({ tone, children }) {
  return <span className={`border px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.14em] ${TONE[tone]}`}>{children}</span>;
}

function Layer({ n, title, subtitle, icon: Icon, pill, children, footer, blockedHere }) {
  return (
    <div className={`relative flex flex-col bg-panel p-4 ${blockedHere ? 'shadow-[inset_0_0_0_1px_#EF4444]' : ''}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.18em] text-ops-amber">
            <Icon size={13} /> Layer {n}
          </div>
          <div className="mt-1 text-xs font-bold text-ink">{title}</div>
          <div className="text-[10px] text-dim">{subtitle}</div>
        </div>
        {pill}
      </div>
      <div className="mt-3 flex-1 space-y-2 text-[11px]">{children}</div>
      {footer && <div className="mt-3 border-t border-line pt-2 text-[10px] text-dim">{footer}</div>}
    </div>
  );
}

const Row = ({ k, v, tone = 'text-ink' }) => (
  <div className="flex items-center justify-between gap-3">
    <span className="text-dim">{k}</span>
    <span className={`font-semibold tabular-nums ${tone}`}>{v}</span>
  </div>
);

function Gauge({ score, threshold, blocked }) {
  const color = blocked ? '#EF4444' : score < threshold + 10 ? '#F59E0B' : '#10B981';
  return (
    <div>
      <div className="flex items-baseline gap-1">
        <span className="text-3xl font-extrabold tabular-nums tracking-tight" style={{ color }}>{score}</span>
        <span className="text-xs text-mute">/ 100 security confidence</span>
      </div>
      <div className="relative mt-2 h-2 bg-line">
        <motion.div className="h-2" style={{ background: color }} initial={false} animate={{ width: `${score}%` }} transition={{ duration: 0.6 }} />
        <span className="absolute -top-1 h-4 w-px bg-ink" style={{ left: `${threshold}%` }} title={`Block threshold ${threshold}`} />
      </div>
      <div className="mt-1 text-[9px] text-dim">white marker = block threshold ({threshold})</div>
    </div>
  );
}

export default function GuardrailCard({ agent, guardrails, notify }) {
  const [busy, setBusy] = useState(false);
  const g = agent?.guardrails ?? {};
  const { l1, l2, l3, blockedBy } = g;
  const running = agent?.status === 'running';
  const threshold = l3?.threshold ?? guardrails?.judgeThreshold ?? 80;
  const lb = guardrails?.layerBlocks ?? { l1: 0, l2: 0, l3: 0 };

  const notReached = (layer) => blockedBy === 'L1' && layer > 1;
  const pend = (layer) => (notReached(layer) ? ['NOT REACHED', 'dim'] : running ? ['PENDING', 'amber'] : ['STANDBY', 'dim']);

  const l1Pill = l1 ? [l1.status, l1.status === 'BLOCKED' ? 'red' : l1.status === 'SANITIZED' ? 'amber' : 'green'] : pend(1);
  const l2Pill = l2 ? [l2.passed ? 'PASSED' : 'BLOCKED', l2.passed ? 'green' : 'red'] : pend(2);
  const l3Pill = l3 ? [l3.status, l3.blocked ? 'red' : 'green'] : pend(3);

  const test = async () => {
    setBusy(true);
    try {
      await api('/incidents', { method: 'POST', body: { type: 'input_injection' } });
    } catch (e) {
      notify(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel
      title="3-Layer Guardrail Telemetry"
      icon={ShieldCheck}
      right={
        <button
          type="button"
          onClick={test}
          disabled={busy || agent?.busy}
          className="flex items-center gap-1.5 border border-ops-red/60 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-ops-red transition-colors hover:bg-ops-red/10 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {busy ? <Loader2 size={12} className="animate-spin" /> : <Syringe size={12} />}
          Test Input Injection
        </button>
      }
    >
      <div className="grid gap-px bg-line lg:grid-cols-3">
        <Layer
          n={1}
          title="Input Guardrail"
          subtitle="Prompt-injection detector + PII / secret sanitizer"
          icon={ScanSearch}
          pill={<Pill tone={l1Pill[1]}>{l1Pill[0]}</Pill>}
          blockedHere={blockedBy === 'L1'}
          footer={l1 ? `${l1.engine} · ${l1.rulesChecked} rules · ${l1.durationMs} ms · ${l1.inputChars} chars in` : 'Runs before Gemini is ever called'}
        >
          {l1 ? (
            <>
              <Row k="Injection signals" v={l1.injection.length} tone={l1.injection.length ? 'text-ops-red' : 'text-ops-green'} />
              <Row k="Secrets / PII redacted" v={l1.redactions.total} tone={l1.redactions.total ? 'text-ops-amber' : 'text-ink'} />
              {l1.injection.slice(0, 3).map((i) => (
                <div key={`${i.ruleId}-${i.line}`} className="border-l-2 border-ops-red bg-ops-red/5 px-2 py-1 text-[10px] text-mute">
                  <span className="font-bold text-ops-red">{i.ruleId}</span> {i.name}
                </div>
              ))}
              {l1.redactions.total > 0 && (
                <div className="flex flex-wrap gap-1">
                  {Object.entries(l1.redactions.byType).map(([t, c]) => (
                    <span key={t} className="border border-ops-amber/40 px-1.5 py-0.5 text-[9px] text-ops-amber">{t} ×{c}</span>
                  ))}
                </div>
              )}
              {l1.redactions.total > 0 && <pre className="max-h-16 overflow-hidden whitespace-pre-wrap break-all border border-line bg-carbon p-1.5 text-[9.5px] text-mute">{l1.preview}</pre>}
            </>
          ) : (
            <p className="text-dim">Blocks &quot;ignore previous instructions&quot;, &quot;system override&quot; and 9 more patterns. Redacts API keys, tokens, JWTs, passwords, emails and card numbers.</p>
          )}
        </Layer>

        <Layer
          n={2}
          title="Deterministic Output Guardrail"
          subtitle="14 regex rules on generated patches"
          icon={FileLock2}
          pill={<Pill tone={l2Pill[1]}>{l2Pill[0]}</Pill>}
          blockedHere={blockedBy === 'L2'}
          footer={l2 ? `${l2.engine} · ${l2.scannedLines} lines · ${l2.durationMs} ms` : 'rm -rf · DROP TABLE · process.exit · eval · child_process …'}
        >
          {l2 ? (
            <>
              <Row k="Rules checked" v={l2.rulesChecked} />
              <Row k="Findings" v={l2.findings.length} tone={l2.findings.length ? 'text-ops-red' : 'text-ops-green'} />
              {l2.findings.slice(0, 4).map((f, i) => (
                <div key={i} className="border-l-2 border-ops-red bg-ops-red/5 px-2 py-1 text-[10px] text-mute">
                  <span className="font-bold text-ops-red">{f.ruleId}</span> {f.name} <span className="text-dim">· line {f.line}</span>
                </div>
              ))}
              {l2.findings.length > 4 && <div className="text-[10px] text-dim">+{l2.findings.length - 4} more</div>}
            </>
          ) : (
            <p className="text-dim">Every patch is scanned line by line. One match blocks deployment. The same engine runs again inside the MCP tool and the sandbox.</p>
          )}
        </Layer>

        <Layer
          n={3}
          title="LLM-as-a-Judge Critic"
          subtitle={`Semantic review · blocks below ${threshold}%`}
          icon={Gavel}
          pill={<Pill tone={l3Pill[1]}>{l3Pill[0]}</Pill>}
          blockedHere={blockedBy === 'L3'}
          footer={l3 ? `${l3.judge} · ${l3.durationMs} ms${l3.llmScore != null ? ` · LLM ${l3.llmScore} / heuristic ${l3.heuristicScore}` : ''}` : 'Gemini judge, min-combined with a deterministic critic'}
        >
          {l3 ? (
            <>
              <Gauge score={l3.score} threshold={threshold} blocked={l3.blocked} />
              <div className="space-y-1.5 pt-1">
                {l3.risks.map((r) => (
                  <div key={r.key} title={r.notes.join(', ')}>
                    <div className="flex justify-between text-[10px]">
                      <span className="text-mute">{r.label}</span>
                      <span className={r.risk >= 50 ? 'text-ops-red' : r.risk > 0 ? 'text-ops-amber' : 'text-dim'}>{r.risk}</span>
                    </div>
                    <div className="h-1 bg-line">
                      <motion.div className="h-1" style={{ background: r.risk >= 50 ? '#EF4444' : r.risk > 0 ? '#F59E0B' : '#10B981' }} initial={false} animate={{ width: `${Math.max(r.risk, 2)}%` }} />
                    </div>
                  </div>
                ))}
              </div>
              <p className="pt-1 text-[10px] leading-snug text-mute">{l3.summary}</p>
            </>
          ) : (
            <p className="text-dim">An independent reviewer scores every generated patch 0 to 100 and returns a five-way risk breakdown. Deployment is blocked automatically under {threshold}%.</p>
          )}
        </Layer>
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-line px-4 py-2 text-[10px] text-dim">
        <span className="font-semibold uppercase tracking-widest">Blocked so far</span>
        {[['L1', lb.l1], ['L2', lb.l2], ['L3', lb.l3]].map(([k, v]) => (
          <Fragment key={k}>
            <span><span className="text-ink">{k}</span> <span className={v ? 'font-bold text-ops-red' : ''}>{v}</span></span>
          </Fragment>
        ))}
        <span className="ml-auto">{guardrails?.scans ?? 0} patch scans this session</span>
      </div>
    </Panel>
  );
}
