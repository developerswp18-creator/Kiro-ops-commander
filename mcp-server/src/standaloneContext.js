/**
 * Default environment when the MCP server runs on its own over stdio (e.g. from Kiro IDE).
 * Logs are synthesized from the incident scenarios; deployments are recorded in memory.
 */
import { randomUUID } from 'node:crypto';
import { SCENARIOS, NORMAL_ENDPOINTS } from '../../server/src/core/scenarios.js';
import { analyzeStackTrace } from '../../server/src/core/gemini.js';
import { judgePatch } from '../../server/src/core/judge.js';

const deployments = [];

function synthLogs(logGroup, limit) {
  const service = logGroup.split('/').pop();
  const scenario = Object.values(SCENARIOS).find((s) => s.service === service && !s.noOutage);
  const now = Date.now();
  const events = [];
  for (let i = 0; i < limit; i++) {
    const [method, path] = NORMAL_ENDPOINTS[i % NORMAL_ENDPOINTS.length];
    events.push({ timestamp: new Date(now - (limit - i) * 1000).toISOString(), level: 'info', message: `${method} ${path} 200 ${20 + ((i * 7) % 60)}ms service=${service}` });
  }
  if (scenario) {
    scenario.errorLogs.forEach((m, i) =>
      events.push({ timestamp: new Date(now - (4 - i) * 500).toISOString(), level: m.startsWith('WARN') ? 'warn' : 'error', message: m }),
    );
  }
  return { events, stackTraces: scenario ? [scenario.stackTrace] : [] };
}

export function createStandaloneContext() {
  return {
    async fetchLogs({ logGroup, level, filterPattern, limit }) {
      const out = synthLogs(logGroup, limit);
      const rank = { info: 0, warn: 1, error: 2 };
      let events = out.events.filter((e) => level === 'all' || rank[e.level] >= rank[level]);
      if (filterPattern) events = events.filter((e) => e.message.toLowerCase().includes(filterPattern.toLowerCase()));
      return { events: events.slice(-limit), stackTraces: out.stackTraces };
    },
    async analyze({ stackTrace, service }) {
      return analyzeStackTrace({ stackTrace, service });
    },
    async judge({ patch, filePath }) {
      return judgePatch({ patch, filePath });
    },
    async deploy({ service, filePath }) {
      const record = { deploymentId: `dep-${randomUUID().slice(0, 8)}`, service, filePath, strategy: 'canary 10% -> 100%', healthCheck: 'pass', at: new Date().toISOString() };
      deployments.push(record);
      return record;
    },
  };
}
