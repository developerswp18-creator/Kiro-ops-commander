import { motion } from 'framer-motion';
import { Activity, Cpu, Gauge, MemoryStick } from 'lucide-react';
import { Panel } from './ui.jsx';

const G = '#10B981';
const A = '#F59E0B';
const R = '#EF4444';
const W = 400;
const H = 110;
const POINTS = 60;

const CARDS = [
  { key: 'cpu', title: 'CPU', icon: Cpu, unit: '%', digits: 1, warn: 70, crit: 90, min: 0, max: () => 100, sub: (s) => `host ${s.host.realCpuPct}% · ${s.host.cpus} cores` },
  { key: 'mem', title: 'Memory', icon: MemoryStick, unit: 'GB', digits: 2, warn: 13, crit: 15, min: 0, max: () => 16, sub: (s) => `of 16 GB · host ${s.host.realMemPct}% used` },
  { key: 'lat', title: 'API Latency', icon: Gauge, unit: 'ms', digits: 0, warn: 300, crit: 800, min: 0, max: (v) => Math.max(400, Math.max(...v) * 1.15), sub: () => 'p95 across cluster' },
  { key: 'err', title: 'Error Rate', icon: Activity, unit: '%', digits: 2, warn: 2, crit: 5, min: 0, max: (v) => Math.max(6, Math.max(...v) * 1.15), sub: () => '5xx / total requests' },
];

const colorFor = (v, c) => (v >= c.crit ? R : v >= c.warn ? A : G);

function Chart({ values, card, color }) {
  const padded = values.length >= POINTS ? values.slice(-POINTS) : [...Array(POINTS - values.length).fill(values[0] ?? 0), ...values];
  const max = card.max(padded);
  const x = (i) => (i / (POINTS - 1)) * W;
  const y = (v) => H - 6 - (Math.min(v, max) / max) * (H - 14);
  const line = padded.map((v, i) => `${i ? 'L' : 'M'} ${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ');
  const area = `${line} L ${W} ${H} L 0 ${H} Z`;
  const warnY = y(card.warn);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-28 w-full" preserveAspectRatio="none" role="img" aria-label={`${card.title} chart`}>
      {[0.25, 0.5, 0.75].map((f) => (
        <line key={f} x1="0" x2={W} y1={H * f} y2={H * f} stroke="#1F1F23" strokeWidth="1" vectorEffect="non-scaling-stroke" />
      ))}
      {card.warn <= max && <line x1="0" x2={W} y1={warnY} y2={warnY} stroke={A} strokeOpacity="0.35" strokeDasharray="4 4" strokeWidth="1" vectorEffect="non-scaling-stroke" />}
      <motion.path d={area} fill={color} fillOpacity="0.09" animate={{ d: area, fill: color }} transition={{ duration: 0.9, ease: 'linear' }} />
      <motion.path d={line} fill="none" stroke={color} strokeWidth="1.75" vectorEffect="non-scaling-stroke" animate={{ d: line, stroke: color }} transition={{ duration: 0.9, ease: 'linear' }} />
    </svg>
  );
}

export default function MetricsGrid({ snap }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Live telemetry">
      {CARDS.map((c) => {
        const v = snap.metrics[c.key];
        const color = colorFor(v, c);
        const values = snap.history.map((h) => h[c.key]);
        return (
          <Panel key={c.key} title={c.title} icon={c.icon} right={<span className="text-[10px] text-dim">LIVE · 1s</span>}>
            <div className="px-4 pt-3">
              <div className="flex items-baseline gap-1.5">
                <span className="text-3xl font-extrabold tabular-nums tracking-tight" style={{ color }}>{v.toFixed(c.digits)}</span>
                <span className="text-xs text-mute">{c.unit}</span>
                <span className="ml-auto text-[10px] font-semibold uppercase tracking-wider" style={{ color }}>
                  {color === R ? 'critical' : color === A ? 'elevated' : 'nominal'}
                </span>
              </div>
              <div className="mt-0.5 text-[10px] text-dim">{c.sub(snap)}</div>
            </div>
            <div className="px-1 pb-1 pt-2">
              <Chart values={values} card={c} color={color} />
            </div>
          </Panel>
        );
      })}
    </div>
  );
}
