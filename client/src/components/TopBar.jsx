import { useState } from 'react';
import { BookOpen, ChevronDown, Globe, History, LogIn, Plug, ShieldCheck, User, Volume2, VolumeX } from 'lucide-react';
import { Badge, useClickOutside } from './ui.jsx';
import { OPERATORS, useAuth } from '../lib/auth.jsx';
import { api } from '../lib/api.js';

function HealthPill({ health }) {
  const critical = health === 'CRITICAL OUTAGE';
  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex items-center gap-2 border px-3 py-1.5 text-[11px] font-bold tracking-[0.15em] ${
        critical ? 'crit-glow border-ops-red bg-ops-red/10 text-ops-red' : 'border-ops-green/50 bg-ops-green/5 text-ops-green'
      }`}
    >
      <span className={`h-2 w-2 ${critical ? 'blink bg-ops-red' : 'bg-ops-green'}`} />
      {health ?? 'CONNECTING'}
    </div>
  );
}

function RegionSwitcher({ region, regions, onChange }) {
  return (
    <div className="flex items-center border border-line-hi" role="group" aria-label="AWS region">
      <Globe size={13} className="mx-2 text-mute" />
      {(regions ?? []).map((r) => (
        <button
          key={r.id}
          type="button"
          onClick={() => onChange(r.id)}
          title={r.label}
          className={`px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
            region === r.id ? 'bg-ops-amber text-carbon' : 'text-mute hover:bg-raised hover:text-ink'
          }`}
        >
          {r.id}
        </button>
      ))}
    </div>
  );
}

function OperatorMenu({ onAuth }) {
  const { user, demoLogin } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useClickOutside(() => setOpen(false));
  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="flex items-center gap-2 border border-line-hi px-3 py-1.5 text-[11px] font-semibold text-ink hover:border-ops-amber"
      >
        <User size={13} className="text-ops-amber" />
        {user?.name ?? 'Signing in…'}
        <ChevronDown size={12} className="text-mute" />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-full z-50 mt-1 w-64 border border-line-hi bg-carbon shadow-2xl">
          <div className="border-b border-line px-3 py-2 text-[10px] uppercase tracking-widest text-dim">Switch operator</div>
          {OPERATORS.map((o) => (
            <button
              key={o.id}
              role="menuitem"
              type="button"
              onClick={() => {
                demoLogin(o.id);
                setOpen(false);
              }}
              className={`flex w-full flex-col items-start px-3 py-2 text-left hover:bg-raised ${user?.id === o.id ? 'bg-raised' : ''}`}
            >
              <span className="text-xs font-semibold text-ink">{o.name}</span>
              <span className="text-[10px] text-mute">{o.hint}</span>
            </button>
          ))}
          <button
            role="menuitem"
            type="button"
            onClick={() => {
              setOpen(false);
              onAuth();
            }}
            className="flex w-full items-center gap-2 border-t border-line px-3 py-2.5 text-xs font-semibold text-ops-amber hover:bg-raised"
          >
            <LogIn size={13} /> Login / Sign up
          </button>
        </div>
      )}
    </div>
  );
}

function VoiceToggle({ voice }) {
  const { enabled, toggle, supported } = voice;
  const Icon = enabled ? Volume2 : VolumeX;
  return (
    <button
      type="button"
      onClick={toggle}
      disabled={!supported}
      aria-pressed={enabled}
      title={supported ? 'Spoken incident announcements (Web Speech API)' : 'Speech synthesis is not supported in this browser'}
      className={`flex items-center gap-2 border px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
        enabled ? 'border-ops-amber bg-ops-amber/10 text-ops-amber' : 'border-line-hi text-mute hover:text-ink'
      }`}
    >
      <Icon size={13} />
      Voice Alerts: {enabled ? 'ON' : 'OFF'}
    </button>
  );
}

export default function TopBar({ snap, onDocs, onAuth, onHistory, notify, voice }) {
  const changeRegion = async (id) => {
    try {
      await api('/region', { method: 'POST', body: { region: id } });
    } catch (e) {
      notify(e.message);
    }
  };
  return (
    <header className="sticky top-0 z-50 border-b border-line bg-carbon/95 backdrop-blur">
      <div className="mx-auto flex max-w-[1500px] flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5 md:px-6">
        <div className="mr-1 flex items-center gap-2 text-sm font-extrabold tracking-tight">
          <span className="grid h-6 w-6 place-items-center border border-ops-amber text-ops-amber">K</span>
          KIRO<span className="text-ops-amber">-</span>OPS
        </div>
        <HealthPill health={snap?.health} />
        <RegionSwitcher region={snap?.region} regions={snap?.regions} onChange={changeRegion} />
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Badge tone="amber" icon={Plug}>MCP Server: {snap?.mcp?.active ?? 3} Tools Active</Badge>
          <Badge tone="green" icon={ShieldCheck}>AI Guardrails: ENFORCED</Badge>
          {voice && <VoiceToggle voice={voice} />}
          <button
            type="button"
            onClick={onHistory}
            className="flex items-center gap-2 border border-line-hi px-3 py-1.5 text-[11px] font-semibold text-ink hover:border-ops-amber hover:text-ops-amber"
          >
            <History size={13} /> Incident History
            {snap?.historyCount > 0 && <span className="bg-ops-amber px-1.5 text-[10px] font-extrabold text-carbon">{snap.historyCount}</span>}
          </button>
          <button
            type="button"
            onClick={onDocs}
            className="flex items-center gap-2 border border-line-hi px-3 py-1.5 text-[11px] font-semibold text-ink hover:border-ops-amber hover:text-ops-amber"
          >
            <BookOpen size={13} /> View Kiro Specs &amp; MCP Docs
          </button>
          <OperatorMenu onAuth={onAuth} />
        </div>
      </div>
    </header>
  );
}
