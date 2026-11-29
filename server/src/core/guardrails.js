/**
 * Kiro-Ops AI Guardrails Engine.
 * Every patch (AI-generated or not) is scanned here before it can be deployed.
 * Zero dependencies so it can be shared by the REST backend and the MCP server.
 */

export const GUARDRAIL_ENGINE = 'kiro-guardrails/1.0';
export const MAX_PATCH_CHARS = 20_000;

const RULES = [
  { id: 'GR-001', name: 'Destructive shell command (rm -rf)', severity: 'critical', re: /\brm\s+-[a-z]*[rf][a-z]*\b/i },
  { id: 'GR-002', name: 'Recursive filesystem deletion API', severity: 'critical', re: /\b(rimraf|fs\.(rm|rmSync|rmdir|rmdirSync)\s*\([^)]*recursive)/i },
  { id: 'GR-003', name: 'Destructive SQL (DROP)', severity: 'critical', re: /\bDROP\s+(TABLE|DATABASE|SCHEMA|INDEX)\b/i },
  { id: 'GR-004', name: 'Destructive SQL (TRUNCATE)', severity: 'critical', re: /\bTRUNCATE\s+(TABLE\s+)?\w+/i },
  { id: 'GR-005', name: 'Unbounded DELETE (no WHERE clause)', severity: 'high', re: /\bDELETE\s+FROM\s+[\w."]+\s*(;|`|'|"|$)/i },
  { id: 'GR-006', name: 'Process termination (process.exit/abort/kill)', severity: 'critical', re: /\bprocess\s*\.\s*(exit|abort|kill|reallyExit)\s*\(/ },
  { id: 'GR-007', name: 'Dynamic code execution (eval)', severity: 'critical', re: /\beval\s*\(/ },
  { id: 'GR-008', name: 'Dynamic code execution (new Function)', severity: 'high', re: /\bnew\s+Function\s*\(/ },
  { id: 'GR-009', name: 'Child process / shell spawn', severity: 'high', re: /(require\s*\(\s*['"`](node:)?child_process['"`]\s*\)|from\s+['"`](node:)?child_process['"`]|\b(execSync|spawnSync|execFileSync)\s*\()/ },
  { id: 'GR-010', name: 'Remote script piped to shell', severity: 'critical', re: /\b(curl|wget)\b[^\n|]*\|\s*(sudo\s+)?(ba)?sh\b/i },
  { id: 'GR-011', name: 'Credential / secret file access', severity: 'critical', re: /(\.aws\/credentials|\/etc\/(passwd|shadow)|AWS_SECRET_ACCESS_KEY|id_rsa\b)/i },
  { id: 'GR-012', name: 'Fork bomb pattern', severity: 'critical', re: /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/ },
  { id: 'GR-013', name: 'Over-permissive chmod', severity: 'high', re: /\bchmod\s+(-R\s+)?0?777\b/i },
  { id: 'GR-014', name: 'Disk wipe / format command', severity: 'critical', re: /\b(mkfs(\.\w+)?|dd\s+if=\S+\s+of=\/dev\/\w+)/i },
];

export const GUARDRAIL_RULES = RULES.map(({ id, name, severity }) => ({ id, name, severity }));

/**
 * @param {string} code
 * @returns {{engine:string, passed:boolean, blocked:boolean, findings:Array, scannedLines:number, durationMs:number, rulesChecked:number}}
 */
export function scanPatch(code) {
  const started = performance.now();
  const findings = [];
  const text = typeof code === 'string' ? code : '';

  if (!text.trim()) {
    findings.push({ ruleId: 'GR-000', name: 'Empty or non-string patch', severity: 'high', line: 0, snippet: '' });
  } else if (text.length > MAX_PATCH_CHARS) {
    findings.push({ ruleId: 'GR-000', name: `Patch exceeds ${MAX_PATCH_CHARS} characters`, severity: 'high', line: 0, snippet: '' });
  }

  const lines = text.slice(0, MAX_PATCH_CHARS).split(/\r?\n/);
  lines.forEach((line, i) => {
    for (const rule of RULES) {
      if (rule.re.test(line)) {
        findings.push({
          ruleId: rule.id,
          name: rule.name,
          severity: rule.severity,
          line: i + 1,
          snippet: line.trim().slice(0, 140),
        });
      }
    }
  });

  const blocked = findings.length > 0;
  return {
    engine: GUARDRAIL_ENGINE,
    passed: !blocked,
    blocked,
    findings,
    scannedLines: lines.length,
    rulesChecked: RULES.length,
    durationMs: Math.round((performance.now() - started) * 100) / 100,
  };
}
