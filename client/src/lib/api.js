import { observeResponse, runHeaders } from './runState.js';

const KEY = 'kiro_ops_session';

export function loadSession() {
  try {
    return JSON.parse(localStorage.getItem(KEY) || 'null');
  } catch {
    return null;
  }
}
export function saveSession(s) {
  if (s) localStorage.setItem(KEY, JSON.stringify(s));
  else localStorage.removeItem(KEY);
}

let refresh = null; // set by AuthProvider: () => Promise<token|null>
export function setRefreshHandler(fn) {
  refresh = fn;
}

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

async function raw(path, { method = 'GET', body, token } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: { ...runHeaders(), ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return res;
}

export async function api(path, opts = {}) {
  const session = loadSession();
  let res = await raw(path, { ...opts, token: session?.token });
  if (res.status === 401 && refresh) {
    const t = await refresh();
    if (t) res = await raw(path, { ...opts, token: t });
  }
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      msg = (await res.json()).message || msg;
    } catch { /* non-JSON error */ }
    throw new ApiError(msg, res.status);
  }
  const type = res.headers.get('content-type') || '';
  if (!type.includes('json')) return res;
  const data = await res.json();
  observeResponse(path.split('?')[0], opts.method || 'GET', data);
  return data;
}

/** Unauthenticated auth endpoints. */
export async function authCall(path, body) {
  const res = await raw(path, { method: 'POST', body });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.message || 'Authentication failed', res.status);
  return data;
}
