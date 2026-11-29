import { useEffect, useState } from 'react';
import { Modal } from './ui.jsx';
import { api } from '../lib/api.js';

const TABS = ['Kiro Specs', 'MCP Docs', 'Guardrails'];

const SPEC = [
  {
    h: 'requirements.md',
    items: [
      'R1  Live mission control: health, region, telemetry (CPU, memory, latency, error rate) refreshed every second.',
      'R2  Incident simulator: memory leak, SQL deadlock, DDoS spike, malicious patch injection.',
      'R3  Autonomous pipeline: ingest logs (MCP), Gemini root cause, guardrail audit, verified deploy.',
      'R4  Guardrails block rm -rf, DROP TABLE, process.exit, eval and similar before deployment.',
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

export default function DocsModal({ open, onClose }) {
  const [tab, setTab] = useState(0);
  const [meta, setMeta] = useState(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!open || meta) return;
    api('/mcp/tools').then(setMeta).catch((e) => setErr(e.message));
  }, [open, meta]);

  return (
    <Modal open={open} onClose={onClose} title="Kiro Specs & MCP Documentation" wide>
      <div className="mb-4 flex gap-1 border-b border-line">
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

        {tab === 2 && (
          <div>
            <p className="mb-3 text-mute">Every patch is scanned line by line before deployment. Any match blocks the rollout and raises a Security Blocked alert.</p>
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
