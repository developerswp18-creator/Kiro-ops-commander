import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Loader2, ShieldAlert, WifiOff, X } from 'lucide-react';
import Hero from './hero/Hero.jsx';
import TopBar from './components/TopBar.jsx';
import AuthModal from './components/AuthModal.jsx';
import DocsModal from './components/DocsModal.jsx';
import MetricsGrid from './components/MetricsGrid.jsx';
import SimulatorBar from './components/SimulatorBar.jsx';
import Consoles from './components/Consoles.jsx';
import Pipeline from './components/Pipeline.jsx';
import DiffViewer from './components/DiffViewer.jsx';
import GuardrailCard from './components/GuardrailCard.jsx';
import HistoryDrawer from './components/HistoryDrawer.jsx';
import { useSnapshot } from './lib/useSnapshot.js';
import { useVoiceAlerts } from './lib/useVoiceAlerts.js';
import { useAuth } from './lib/auth.jsx';

function SecurityBlocked({ alert }) {
  return (
    <AnimatePresence>
      {alert && (
        <motion.div
          role="alert"
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          exit={{ opacity: 0, height: 0 }}
          className="overflow-hidden border border-ops-red bg-ops-red/10"
        >
          <div className="flex flex-wrap items-center gap-4 px-4 py-3">
            <ShieldAlert className="blink shrink-0 text-ops-red" size={26} />
            <div className="min-w-0">
              <div className="text-sm font-extrabold uppercase tracking-[0.2em] text-ops-red">{alert.title}</div>
              <div className="text-xs text-ink">{alert.message}</div>
              {alert.rules?.length > 0 && <div className="mt-1 text-[10px] text-mute">Violations: {alert.rules.join(' · ')}</div>}
            </div>
            <div className="ml-auto text-[10px] font-semibold uppercase tracking-widest text-ops-green">Production unaffected</div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export default function App() {
  const { ready } = useAuth();
  const { snap, logs, mcp, online } = useSnapshot();
  const voice = useVoiceAlerts(snap?.agent);
  const [docs, setDocs] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [toast, setToast] = useState(null);
  const timer = useRef(0);

  const notify = useCallback((msg, type = 'error') => {
    setToast({ msg, type });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(null), 4500);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <div className="min-h-screen bg-carbon text-ink">
      <Hero />

      <div id="console" className="relative scroll-mt-0 border-t border-line">
        <TopBar snap={snap} onDocs={() => setDocs(true)} onAuth={() => setAuthOpen(true)} onHistory={() => setHistoryOpen(true)} notify={notify} voice={voice} />

        <main className="mx-auto max-w-[1500px] space-y-3 px-4 py-5 md:px-6">
          {!online && (
            <div role="alert" className="flex items-center gap-3 border border-ops-amber/60 bg-ops-amber/10 px-4 py-2.5 text-xs text-ops-amber">
              <WifiOff size={14} /> Backend unreachable. Retrying every second. Start it with <code className="text-ink">npm run dev</code> from the repo root.
            </div>
          )}

          {!snap ? (
            <div className="flex h-64 items-center justify-center gap-3 border border-line text-xs text-mute">
              <Loader2 size={16} className="animate-spin text-ops-amber" />
              {ready ? 'Connecting to Mission Control…' : 'Signing in as Lead SRE…'}
            </div>
          ) : (
            <>
              <SecurityBlocked alert={snap.agent.status === 'blocked' ? snap.agent.alert : null} />
              <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] uppercase tracking-[0.2em] text-dim">
                <span>Live Mission Control · {snap.region}</span>
                <span>
                  host {snap.host.hostname} · {snap.host.platform} · load {snap.host.loadavg[0]} · AI {snap.mode === 'stateless' ? 'deterministic playbook (stateless serverless)' : snap.ai.geminiConfigured ? `${snap.ai.model} online` : 'offline fail-safe'}
                </span>
              </div>
              <MetricsGrid snap={snap} />
              <SimulatorBar agent={snap.agent} notify={notify} />
              <Pipeline agent={snap.agent} now={snap.serverTime} />
              <GuardrailCard agent={snap.agent} guardrails={snap.guardrails} notify={notify} />
              <Consoles logs={logs} mcp={mcp} />
              <DiffViewer agent={snap.agent} notify={notify} />
            </>
          )}
          <footer className="pb-8 pt-4 text-center text-[10px] tracking-widest text-dim">
            KIRO-OPS · BUILT WITH KIRO SPEC-DRIVEN DEVELOPMENT · MLH × AWS HACK DAY LAHORE
          </footer>
        </main>
      </div>

      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            className={`fixed bottom-6 left-1/2 z-[130] flex -translate-x-1/2 items-center gap-3 border bg-carbon px-4 py-2.5 text-xs ${toast.type === 'ok' ? 'border-ops-green text-ops-green' : 'border-ops-red text-ops-red'}`}
            role="alert"
          >
            {toast.msg}
            <button type="button" onClick={() => setToast(null)} aria-label="Dismiss"><X size={13} /></button>
          </motion.div>
        )}
      </AnimatePresence>

      <DocsModal open={docs} onClose={() => setDocs(false)} region={snap?.region} />
      <AuthModal open={authOpen} onClose={() => setAuthOpen(false)} />
      <HistoryDrawer open={historyOpen} onClose={() => setHistoryOpen(false)} refreshKey={`${snap?.agent?.runId}:${snap?.agent?.status}:${snap?.historyCount}`} notify={notify} />
    </div>
  );
}
