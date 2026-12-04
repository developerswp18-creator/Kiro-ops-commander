#!/usr/bin/env node
/**
 * Kiro-Ops MCP Server (stdio transport).
 * Exposes: get_live_cloudwatch_logs, analyze_stack_trace, apply_hotfix_patch.
 * NOTE: stdout is reserved for the JSON-RPC protocol. All diagnostics go to stderr.
 */
import { loadRootEnv } from './loadEnv.js';
loadRootEnv();

const { McpServer } = await import('@modelcontextprotocol/sdk/server/mcp.js');
const { StdioServerTransport } = await import('@modelcontextprotocol/sdk/server/stdio.js');
const { TOOLS, runTool, toMcpResult } = await import('../../server/src/mcpTools.js');
const { createStandaloneContext } = await import('./standaloneContext.js');

const ctx = createStandaloneContext();
const server = new McpServer({ name: 'kiro-ops-sre', version: '1.0.0' });

for (const tool of TOOLS) {
  server.registerTool(
    tool.name,
    { title: tool.title, description: tool.description, inputSchema: tool.shape },
    async (args) => toMcpResult(await runTool(tool.name, args, ctx)),
  );
}

process.on('unhandledRejection', (e) => console.error('[mcp] unhandledRejection', e));
process.on('uncaughtException', (e) => console.error('[mcp] uncaughtException', e));

await server.connect(new StdioServerTransport());
console.error('[kiro-ops-mcp] ready on stdio with tools:', TOOLS.map((t) => t.name).join(', '));
