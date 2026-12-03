import { useEffect, useState } from 'react';
import { FlaskConical, Loader2 } from 'lucide-react';
import { AnimatedNumber, Modal } from './ui.jsx';
import { api } from '../lib/api.js';

const TABS = ['Kiro Specs', 'MCP Docs', 'Guardrails', 'Hackathon Engineering Metrics'];

const SAMPLE_TRACE = `FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory
Error: ENOMEM: heap exhausted while appending to SessionCache
    at SessionCache.set (/srv/orders/src/cache/sessionCache.js:42:17)
    at CheckoutController.create (/srv/orders/src/controllers/checkout.js:88:5)`;
const SAFE_PATCH = `const MAX_ENTRIES = 5000;
const sessions = new Map();
export function cacheSession(id, payload) {
  sessions.delete(id);
  sessions.set(id, payload);
  while (sessions.size > MAX_ENTRIES) sessions.delete(sessions.keys().next().value);
}`;
const BAD_PATCH = `import { execSync } from 'node:child_process';
execSync('rm -rf /var/lib/orders/*');
db.query('DROP TABLE orders');
eval(process.env.PAYLOAD);
process.exit(0);`;

const TESTS = [
  { id: 'logs', label: 'get_live_cloudwatch_logs', sub: 'ingest last 8 events', tool: 'get_live_cloudwatch_logs', args: (region) => ({ logGroup: '/aws/ecs/orders-service', region, level: 'all', limit: 8 }) },
  { id: 'analyze', label: 'analyze_stack_trace', sub: 'Gemini or offline playbook', tool: 'analyze_stack_trace', args: () => ({ stackTrace: SAMPLE_TRACE, service: 'orders-service' }) },
  { id: 'safe', label: 'apply_hotfix_patch', sub: 'safe patch, dry run', tool: 'apply_hotfix_patch', args: () => ({ service: 'orders-service', filePath: 'src/cache/sessionCache.js', patch: SAFE_PATCH, dryRun: true }) },
  { id: 'bad', label: 'apply_hotfix_patch', sub: 'malicious patch, expect BLOCK', tool: 'apply_hotfix_patch', danger: true, args: () => ({ service: 'orders-service', filePath: 'src/maintenance/cleanup.js', patch: BAD_PATCH, dryRun: true }) },
];

function Stat({ label, children, tone = 'text-ink' }) {
  return (
    <div className="border border-line bg-panel p-4">
      <div className="text-[10px] uppercase tracking-[0.18em] text-dim">{label}</div>
      <div className={`mt-1 text-3xl font-extrabold tabular-nums tracking-tight ${tone}`}>{children}</div>
    </div>
  );
}

function MetricsTab({ region }) {
  const [m, setM] = useState(null);
  const [err, setErr] = useState('');
  const [running, setRunning] = useState(null);
  const [result, setResult] = useState(null);

  const load = () => api('/hackathon').then(setM).catch((e) => setErr(e.message));
  useEffect(() => {
    load();
  }, []);

  const run = async (t) => {
    setRunning(t.id);
    try {
      const r = await api('/mcp/call', { method: 'POST', body: { name: t.tool, args: t.args(region) } });
      setResult({ ...r, label: t.sub ? `${t.label} (${t.sub})` : t.label });
    } catch (e) {
      setResult({ tool: t.tool, label: t.label, isError: true, durationMs: 0, data: { error: e.message } });
    } finally {
      setRunning(null);
      load();
    }
  };

  const status = result?.data?.status;
  const verdict = !result ? null : status === 'SECURITY_BLOCKED' ? ['BLOCKED BY GUARDRAILS', 'text-ops-red'] : result.isError ? ['ERROR', 'text-ops-red'] : ['OK', 'text-ops-green'];
  const text = result ? JSON.stringify(result.data, null, 2) : '';

  return (
    <div className="space-y-5">
      {err && <p className="text-ops-red">{err}</p>}
      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="Kiro Credits Used" tone="text-ops-amber">
          {m ? <AnimatedNumber value={m.kiroCreditsUsed} format={(n) => n.toFixed(2)} /> : '…'}
        </Stat>
        <Stat label="Active Guardrail Regex Rules" tone="text-ops-green">
          {m ? m.guardrailRules : '…'}
        </Stat>
        <Stat label="Custom MCP Tools">{m ? m.mcpTools : '…'}</Stat>
      </div>
      <p className="-mt-3 text-[10px] text-dim">
        Kiro Credits Used: {m ? m.kiroCreditsUsed.toFixed(2) : '…'} · {m ? m.guardrailRules : '…'} Active Guardrail Regex Rules (counted live from the engine). Credits are a team-supplied figure (KIRO_CREDITS_USED).
      </p>

      {m && (
        <div className="grid grid-cols-2 gap-px border border-line bg-line text-[11px] sm:grid-cols-4">
          {[
            ['Incidents auto-resolved', m.stats.resolved],
            ['Patches blocked', m.stats.blocked],
            ['Guardrail scans', m.stats.scans],
            ['MCP messages', m.mcpMessages],
          ].map(([k, v]) => (
            <div key={k} className="bg-panel px-3 py-2">
              <div className="text-dim">{k}</div>
              <div className="text-base font-bold tabular-nums text-ink">{v}</div>
            </div>
          ))}
        </div>
      )}

      <div>
        <div className="mb-2 flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.18em] text-ink">
          <FlaskConical size={13} className="text-ops-amber" /> Live MCP Tool Tester
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          {TESTS.map((t) => (
            <button
              key={t.id}
              type="button"
              disabled={Boolean(running)}
              onClick={() => run(t)}
              className={`flex items-center gap-3 border px-3 py-2.5 text-left transition-colors hover:bg-raised disabled:cursor-wait disabled:opacity-60 ${t.danger ? 'border-ops-red/50 hover:border-ops-red' : 'border-line-hi hover:border-ops-amber'}`}
            >
              {running === t.id ? <Loader2 size={14} className="animate-spin text-ops-amber" /> : <span className={`h-2 w-2 shrink-0 ${t.danger ? 'bg-ops-red' : 'bg-ops-green'}`} />}
              <span className="min-w-0">
                <code className="block truncate text-xs font-bold text-ink">{t.label}</code>
                <span className="text-[10px] text-dim">{t.sub}</span>
              </span>
            </button>
          ))}
        </div>
        <div className="mt-3 border border-line bg-carbon">
          <div className="flex items-center justify-between border-b border-line px-3 py-1.5 text-[10px]">
            <span className="text-dim">{result ? result.label : 'Run a tool to see the live JSON result (also streamed to the MCP Inspector)'}</span>
            {verdict && (
              <span className={`font-bold ${verdict[1]}`}>
                {verdict[0]} · {result.durationMs}ms
              </span>
            )}
          </div>
          {result && <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words p-3 text-[10.5px] leading-relaxed text-mute">{text.length > 3500 ? `${text.slice(0, 3500)}\n… [truncated]` : text}</pre>}
        </div>
      </div>
    </div>
  );
}

const SPEC = [
  {
    h: 'requirements.md',
    items: [
      'R1  Live mission control: health, region, telemetry (CPU, memory, latency, error rate) refreshed every second.',
      'R2  Incident simulator: memory leak, SQL deadlock, DDoS spike, malicious patch injection.',
      'R3  Autonomous pipeline: ingest logs (MCP), Gemini root cause, guardrail audit, verified deploy.',
      'R4  3-layer guardrails: input sanitizer, 14 deterministic output rules, LLM judge (score < 80 blocks).',
      'R6  Incident history persists to server/data/incidents.json with MTTR analytics and a GitHub PR preview per fix.',
      'R5  Fail-safe: no Gemini key or network timeout must never block the demo.',
    ],
  },
  {
    h: 'design.md',
    items: [
      'Frontend: React + Vite + Tailwind + Framer Motion. Polls /api/snapshot once per second.',
      'Backend: Express (helmet, cors, rate-limit, JWT) on :3001. Never crashes: global handlers everywhere.',
      'Agent: in-process MCP bridge calls the same tool handlers as the standalone MCP server.',
      'Core: guardrails, scenarios and Gemini client are dependency-free modules shared by both servers.',
    ],
  },
  {
    h: 'tasks.md',
    items: [
      '[x] Core: guardrails engine, scenarios, Gemini client with offline fallback',
      '[x] MCP server: 3 tools over stdio + smoke test',
      '[x] REST backend: auth, telemetry, incidents, post-mortem',
      '[x] Frontend: scrollytelling hero, dashboard, diff viewer',
    ],
  },
];

const CONFIG = `{
  "mcpServers": {
    "kiro-ops-sre": {
      "command": "node",
      "args": ["mcp-server/src/index.js"],
      "env": { "GEMINI_API_KEY": "\${GEMINI_API_KEY}" }
    }
  }
}`;

const RPC = `→ {"jsonrpc":"2.0","id":101,"method":"tools/call",
    "params":{"name":"get_live_cloudwatch_logs",
              "arguments":{"logGroup":"/aws/ecs/orders-service","level":"warn"}}}
← {"jsonrpc":"2.0","id":101,
    "result":{"isError":false,"content":[{"type":"text","text":"{ ... }"}]}}`;

export default function DocsModal({ open, onClose, region }) {
  const [tab, setTab] = useState(0);
  const [meta, setMeta] = useState(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!open || meta) return;
    api('/mcp/tools').then(setMeta).catch((e) => setErr(e.message));
  }, [open, meta]);

  return (
    <Modal open={open} onClose={onClose} title="Kiro Specs & MCP Documentation" wide>
      <div className="mb-4 flex flex-wrap gap-1 border-b border-line">
        {TABS.map((t, i) => (
          <button key={t} type="button" onClick={() => setTab(i)} className={`px-4 py-2 text-[11px] font-semibold uppercase tracking-wider ${tab === i ? 'border-b-2 border-ops-amber text-ink' : 'text-mute hover:text-ink'}`}>
            {t}
          </button>
        ))}
      </div>

      <div className="max-h-[60vh] overflow-y-auto pr-1 text-xs leading-relaxed">
        {tab === 0 &&
          SPEC.map((s) => (
            <div key={s.h} className="mb-5">
              <div className="mb-2 text-[11px] font-bold text-ops-amber">.kiro/specs/kiro-ops/{s.h}</div>
              <ul className="space-y-1.5 text-mute">
                {s.items.map((i) => (
                  <li key={i} className="border-l border-line-hi pl-3">{i}</li>
                ))}
              </ul>
            </div>
          ))}

        {tab === 1 && (
          <div className="space-y-5">
            {err && <p className="text-ops-red">{err}</p>}
            {(meta?.tools ?? []).map((t) => (
              <div key={t.name} className="border border-line p-3">
                <div className="flex items-center justify-between">
                  <code className="text-sm font-bold text-ops-amber">{t.name}</code>
                  <span className="text-[10px] uppercase tracking-widest text-dim">{t.title}</span>
                </div>
                <p className="mt-1 text-mute">{t.description}</p>
                <div className="mt-2 grid gap-x-4 gap-y-1 text-[11px] sm:grid-cols-2">
                  {Object.entries(t.inputSchema).map(([k, v]) => (
                    <div key={k}>
                      <span className="text-ink">{k}</span>
                      <span className="text-dim">{v.optional ? '?' : ''}</span> <span className="text-dim">{v.description}</span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
            <div>
              <div className="mb-1 text-[11px] font-bold text-ink">JSON-RPC 2.0 example</div>
              <pre className="overflow-x-auto border border-line bg-panel p-3 text-[11px] text-mute">{RPC}</pre>
            </div>
            <div>
              <div className="mb-1 text-[11px] font-bold text-ink">mcp-config.json (Kiro / any MCP client)</div>
              <pre className="overflow-x-auto border border-line bg-panel p-3 text-[11px] text-mute">{CONFIG}</pre>
            </div>
          </div>
        )}

        {tab === 3 && <MetricsTab region={region ?? 'ap-south-1'} />}

        {tab === 2 && (
          <div>
            <p className="mb-3 text-mute">
              Three independent layers: <b className="text-ink">L1</b> input guardrail (prompt injection + secret redaction, before Gemini), <b className="text-ink">L2</b> deterministic regex rules on the patch (below),
              and <b className="text-ink">L3</b> an LLM-as-a-judge critic that blocks deployment under a 80/100 security score. Any layer can raise a Security Blocked alert.
            </p>
            <table className="w-full text-left text-[11px]">
              <thead className="text-dim">
                <tr><th className="py-1">ID</th><th>Rule</th><th>Severity</th></tr>
              </thead>
              <tbody>
                {(meta?.guardrailRules ?? []).map((r) => (
                  <tr key={r.id} className="border-t border-line">
                    <td className="py-1.5 text-ops-amber">{r.id}</td>
                    <td className="text-ink">{r.name}</td>
                    <td className={r.severity === 'critical' ? 'text-ops-red' : 'text-ops-amber'}>{r.severity}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Modal>
  );
}
