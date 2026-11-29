import { motion } from 'framer-motion';
import { Check, FileSearch, Rocket, ScrollText, ShieldCheck, X, Bot } from 'lucide-react';
import { Panel } from './ui.jsx';

const ICONS = { ingest: ScrollText, analyze: FileSearch, guardrail: ShieldCheck, deploy: Rocket };
const STYLE = {
  pending: { ring: 'border-line-hi text-dim', text: 'text-dim' },
  active: { ring: 'border-ops-amber text-ops-amber', text: 'text-ink' },
  done: { ring: 'border-ops-green bg-ops-green/10 text-ops-green', text: 'text-ink' },
  failed: { ring: 'border-ops-red bg-ops-red/10 text-ops-red', text: 'text-ops-red' },
  skipped: { ring: 'border-line text-dim', text: 'text-dim line-through' },
};

export default function Pipeline({ agent }) {
  const steps = agent?.steps ?? [];
  const status = agent?.status ?? 'idle';
  const badge =
    status === 'running' ? ['AGENT ACTIVE', 'text-ops-amber'] : status === 'resolved' ? ['RESOLVED', 'text-ops-green'] : status === 'blocked' ? ['BLOCKED BY GUARDRAILS', 'text-ops-red'] : ['STANDBY', 'text-dim'];
  return (
    <Panel title="Autonomous AI Agent Pipeline" icon={Bot} right={<span className={`text-[10px] font-bold tracking-widest ${badge[1]}`}>{badge[0]}</span>}>
      <ol className="grid gap-px bg-line md:grid-cols-4">
        {steps.map((s, i) => {
          const st = STYLE[s.status] ?? STYLE.pending;
          const Icon = ICONS[s.key];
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
                  <div className="text-[10px] tracking-widest text-dim">STEP {i + 1}</div>
                  <div className={`text-xs font-bold leading-tight ${st.text}`}>{s.label}</div>
                </div>
              </div>
              <div className="mt-3 h-px w-full bg-line">
                <motion.div
                  className={`h-px ${s.status === 'failed' ? 'bg-ops-red' : s.status === 'done' ? 'bg-ops-green' : 'bg-ops-amber'}`}
                  initial={false}
                  animate={{ width: s.status === 'pending' || s.status === 'skipped' ? '0%' : s.status === 'active' ? '60%' : '100%' }}
                  transition={{ duration: s.status === 'active' ? 2.5 : 0.4 }}
                />
              </div>
              <div className="mt-2 min-h-8 text-[10.5px] leading-snug text-mute">{s.detail || (s.status === 'pending' ? <code className="text-dim">{s.tool}</code> : '')}</div>
            </li>
          );
        })}
      </ol>
    </Panel>
  );
}
