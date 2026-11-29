import { useEffect, useRef, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Terminal, Waypoints } from 'lucide-react';
import { Panel } from './ui.jsx';

const LEVEL = { info: 'text-mute', warn: 'text-ops-amber', error: 'text-ops-red' };
const SOURCE = { http: 'HTTP', cluster: 'CLUSTER', agent: 'AGENT' };
const time = (ts) => new Date(ts).toLocaleTimeString('en-GB', { hour12: false });

function useAutoScroll(dep) {
  const ref = useRef(null);
  const stick = useRef(true);
  useEffect(() => {
    const el = ref.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [dep]);
  const onScroll = () => {
    const el = ref.current;
    if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  };
  return { ref, onScroll };
}

function Terminal_({ logs }) {
  const { ref, onScroll } = useAutoScroll(logs.length ? logs[logs.length - 1].id : 0);
  return (
    <div ref={ref} onScroll={onScroll} className="h-80 overflow-y-auto bg-carbon px-3 py-2 text-[11px] leading-[1.55]" role="log" aria-label="Backend HTTP logs">
      {logs.length === 0 && <div className="text-dim">Waiting for backend logs…</div>}
      {logs.map((l) => (
        <div key={l.id} className={`log-line flex gap-2 whitespace-pre-wrap break-all ${LEVEL[l.level] ?? 'text-mute'}`}>
          <span className="shrink-0 text-dim">{time(l.ts)}</span>
          <span className={`w-14 shrink-0 text-[10px] ${l.source === 'agent' ? 'text-ops-amber' : 'text-dim'}`}>{SOURCE[l.source] ?? l.source}</span>
          <span>{l.message}</span>
        </div>
      ))}
    </div>
  );
}

function RpcEvent({ ev, initiallyOpen }) {
  const [open, setOpen] = useState(initiallyOpen);
  const isReq = ev.direction === 'request';
  const err = !isReq && ev.rpc.result?.isError;
  const Arrow = isReq ? ArrowUpRight : ArrowDownLeft;
  const color = isReq ? 'text-ops-amber' : err ? 'text-ops-red' : 'text-ops-green';
  const body = isReq
    ? JSON.stringify(ev.rpc, null, 2)
    : `${JSON.stringify({ jsonrpc: ev.rpc.jsonrpc, id: ev.rpc.id, result: { isError: ev.rpc.result.isError, content: '[text ↓]' } }, null, 2)}\n\n${ev.rpc.result.content[0].text}`;
  return (
    <div className="log-line border-b border-line">
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[11px] hover:bg-raised">
        <Arrow size={12} className={color} />
        <span className={`font-bold ${color}`}>{isReq ? 'REQUEST' : err ? 'ERROR' : 'RESPONSE'}</span>
        <span className="truncate text-ink">{ev.tool}</span>
        <span className="ml-auto shrink-0 text-dim">{ev.durationMs != null ? `${ev.durationMs}ms · ` : ''}{time(ev.ts)}</span>
      </button>
      {open && <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words bg-carbon px-3 py-2 text-[10.5px] leading-relaxed text-mute">{body}</pre>}
    </div>
  );
}

function McpInspector({ events }) {
  const { ref, onScroll } = useAutoScroll(events.length ? events[events.length - 1].id : 0);
  return (
    <div ref={ref} onScroll={onScroll} className="h-80 overflow-y-auto bg-carbon">
      {events.length === 0 && <div className="px-3 py-2 text-[11px] text-dim">No MCP traffic yet. Trigger an incident to watch get_live_cloudwatch_logs → analyze_stack_trace → apply_hotfix_patch.</div>}
      {events.map((ev, i) => (
        <RpcEvent key={ev.id} ev={ev} initiallyOpen={i >= events.length - 2} />
      ))}
    </div>
  );
}

export default function Consoles({ logs, mcp }) {
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <Panel title="Live Terminal · Backend HTTP Logs" icon={Terminal} right={<span className="text-[10px] text-ops-green">● STREAMING</span>}>
        <Terminal_ logs={logs} />
      </Panel>
      <Panel title="MCP JSON-RPC Inspector" icon={Waypoints} right={<span className="text-[10px] text-dim">tools/call</span>}>
        <McpInspector events={mcp} />
      </Panel>
    </div>
  );
}
