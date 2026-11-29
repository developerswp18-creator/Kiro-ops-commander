/**
 * In-process MCP bridge. Executes the exact same tool handlers the standalone MCP server exposes
 * and records JSON-RPC 2.0 request/response envelopes so the dashboard can inspect them live.
 */
import { runTool, listToolMeta } from '../../mcp-server/src/tools.js';

export class McpBridge {
  /** @param {{events: import('./ring.js').Ring, ctx: object}} deps */
  constructor({ events, ctx }) {
    this.events = events;
    this.ctx = ctx;
    this.rpcId = 100;
  }

  tools() {
    return listToolMeta();
  }

  async callTool(name, args) {
    const id = ++this.rpcId;
    const started = Date.now();
    this.events.push({
      ts: started,
      direction: 'request',
      tool: name,
      rpc: { jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } },
    });
    const result = await runTool(name, args, this.ctx);
    this.events.push({
      ts: Date.now(),
      direction: 'response',
      tool: name,
      durationMs: Date.now() - started,
      rpc: {
        jsonrpc: '2.0',
        id,
        result: { isError: result.isError, content: [{ type: 'text', text: summarize(result.data) }] },
      },
    });
    return result;
  }
}

/** Keep inspector payloads readable: truncate large string fields. */
function summarize(data) {
  const seen = JSON.stringify(
    data,
    (_k, v) => (typeof v === 'string' && v.length > 360 ? `${v.slice(0, 360)}… [+${v.length - 360} chars]` : v),
    2,
  );
  return seen.length > 3500 ? `${seen.slice(0, 3500)}\n… [truncated]` : seen;
}
