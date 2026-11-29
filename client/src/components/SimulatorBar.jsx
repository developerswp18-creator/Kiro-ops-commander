import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Bug, ChevronDown, Database, Flame, Loader2, RotateCcw, ShieldAlert, Stethoscope } from 'lucide-react';
import { Panel } from './ui.jsx';
import { api } from '../lib/api.js';

const ACTIONS = [
  { type: 'memory_leak', n: 1, label: 'Inject Memory Leak', hint: 'orders-service heap climbs', icon: Bug, tone: 'amber' },
  { type: 'sql_deadlock', n: 2, label: 'Trigger SQL Deadlock', hint: 'payments-service 40P01', icon: Database, tone: 'amber' },
  { type: 'ddos', n: 3, label: 'Simulate DDoS Spike', hint: '48k req/s on api-gateway', icon: Flame, tone: 'amber' },
  { type: 'malicious_patch', n: 4, label: 'Test Guardrail (Inject Malicious Patch)', hint: 'rm -rf, DROP TABLE, eval…', icon: ShieldAlert, tone: 'red' },
];

const MAX_INPUT = 8000;
const MIN_INPUT = 10;
const SAMPLES = [
  {
    label: 'Null reference',
    text: "TypeError: Cannot read properties of undefined (reading 'id')\n    at getUser (/srv/app/users.js:12:20)\n    at handler (/srv/app/routes.js:40:5)",
  },
  {
    label: 'Buggy code',
    text: "async function fetchAll(ids) {\n  const out = [];\n  for (const id of ids) {\n    out.push(await db.get(id)); // N+1 sequential queries, times out under load\n  }\n  return out;\n}",
  },
];

function CustomHealer({ agent, notify }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const len = text.trim().length;
  const tooShort = len < MIN_INPUT;
  const running = agent?.busy;

  const submit = async () => {
    setBusy(true);
    setSent(false);
    try {
      await api('/incident', { method: 'POST', body: { input: text } });
      setSent(true);
    } catch (e) {
      notify(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="border-t border-line">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-raised"
      >
        <Stethoscope size={14} className="text-ops-amber" />
        <span className="text-xs font-bold text-ink">Custom Stack Trace / Error Healer</span>
        <span className="hidden text-[10px] text-dim sm:inline">Paste ANY error log or buggy code. Gemini + MCP diagnose it live.</span>
        <ChevronDown size={14} className={`ml-auto text-mute transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
            <div className="space-y-3 px-4 pb-4">
              <textarea
                value={text}
                onChange={(e) => {
                  setText(e.target.value.slice(0, MAX_INPUT));
                  setSent(false);
                }}
                rows={7}
                spellCheck={false}
                aria-label="Custom error log or buggy code"
                placeholder={"Paste a stack trace, error log or buggy code snippet…\n\nTypeError: Cannot read properties of undefined (reading 'id')\n    at getUser (/srv/app/users.js:12:20)"}
                className="w-full resize-y border border-line-hi bg-carbon px-3 py-2 text-[11px] leading-relaxed text-ink outline-none placeholder:text-dim focus:border-ops-amber"
              />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={submit}
                  disabled={busy || running || tooShort}
                  className="flex items-center gap-2 bg-ops-amber px-4 py-2 text-[11px] font-bold uppercase tracking-wider text-carbon hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {busy ? <Loader2 size={13} className="animate-spin" /> : <Stethoscope size={13} />}
                  Analyze &amp; Heal Custom Error
                </button>
                {SAMPLES.map((s) => (
                  <button key={s.label} type="button" onClick={() => { setText(s.text); setSent(false); }} className="border border-line-hi px-2.5 py-2 text-[10px] font-semibold uppercase tracking-wider text-mute hover:border-ops-amber hover:text-ink">
                    Load sample: {s.label}
                  </button>
                ))}
                <span className="ml-auto text-[10px] tabular-nums text-dim">{len}/{MAX_INPUT}</span>
              </div>
              {running && !sent && <p className="text-[10px] text-ops-amber">An incident is in progress. Wait for the agent to finish or reset the console.</p>}
              {sent && <p className="text-[10px] text-ops-green">Dispatched. Watch the pipeline, MCP inspector and code diff below.</p>}
              {!tooShort || len === 0 ? null : <p className="text-[10px] text-dim">Enter at least {MIN_INPUT} characters.</p>}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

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
      <CustomHealer agent={agent} notify={notify} />
    </Panel>
  );
}
