/** Demo-grade JWT auth. Accepts any well-formed credentials so live demos are never blocked. */
import jwt from 'jsonwebtoken';

const SECRET = process.env.JWT_SECRET || 'kiro-ops-demo-secret-change-me';
const TTL = '8h';

export const OPERATORS = {
  'lead-sre': { id: 'lead-sre', name: 'Lead SRE', role: 'lead-sre', email: 'lead.sre@kiro-ops.dev' },
  oncall: { id: 'oncall', name: 'On-Call Engineer', role: 'oncall', email: 'oncall@kiro-ops.dev' },
  auditor: { id: 'auditor', name: 'Security Auditor', role: 'auditor', email: 'auditor@kiro-ops.dev' },
};

export function issueToken(user) {
  const token = jwt.sign({ sub: user.id, name: user.name, role: user.role, email: user.email }, SECRET, { expiresIn: TTL });
  return { token, user };
}

export function requireAuth(req, res, next) {
  const header = req.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  try {
    const p = jwt.verify(token, SECRET);
    req.user = { id: p.sub, name: p.name, role: p.role, email: p.email };
    next();
  } catch {
    res.status(401).json({ error: 'unauthorized', message: 'Missing or invalid session token.' });
  }
}

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;

/** @returns {{ok:true,value:object}|{ok:false,message:string}} */
export function validateCredentials(body, { signup = false } = {}) {
  const b = body && typeof body === 'object' ? body : {};
  const email = typeof b.email === 'string' ? b.email.trim().toLowerCase() : '';
  const password = typeof b.password === 'string' ? b.password : '';
  const name = typeof b.name === 'string' ? b.name.trim() : '';
  if (!EMAIL_RE.test(email)) return { ok: false, message: 'Enter a valid email address.' };
  if (password.length < 4 || password.length > 128) return { ok: false, message: 'Password must be 4 to 128 characters.' };
  if (signup && (name.length < 2 || name.length > 60 || /[<>]/.test(name))) return { ok: false, message: 'Name must be 2 to 60 characters.' };
  return { ok: true, value: { email, password, name } };
}

export function userFromEmail(email, name) {
  const local = email.split('@')[0].replace(/[._-]+/g, ' ');
  const display = name || local.replace(/\b\w/g, (c) => c.toUpperCase());
  return { id: `usr-${Buffer.from(email).toString('base64url').slice(0, 10)}`, name: display.slice(0, 60), role: 'sre', email };
}
