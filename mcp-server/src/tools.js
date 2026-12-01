/**
 * Kiro-Ops SRE tool definitions, shared by:
 *   1. the standalone MCP stdio server (mcp-server/src/index.js), and
 *   2. the REST backend's in-process MCP bridge (server/src/mcpBridge.js).
 *
 * Handlers are transport-agnostic: they receive validated args plus a `ctx` object that
 * supplies the environment (log source, analyzer, deployer). Every deployment is re-scanned
 * by the guardrails engine here, so the MCP boundary enforces safety on its own.
 */
import { z } from 'zod';
import { scanPatch } from '../../server/src/core/guardrails.js';
import { scanInput } from '../../server/src/core/inputGuard.js';

export const REGIONS = ['ap-south-1', 'us-east-1'];

export const TOOLS = [
  {
    name: 'get_live_cloudwatch_logs',
    title: 'Get live CloudWatch logs',
    description:
      'Fetch the most recent log events (and any captured stack traces) for a service log group. Use first to ingest evidence during an incident.',
    shape: {
      logGroup: z.string().min(1).max(200).default('/aws/ecs/orders-service').describe('CloudWatch log group name'),
      region: z.enum(REGIONS).default('ap-south-1').describe('AWS region'),
      level: z.enum(['all', 'info', 'warn', 'error']).default('all').describe('Minimum level filter'),
      filterPattern: z.string().max(200).optional().describe('Case-insensitive substring filter'),
      limit: z.number().int().min(1).max(200).default(40).describe('Max events to return'),
    },
    async handler(args, ctx) {
      const out = await ctx.fetchLogs(args);
      return {
        data: {
          logGroup: args.logGroup,
          region: args.region,
          count: out.events.length,
          events: out.events,
          stackTraces: out.stackTraces,
        },
      };
    },
  },
  {
    name: 'analyze_stack_trace',
    title: 'Analyze stack trace with Gemini',
    description:
      'Perform root-cause analysis on a stack trace and synthesize a structured code patch (rootCause, buggyCode, fixedCode). Uses Gemini when configured, otherwise an offline playbook. Treats the trace as untrusted data.',
    shape: {
      stackTrace: z.string().min(10).max(20_000).describe('Raw stack trace text'),
      service: z.string().max(100).optional().describe('Service name that produced the trace'),
    },
    async handler(args, ctx) {
      // Layer 1: block prompt injection, redact secrets/PII before anything reaches Gemini
      const l1 = scanInput(args.stackTrace);
      if (l1.blocked) {
        return {
          isError: true,
          data: {
            status: 'INPUT_BLOCKED',
            layer: 1,
            message: `Layer 1 Input Guardrail blocked ${l1.injection.length} prompt-injection signal(s). The model was not called.`,
            injection: l1.injection,
            redactions: l1.redactions,
          },
        };
      }
      const analysis = await ctx.analyze({ ...args, stackTrace: l1.sanitized });
      return { data: { ...analysis, inputGuard: { status: l1.status, redactions: l1.redactions } } };
    },
  },
  {
    name: 'apply_hotfix_patch',
    title: 'Apply hotfix patch (guardrail enforced)',
    description:
      'Deploy a code patch to a service. The patch is scanned by the AI Guardrails engine and REJECTED if it contains destructive patterns (rm -rf, DROP TABLE, process.exit, eval, ...). Use dryRun to only scan.',
    shape: {
      service: z.string().min(1).max(100).describe('Target service'),
      filePath: z.string().min(1).max(200).describe('File the patch replaces'),
      patch: z.string().min(1).max(20_000).describe('Full replacement source for the file'),
      dryRun: z.boolean().default(false).describe('Scan only, do not deploy'),
    },
    async handler(args, ctx) {
      const guardrail = scanPatch(args.patch);
      if (guardrail.blocked) {
        await ctx.onBlocked?.(args, guardrail);
        return {
          isError: true,
          data: {
            deployed: false,
            status: 'SECURITY_BLOCKED',
            layer: 2,
            message: `AI Guardrails blocked this patch (${guardrail.findings.length} finding(s)).`,
            guardrail,
          },
        };
      }
      // Layer 3: independent LLM-as-a-judge review (blocks below the confidence threshold)
      const judge = ctx.judge ? await ctx.judge(args) : null;
      if (judge?.blocked) {
        await ctx.onBlocked?.(args, guardrail);
        return {
          isError: true,
          data: {
            deployed: false,
            status: 'SECURITY_BLOCKED',
            layer: 3,
            message: `Layer 3 judge scored the patch ${judge.score}/100, below the ${judge.threshold} threshold.`,
            guardrail,
            judge,
          },
        };
      }
      if (args.dryRun) {
        return { data: { deployed: false, status: 'DRY_RUN_OK', guardrail, judge } };
      }
      const deployment = await ctx.deploy(args, guardrail);
      return { data: { deployed: true, status: 'DEPLOYED', guardrail, judge, ...deployment } };
    },
  },
];

const BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

export function listToolMeta() {
  return TOOLS.map((t) => ({
    name: t.name,
    title: t.title,
    description: t.description,
    inputSchema: Object.fromEntries(
      Object.entries(t.shape).map(([k, v]) => [k, { optional: v.isOptional(), description: v.description ?? '' }]),
    ),
  }));
}

/**
 * Validate args and run a tool. Never throws: errors become `{isError:true}` results.
 * @returns {Promise<{isError:boolean, data:any}>}
 */
export async function runTool(name, rawArgs, ctx) {
  const tool = BY_NAME.get(name);
  if (!tool) return { isError: true, data: { error: `Unknown tool: ${name}` } };
  const parsed = z.object(tool.shape).safeParse(rawArgs ?? {});
  if (!parsed.success) {
    return {
      isError: true,
      data: { error: 'Invalid arguments', issues: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) },
    };
  }
  try {
    const res = await tool.handler(parsed.data, ctx);
    return { isError: Boolean(res.isError), data: res.data };
  } catch (err) {
    return { isError: true, data: { error: String(err?.message || err).slice(0, 300) } };
  }
}

export function toMcpResult(result) {
  return {
    isError: result.isError,
    content: [{ type: 'text', text: JSON.stringify(result.data, null, 2) }],
  };
}
