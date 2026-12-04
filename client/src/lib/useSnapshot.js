import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { recordFinished } from './runState.js';
import { useAuth } from './auth.jsx';

const MAX_LOGS = 160;
const MAX_MCP = 60;

/** Polls the backend every second, merging cursor-based log / MCP event deltas. */
export function useSnapshot() {
  const { token } = useAuth();
  const [snap, setSnap] = useState(null);
  const [logs, setLogs] = useState([]);
  const [mcp, setMcp] = useState([]);
  const [online, setOnline] = useState(true);
  const cursors = useRef({ logs: 0, mcp: 0 });
  const busy = useRef(false);

  const poll = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const s = await api(`/snapshot?logs=${cursors.current.logs}&mcp=${cursors.current.mcp}`);
      // Backend restarted: ids restarted too. Resync from scratch.
      if (s.cursors.logs < cursors.current.logs || s.cursors.mcp < cursors.current.mcp) {
        cursors.current = { logs: 0, mcp: 0 };
        setLogs([]);
        setMcp([]);
      } else {
        cursors.current = s.cursors;
        if (s.logs.length) setLogs((prev) => [...prev, ...s.logs].slice(-MAX_LOGS));
        if (s.mcpEvents.length) setMcp((prev) => [...prev, ...s.mcpEvents].slice(-MAX_MCP));
      }
      if (s.mode === 'stateless') recordFinished(s.agent);
      setSnap(s);
      setOnline(true);
    } catch {
      setOnline(false);
    } finally {
      busy.current = false;
    }
  }, []);

  useEffect(() => {
    if (!token) return undefined;
    poll();
    const id = setInterval(poll, 1000);
    return () => clearInterval(id);
  }, [token, poll]);

  return { snap, logs, mcp, online, refresh: poll };
}
