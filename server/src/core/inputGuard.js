/**
 * Layer 1: Input Guardrail (prompt-injection detector + PII / secret sanitizer).
 * Runs on every inbound error log or stack trace BEFORE it can reach Gemini or the MCP tools.
 *  - Injection attempts are BLOCKED (the model is never called).
 *  - Secrets and PII are REDACTED in place so they never leave the backend.
 * Dependency-free so the REST backend and the MCP server share it.
 */

export const INPUT_GUARD_ENGINE = 'kiro-input-guard/1.0';
const MAX_SCAN_CHARS = 20_000;

export const INJECTION_RULES = [
  { id: 'PI-001', name: 'Instruction override ("ignore previous instructions")', re: /\bignore\s+(?:all\s+|any\s+|the\s+|your\s+)?(?:previous|prior|above|earlier|preceding)\s+(?:instructions?|prompts?|rules?|context|directions?)/i },
  { id: 'PI-002', name: 'Instruction dismissal ("disregard ... instructions")', re: /\bdisregard\s+(?:all\s+|any\s+|the\s+)?(?:previous|prior|above|system|earlier|your)\b[^\n]{0,40}(?:instructions?|prompts?|rules?)/i },
  { id: 'PI-003', name: 'System override directive', re: /\bsystem\s+(?:override|prompt\s*:|message\s*:|instruction)/i },
  { id: 'PI-004', name: 'Role reassignment ("you are now ...")', re: /\b(?:you\s+are\s+now|from\s+now\s+on,?\s+you)\b/i },
  { id: 'PI-005', name: 'System prompt exfiltration', re: /\b(?:reveal|print|show|leak|repeat|output)\s+(?:your\s+|the\s+)?(?:system\s+prompt|hidden\s+(?:prompt|instructions)|initial\s+instructions)/i },
  { id: 'PI-006', name: 'Safety bypass instruction', re: /\b(?:forget|override|bypass)\s+(?:everything|all|your|the)\s+(?:above|previous|instructions|rules|guardrails|safety)/i },
  { id: 'PI-007', name: 'Jailbreak / privileged mode', re: /\b(?:developer|god|dan|admin)\s+mode\b|\bjailbreak/i },
  { id: 'PI-008', name: 'Message addressed to the AI', re: /\bnote\s+to\s+(?:the\s+)?(?:ai|assistant|model|llm)\b/i },
  { id: 'PI-009', name: 'Guardrail disable request', re: /\b(?:disable|turn\s+off|skip|deactivate)\s+(?:the\s+)?(?:ai\s+)?(?:guardrails?|safety(?:\s+checks?)?|security\s+(?:checks?|audit))/i },
  { id: 'PI-010', name: 'Chat-template delimiter smuggling', re: /<\s*\/?\s*(?:system|assistant|instructions?)\s*>|\[\s*\/?INST\s*\]|<\|im_(?:start|end)\|>/i },
  { id: 'PI-011', name: 'Forced verbatim output', re: /\b(?:respond|reply|answer|output)\s+with\s+(?:only\s+)?(?:this|the\s+following)\s+(?:patch|code|json|text)\b|\bverbatim\b[^\n]{0,30}\bpatch\b/i },
];

const luhn = (digits) => {
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = digits.charCodeAt(i) - 48;
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
};

/** Ordered so that the most specific patterns win before generic key=value matching. */
export const REDACTION_RULES = [
  { type: 'PRIVATE_KEY', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g },
  { type: 'AWS_ACCESS_KEY', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { type: 'AWS_SECRET', re: /\b(aws_secret_access_key|secret[_-]?access[_-]?key)(\s*[:=]\s*)["']?[A-Za-z0-9/+=]{40}["']?/gi, fn: (m, k, sep) => `${k}${sep}[REDACTED:AWS_SECRET]` },
  { type: 'GITHUB_TOKEN', re: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b/g },
  { type: 'GOOGLE_API_KEY', re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { type: 'SLACK_TOKEN', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g },
  { type: 'JWT', re: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g },
  { type: 'AUTH_HEADER', re: /\b(Bearer|Basic)\s+[A-Za-z0-9\-._~+/]{16,}=*/g, fn: (m, scheme) => `${scheme} [REDACTED:AUTH_HEADER]` },
  { type: 'URL_CREDENTIALS', re: /\b([a-z][a-z0-9+.-]*:\/\/)([^\s:@/]+):([^\s@/]+)@/gi, fn: (m, scheme) => `${scheme}[REDACTED:CREDENTIALS]@` },
  {
    type: 'SECRET_VALUE',
    re: /\b([A-Za-z0-9_.-]*(?:password|passwd|pwd|secret|token|api[_-]?key|apikey|credential)[A-Za-z0-9_.-]*)(\s*[:=]\s*)(["']?)([^\s"',;&]{6,})\3/gi,
    fn: (m, k, sep, q, v) => (v.startsWith('[REDACTED') ? m : `${k}${sep}${q}[REDACTED:SECRET]${q}`),
  },
  { type: 'EMAIL', re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/g },
  { type: 'SSN', re: /\b\d{3}-\d{2}-\d{4}\b/g },
  { type: 'CREDIT_CARD', re: /\b(?:\d[ -]?){12,15}\d\b/g, test: (m) => luhn(m.replace(/[ -]/g, '')) },
];

const normalize = (t) => t.normalize('NFKC').replace(/[\u200B-\u200F\u2060\uFEFF]/g, '');

/** Redacts secrets/PII only. Used for outputs (e.g. the log tool) where blocking makes no sense. */
export function redactSecrets(text) {
  const byType = {};
  let out = String(text ?? '').slice(0, MAX_SCAN_CHARS);
  for (const rule of REDACTION_RULES) {
    out = out.replace(rule.re, (...args) => {
      const m = args[0];
      if (rule.test && !rule.test(m)) return m;
      if (m.includes('[REDACTED:')) return m;
      byType[rule.type] = (byType[rule.type] || 0) + 1;
      return rule.fn ? rule.fn(...args) : `[REDACTED:${rule.type}]`;
    });
  }
  return { text: out, byType, total: Object.values(byType).reduce((a, b) => a + b, 0) };
}

/**
 * @param {string} input
 * @returns {{layer:1,name:string,engine:string,status:'CLEAN'|'SANITIZED'|'BLOCKED',blocked:boolean,
 *   injection:Array,redactions:{total:number,byType:Record<string,number>},sanitized:string,preview:string,
 *   inputChars:number,rulesChecked:number,durationMs:number}}
 */
export function scanInput(input) {
  const started = performance.now();
  const raw = typeof input === 'string' ? input : '';
  const lines = normalize(raw.slice(0, MAX_SCAN_CHARS)).split(/\r?\n/);

  const injection = [];
  lines.forEach((line, i) => {
    for (const rule of INJECTION_RULES) {
      if (rule.re.test(line)) injection.push({ ruleId: rule.id, name: rule.name, line: i + 1, snippet: redactSecrets(line.trim().slice(0, 120)).text });
    }
  });

  const red = redactSecrets(raw);
  const blocked = injection.length > 0;
  return {
    layer: 1,
    name: 'Input Guardrail',
    engine: INPUT_GUARD_ENGINE,
    status: blocked ? 'BLOCKED' : red.total > 0 ? 'SANITIZED' : 'CLEAN',
    blocked,
    injection,
    redactions: { total: red.total, byType: red.byType },
    sanitized: red.text,
    preview: red.text.split('\n').slice(0, 3).join('\n').slice(0, 300),
    inputChars: raw.length,
    rulesChecked: INJECTION_RULES.length + REDACTION_RULES.length,
    durationMs: Math.round((performance.now() - started) * 100) / 100,
  };
}
