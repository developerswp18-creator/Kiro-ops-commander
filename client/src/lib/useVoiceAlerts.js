import { useCallback, useEffect, useRef, useState } from 'react';

export const VOICE_SUPPORTED = typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
const STORAGE_KEY = 'kiro_ops_voice';

export const ANNOUNCEMENTS = {
  outage: 'Critical anomaly detected. Invoking MCP tools and Gemini SRE engine.',
  healed: 'Guardrail check passed. Patch verified and deployed.',
  blocked: 'Security alert. Malicious patch blocked by AI Guardrails.',
};

function speak(text) {
  if (!VOICE_SUPPORTED) return;
  try {
    const synth = window.speechSynthesis;
    synth.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'en-US';
    u.rate = 1.05;
    u.pitch = 0.9;
    const voice = synth.getVoices().find((v) => /^en[-_]/i.test(v.lang));
    if (voice) u.voice = voice;
    synth.speak(u);
  } catch {
    /* speech is best-effort; never break the dashboard */
  }
}

/**
 * Speaks incident lifecycle announcements. Speaks each (run, status) transition once and never
 * replays state that already existed when the page loaded or while alerts were switched off.
 */
export function useVoiceAlerts(agent) {
  const [enabled, setEnabled] = useState(() => VOICE_SUPPORTED && localStorage.getItem(STORAGE_KEY) === 'on');
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const lastKey = useRef(null);

  const runId = agent?.runId;
  const status = agent?.status;
  const scenarioId = agent?.scenarioId;
  const noOutage = Boolean(agent?.noOutage);

  useEffect(() => {
    if (runId == null) return;
    const key = `${runId}:${status}`;
    if (key === lastKey.current) return;
    const isFirst = lastKey.current === null;
    lastKey.current = key;
    if (isFirst || !enabledRef.current) return;

    if (status === 'running' && !noOutage && scenarioId !== 'malicious_patch' && scenarioId !== 'input_injection') speak(ANNOUNCEMENTS.outage);
    else if (status === 'resolved') speak(ANNOUNCEMENTS.healed);
    else if (status === 'blocked') speak(ANNOUNCEMENTS.blocked);
  }, [runId, status, scenarioId, noOutage]);

  // Browsers load voices asynchronously
  useEffect(() => {
    if (!VOICE_SUPPORTED) return undefined;
    const warm = () => window.speechSynthesis.getVoices();
    warm();
    window.speechSynthesis.addEventListener?.('voiceschanged', warm);
    return () => window.speechSynthesis.removeEventListener?.('voiceschanged', warm);
  }, []);

  const toggle = useCallback(() => {
    if (!VOICE_SUPPORTED) return;
    const next = !enabledRef.current;
    enabledRef.current = next;
    setEnabled(next);
    localStorage.setItem(STORAGE_KEY, next ? 'on' : 'off');
    if (next) speak('Voice alerts enabled.'); // runs inside the click, which unlocks audio
    else window.speechSynthesis.cancel();
  }, []);

  return { enabled, toggle, supported: VOICE_SUPPORTED };
}
