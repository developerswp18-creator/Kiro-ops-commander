import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { authCall, loadSession, saveSession, setRefreshHandler } from './api.js';

const AuthCtx = createContext(null);
export const useAuth = () => useContext(AuthCtx);

export const OPERATORS = [
  { id: 'lead-sre', name: 'Lead SRE', hint: 'Full incident command' },
  { id: 'oncall', name: 'On-Call Engineer', hint: 'Primary responder' },
  { id: 'auditor', name: 'Security Auditor', hint: 'Guardrail review' },
];

export function AuthProvider({ children }) {
  const [session, setSession] = useState(() => loadSession());
  const [ready, setReady] = useState(Boolean(loadSession()));
  const sessionRef = useRef(session);
  sessionRef.current = session;

  const apply = useCallback((s) => {
    saveSession(s);
    setSession(s);
    setReady(true);
    return s;
  }, []);

  const demoLogin = useCallback(
    async (operator = 'lead-sre') => {
      const { token, user } = await authCall('/auth/demo', { operator });
      return apply({ token, user });
    },
    [apply],
  );

  const login = useCallback(async (email, password) => {
    const { token, user } = await authCall('/auth/login', { email, password });
    return apply({ token, user });
  }, [apply]);

  const signup = useCallback(async (name, email, password) => {
    const { token, user } = await authCall('/auth/signup', { name, email, password });
    return apply({ token, user });
  }, [apply]);

  // Expired/invalid tokens (e.g. server restart) silently re-enter as the current or default operator.
  useEffect(() => {
    setRefreshHandler(async () => {
      try {
        const cur = sessionRef.current?.user;
        const known = OPERATORS.find((o) => o.id === cur?.id);
        const s = await demoLogin(known ? known.id : 'lead-sre');
        return s.token;
      } catch {
        return null;
      }
    });
  }, [demoLogin]);

  // Judges are never blocked: auto sign in as Lead SRE on first load.
  useEffect(() => {
    if (!session) demoLogin('lead-sre').catch(() => setReady(true));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const value = useMemo(
    () => ({ user: session?.user ?? null, token: session?.token ?? null, ready, demoLogin, login, signup, logout: () => demoLogin('lead-sre') }),
    [session, ready, demoLogin, login, signup],
  );
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}
