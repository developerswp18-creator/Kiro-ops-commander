import { motion } from 'framer-motion';
import { Bot, Check, FileSearch, GitPullRequest, Rocket, ScrollText, ShieldCheck, X } from 'lucide-react';
import { Panel } from './ui.jsx';

const ICONS = { ingest: ScrollText, analyze: FileSearch, guardrail: ShieldCheck, deploy: GitPullRequest };
const STYLE = {
  pending: { ring: 'border-line-hi text-dim', text: 'text-dim', chip: 'border-line-hi text-dim', label: 'PENDING' },
  active: { ring: 'border-ops-amber text-ops-amber', text: 'text-ink', chip: 'border-ops-amber/60 text-ops-amber', label: 'RUNNING' },
  done: { ring: 'border-ops-green bg-ops-green/10 text-ops-green', text: 'text-ink', chip: 'border-ops-green/60 text-ops-green', label: 'PASSED' },
  failed: { ring: 'border-ops-red bg-ops-red/10 text-ops-red', text: 'text-ops-red', chip: 'border-ops-red/60 text-ops-red', label: 'BLOCKED' },
  skipped: { ring: 'border-line text-dim', text: 'text-dim line-through', chip: 'border-line text-dim', label: 'SKIPPED' },
};

const fmtMs = (ms) => (ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${ms.toFixed(ms < 10 ? 1 : 0)} ms`);

function Mini({ ok, children }) {
  const tone = ok === true ? 'border-ops-green/50 text-ops-green' : ok === false ? 'border-ops-red/60 text-ops-red' : 'border-line-hi text-dim';
  return <span className={`border px-1.5 py-0.5 text-[9px] font-bold ${tone}`}>{children}</span>;
}

function Extras({ step, agent }) {
  const g = agent.guardrails ?? {};
  if (step.key === 'guardrail' && (g.l1 || g.l2 || g.l3)) {
    return (
      <div className="mt-2 flex flex-wrap gap-1">
        <Mini ok={g.l1 ? !g.l1.blocked : null}>L1 {g.l1?.status ?? '…'}</Mini>
        <Mini ok={g.l2 ? g.l2.passed : null}>L2 {g.l2 ? (g.l2.passed ? 'PASS' : 'BLOCK') : '…'}</Mini>
        <Mini ok={g.l3 ? g.l3.passed : null}>L3 {g.l3 ? `${g.l3.score}%` : '…'}</Mini>
      </div>
    );
  }
  if (step.key === 'deploy' && (agent.sandbox || agent.pr)) {
    return (
      <div className="mt-2 flex flex-wrap gap-1">
        {agent.sandbox && <Mini ok={agent.sandbox.ok}>SANDBOX {agent.sandbox.ok ? '✓' : '✗'}</Mini>}
        {agent.pr && <Mini ok>PR {agent.pr.commitSha.slice(0, 7)}</Mini>}
      </div>
    );
  }
  return null;
}

export default function Pipeline({ agent, now }) {
  const steps = agent?.steps ?? [];
  const status = agent?.status ?? 'idle';
  const badge =
    status === 'running' ? ['AGENT ACTIVE', 'text-ops-amber'] : status === 'resolved' ? ['RESOLVED', 'text-ops-green'] : status === 'blocked' ? ['BLOCKED BY GUARDRAILS', 'text-ops-red'] : ['STANDBY', 'text-dim'];
  const totalWork = steps.reduce((a, s) => a + (s.ms || 0), 0);
  const wall = agent?.startedAt ? (agent.endedAt ?? now ?? Date.now()) - agent.startedAt : 0;

  return (
    <Panel
      title="4-Stage Runtime Remediation Pipeline"
      icon={Bot}
      right={
        <div className="flex items-center gap-4 text-[10px]">
          {agent?.startedAt && (
            <span className="text-dim tabular-nums">
              exec <span className="text-ink">{fmtMs(totalWork)}</span> · wall <span className="text-ink">{(wall / 1000).toFixed(1)}s</span>
            </span>
          )}
          <span className={`font-bold tracking-widest ${badge[1]}`}>{badge[0]}</span>
        </div>
      }
    >
      <ol className="grid gap-px bg-line md:grid-cols-4">
        {steps.map((s, i) => {
          const st = STYLE[s.status] ?? STYLE.pending;
          const Icon = ICONS[s.key] ?? Rocket;
          const live = s.status === 'active' && s.startedAt && now ? now - s.startedAt : null;
          return (
            <li key={s.key} className="relative bg-panel p-4">
              <div className="flex items-center gap-3">
                <motion.span
                  layout
                  className={`relative grid h-9 w-9 shrink-0 place-items-center border ${st.ring}`}
                  animate={s.status === 'active' ? { opacity: [1, 0.55, 1] } : { opacity: 1 }}
                  transition={s.status === 'active' ? { repeat: Infinity, duration: 1.1 } : {}}
                >
                  {s.status === 'done' ? <Check size={16} /> : s.status === 'failed' ? <X size={16} /> : <Icon size={16} />}
                </motion.span>
                <div className="min-w-0">
                  <div className="text-[10px] tracking-widest text-dim">{(s.stage ?? `STAGE ${i + 1}`).toUpperCase()}</div>
                  <div className={`text-xs font-bold leading-tight ${st.text}`}>{s.label}</div>
                </div>
              </div>

              <div className="mt-3 flex items-center justify-between">
                <span className={`border px-1.5 py-0.5 text-[9px] font-extrabold tracking-[0.14em] ${st.chip}`}>{st.label}</span>
                <span className="text-right tabular-nums">
                  <span className={`text-sm font-extrabold ${s.status === 'pending' || s.status === 'skipped' ? 'text-dim' : 'text-ink'}`}>
                    {s.status === 'pending' ? '-' : s.status === 'skipped' ? '-' : fmtMs(s.ms || 0)}
                  </span>
                  <span className="block text-[9px] text-dim">
                    {s.wallMs != null && s.status !== 'skipped' ? `wall ${(s.wallMs / 1000).toFixed(1)}s` : live != null ? `elapsed ${(live / 1000).toFixed(1)}s` : ''}
                  </span>
                </span>
              </div>

              <div className="mt-2 h-px w-full bg-line">
                <motion.div
                  className={`h-px ${s.status === 'failed' ? 'bg-ops-red' : s.status === 'done' ? 'bg-ops-green' : 'bg-ops-amber'}`}
                  initial={false}
                  animate={{ width: s.status === 'pending' || s.status === 'skipped' ? '0%' : s.status === 'active' ? '60%' : '100%' }}
                  transition={{ duration: s.status === 'active' ? 2.5 : 0.4 }}
                />
              </div>
              <div className="mt-2 min-h-8 text-[10.5px] leading-snug text-mute">{s.detail || (s.status === 'pending' ? <code className="text-dim">{s.tool}</code> : '')}</div>
              <Extras step={s} agent={agent} />
            </li>
          );
        })}
      </ol>
      <div className="border-t border-line px-4 py-1.5 text-[9.5px] text-dim">
        {agent?.timing === 'modeled'
          ? 'exec = modelled work time (stateless serverless mode: identical on every instance). wall = elapsed time including demo pacing.'
          : 'exec = measured work time (tool calls, scans, Gemini, sandbox). wall = elapsed time including demo pacing between stages.'}
      </div>
    </Panel>
  );
}
