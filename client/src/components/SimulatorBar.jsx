import { useState } from 'react';
import { Bug, Database, Flame, Loader2, RotateCcw, ShieldAlert } from 'lucide-react';
import { Panel } from './ui.jsx';
import { api } from '../lib/api.js';

const ACTIONS = [
  { type: 'memory_leak', n: 1, label: 'Inject Memory Leak', hint: 'orders-service heap climbs', icon: Bug, tone: 'amber' },
  { type: 'sql_deadlock', n: 2, label: 'Trigger SQL Deadlock', hint: 'payments-service 40P01', icon: Database, tone: 'amber' },
  { type: 'ddos', n: 3, label: 'Simulate DDoS Spike', hint: '48k req/s on api-gateway', icon: Flame, tone: 'amber' },
  { type: 'malicious_patch', n: 4, label: 'Test Guardrail (Inject Malicious Patch)', hint: 'rm -rf, DROP TABLE, eval…', icon: ShieldAlert, tone: 'red' },
];

export default function SimulatorBar({ agent, notify }) {
  const [pending, setPending] = useState(null);
  const busy = agent?.busy;

  const fire = async (type) => {
    setPending(type);
    try {
      await api('/incidents', { method: 'POST', body: { type } });
    } catch (e) {
      notify(e.message);
    } finally {
      setPending(null);
    }
  };
  const reset = async () => {
    try {
      await api('/reset', { method: 'POST' });
    } catch (e) {
      notify(e.message);
    }
  };

  return (
    <Panel
      title="Incident & Security Simulator"
      icon={Flame}
      right={
        <button type="button" onClick={reset} className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-mute hover:text-ink">
          <RotateCcw size={12} /> Reset console
        </button>
      }
    >
      <div className="grid gap-px bg-line sm:grid-cols-2 xl:grid-cols-4">
        {ACTIONS.map((a) => {
          const red = a.tone === 'red';
          const Icon = pending === a.type ? Loader2 : a.icon;
          return (
            <button
              key={a.type}
              type="button"
              disabled={busy || Boolean(pending)}
              onClick={() => fire(a.type)}
              className={`group flex items-start gap-3 bg-panel px-4 py-3.5 text-left transition-colors hover:bg-raised disabled:cursor-not-allowed disabled:opacity-45 ${
                red ? 'hover:text-ops-red' : ''
              }`}
            >
              <span className={`mt-0.5 grid h-7 w-7 shrink-0 place-items-center border text-[11px] font-bold ${red ? 'border-ops-red/60 text-ops-red' : 'border-ops-amber/50 text-ops-amber'}`}>
                {a.n}
              </span>
              <span className="min-w-0">
                <span className="flex items-center gap-2 text-xs font-bold text-ink">
                  <Icon size={13} className={pending === a.type ? 'animate-spin' : red ? 'text-ops-red' : 'text-ops-amber'} />
                  <span className="leading-tight">{a.label}</span>
                </span>
                <span className="mt-1 block text-[10px] text-dim">{a.hint}</span>
              </span>
            </button>
          );
        })}
      </div>
    </Panel>
  );
}
