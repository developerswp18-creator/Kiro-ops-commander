import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Modal } from './ui.jsx';
import { useAuth } from '../lib/auth.jsx';

const field = 'w-full border border-line-hi bg-panel px-3 py-2 text-xs text-ink outline-none placeholder:text-dim focus:border-ops-amber';

export default function AuthModal({ open, onClose }) {
  const { login, signup, demoLogin } = useAuth();
  const [mode, setMode] = useState('login');
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const run = async (fn) => {
    setBusy(true);
    setErr('');
    try {
      await fn();
      onClose();
    } catch (e) {
      setErr(e.message || 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  const submit = (e) => {
    e.preventDefault();
    run(() => (mode === 'login' ? login(form.email, form.password) : signup(form.name, form.email, form.password)));
  };

  return (
    <Modal open={open} onClose={onClose} title="Enterprise SRE Access">
      <button
        type="button"
        disabled={busy}
        onClick={() => run(() => demoLogin('lead-sre'))}
        className="mb-4 w-full bg-ops-amber px-4 py-2.5 text-xs font-bold uppercase tracking-wider text-carbon hover:brightness-110 disabled:opacity-60"
      >
        Continue as Lead SRE (Demo, one click)
      </button>
      <div className="mb-4 flex items-center gap-3 text-[10px] uppercase tracking-widest text-dim">
        <span className="h-px flex-1 bg-line" /> or <span className="h-px flex-1 bg-line" />
      </div>
      <div className="mb-4 grid grid-cols-2 border border-line-hi text-[11px] font-semibold">
        {['login', 'signup'].map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => {
              setMode(m);
              setErr('');
            }}
            className={`py-2 uppercase tracking-wider ${mode === m ? 'bg-raised text-ink' : 'text-mute hover:text-ink'}`}
          >
            {m === 'login' ? 'Log in' : 'Sign up'}
          </button>
        ))}
      </div>
      <form onSubmit={submit} className="space-y-3" noValidate>
        {mode === 'signup' && <input className={field} placeholder="Full name" value={form.name} onChange={set('name')} autoComplete="name" />}
        <input className={field} type="email" placeholder="you@company.com" value={form.email} onChange={set('email')} autoComplete="email" />
        <input className={field} type="password" placeholder="Password (min 4 chars)" value={form.password} onChange={set('password')} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
        {err && <p role="alert" className="border border-ops-red/50 bg-ops-red/10 px-3 py-2 text-[11px] text-ops-red">{err}</p>}
        <button type="submit" disabled={busy} className="flex w-full items-center justify-center gap-2 border border-line-hi px-4 py-2.5 text-xs font-bold uppercase tracking-wider text-ink hover:border-ops-amber disabled:opacity-60">
          {busy && <Loader2 size={13} className="animate-spin" />}
          {mode === 'login' ? 'Log in' : 'Create account'}
        </button>
      </form>
      <p className="mt-4 text-[10px] leading-relaxed text-dim">
        Demo environment: any well-formed email and password is accepted and issues a signed JWT. No credentials are stored.
      </p>
    </Modal>
  );
}
