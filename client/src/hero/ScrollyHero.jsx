import { useRef } from 'react';
import { motion, useScroll, useSpring, useTransform } from 'framer-motion';
import { ChevronDown } from 'lucide-react';

const G = '#10B981';
const A = '#F59E0B';
const R = '#EF4444';
const LINE = '#1F1F23';
const LINE_HI = '#2C2C33';
const INK = '#E8E8EC';
const MUTE = '#8B8B95';
const MONO = 'JetBrains Mono, ui-monospace, monospace';

/* ───────────────────────── Stage 1: global cloud topology ───────────────────────── */

const RINGS = [
  { rx: 600, ry: 225, dur: 26 },
  { rx: 430, ry: 160, dur: 19 },
  { rx: 270, ry: 100, dur: 13 },
];
const TILT = -16;
const ellipsePath = (rx, ry) => `M ${800 + rx} 450 A ${rx} ${ry} 0 1 1 ${800 - rx} 450 A ${rx} ${ry} 0 1 1 ${800 + rx} 450`;
const ringPoint = (ring, deg) => {
  const t = (deg * Math.PI) / 180;
  return [800 + RINGS[ring].rx * Math.cos(t), 450 + RINGS[ring].ry * Math.sin(t)];
};
const REGIONS = [
  { name: 'ap-south-1', ring: 0, deg: 200, hot: true },
  { name: 'us-east-1', ring: 0, deg: 340, hot: true },
  { name: 'eu-west-1', ring: 1, deg: 250 },
  { name: 'ap-southeast-1', ring: 1, deg: 40 },
  { name: 'sa-east-1', ring: 1, deg: 120 },
  { name: 'eu-central-1', ring: 2, deg: 300 },
  { name: 'us-west-2', ring: 2, deg: 160 },
];

function WorldScene() {
  const nodes = REGIONS.map((r) => ({ ...r, pos: ringPoint(r.ring, r.deg) }));
  const links = [
    [0, 2], [0, 3], [1, 2], [1, 4], [2, 5], [3, 6], [0, 1], [5, 6],
  ];
  return (
    <svg viewBox="0 0 1600 900" className="h-full w-full" preserveAspectRatio="xMidYMid meet" aria-hidden>
      <g transform={`rotate(${TILT} 800 450)`}>
        {RINGS.map((r, i) => (
          <g key={i}>
            <ellipse cx="800" cy="450" rx={r.rx} ry={r.ry} fill="none" stroke={LINE_HI} strokeWidth="1" />
            <ellipse cx="800" cy="450" rx={r.rx} ry={r.ry} fill="none" stroke={i === 1 ? A : G} strokeOpacity="0.55" strokeWidth="1.5" strokeDasharray="2 18">
              <animate attributeName="stroke-dashoffset" from="0" to={i % 2 ? 200 : -200} dur={`${r.dur}s`} repeatCount="indefinite" />
            </ellipse>
            <path id={`ring-${i}`} d={ellipsePath(r.rx, r.ry)} fill="none" />
            {[0, 1, 2].map((k) => (
              <circle key={k} r={k === 0 ? 4.5 : 3} fill={k === 1 ? A : G}>
                <animateMotion dur={`${r.dur + k * 3}s`} begin={`-${k * 5 + i * 2}s`} repeatCount="indefinite" rotate="auto">
                  <mpath href={`#ring-${i}`} />
                </animateMotion>
              </circle>
            ))}
          </g>
        ))}
        {links.map(([a, b], i) => {
          const [x1, y1] = nodes[a].pos;
          const [x2, y2] = nodes[b].pos;
          return (
            <path key={i} d={`M ${x1} ${y1} Q 800 ${(y1 + y2) / 2 - 90} ${x2} ${y2}`} fill="none" stroke={G} strokeOpacity="0.4" strokeWidth="1" className="flow" />
          );
        })}
        {nodes.map((n) => (
          <g key={n.name} transform={`translate(${n.pos[0]} ${n.pos[1]})`}>
            <circle r="16" fill="none" stroke={n.hot ? A : G} strokeOpacity="0.35" className="pulse-ring" />
            <rect x="-8" y="-8" width="16" height="16" fill="#0A0A0C" stroke={n.hot ? A : G} strokeWidth="1.5" />
            <rect x="-3" y="-3" width="6" height="6" fill={n.hot ? A : G} />
            <g transform={`rotate(${-TILT})`}>
              <text x="16" y="-14" fill={INK} fontSize="13" fontFamily={MONO} fontWeight="600">{n.name}</text>
              <text x="16" y="2" fill={MUTE} fontSize="10" fontFamily={MONO}>{n.hot ? 'ACTIVE REGION' : 'STANDBY'} · {12 + ((n.deg * 7) % 31)}ms</text>
            </g>
          </g>
        ))}
        <circle cx="800" cy="450" r="46" fill="#0A0A0C" stroke={A} strokeWidth="1.5" />
        <circle cx="800" cy="450" r="62" fill="none" stroke={A} strokeOpacity="0.4" strokeDasharray="3 7">
          <animateTransform attributeName="transform" type="rotate" from="0 800 450" to="360 800 450" dur="20s" repeatCount="indefinite" />
        </circle>
        <g transform={`rotate(${-TILT} 800 450)`}>
          <text x="800" y="446" textAnchor="middle" fill={A} fontSize="11" fontFamily={MONO} fontWeight="700">AWS</text>
          <text x="800" y="460" textAnchor="middle" fill={MUTE} fontSize="9" fontFamily={MONO}>BACKBONE</text>
        </g>
      </g>
    </svg>
  );
}

/* ───────────────────────── Stage 2-4: cluster, anomaly, MCP, patch ───────────────────────── */

const SERVICES = [
  { id: 'orders', label: 'orders-service', x: 430, y: 290, fail: true },
  { id: 'payments', label: 'payments-service', x: 430, y: 450, warn: true },
  { id: 'search', label: 'search-service', x: 430, y: 610 },
  { id: 'catalog', label: 'catalog-service', x: 700, y: 290 },
  { id: 'auth', label: 'auth-service', x: 700, y: 450, warn: true },
  { id: 'inventory', label: 'inventory-svc', x: 700, y: 610 },
];
const GW = { x: 170, y: 450 };

function ClusterScene({ p }) {
  const failColor = useTransform(p, [0.46, 0.5, 0.52, 0.74, 0.79], [G, G, R, R, G]);
  const warnColor = useTransform(p, [0.52, 0.58, 0.74, 0.79], [G, A, A, G]);
  const failFill = useTransform(p, [0.5, 0.52, 0.74, 0.79], ['#0A0A0C', '#2A0F10', '#2A0F10', '#0A0A0C']);

  const errOpacity = useTransform(p, [0.5, 0.52, 0.74, 0.77], [0, 1, 1, 0]);
  const okOpacity = useTransform(p, [0.5, 0.52, 0.77, 0.8], [1, 0, 0, 1]);
  const incOpacity = useTransform(p, [0.5, 0.54, 0.99], [0, 1, 1]);

  const bridgeLen = useTransform(p, [0.52, 0.6], [0, 1]);
  const gemLen = useTransform(p, [0.58, 0.63], [0, 1]);
  const guardLen = useTransform(p, [0.62, 0.68], [0, 1]);
  const mcpOpacity = useTransform(p, [0.52, 0.56, 0.99], [0, 1, 1]);
  const gemOpacity = useTransform(p, [0.58, 0.62, 0.99], [0, 1, 1]);
  const guardOpacity = useTransform(p, [0.62, 0.66, 0.99], [0, 1, 1]);
  const scanOpacity = useTransform(p, [0.64, 0.66, 0.73, 0.75], [0, 1, 1, 0]);
  const cleanOpacity = useTransform(p, [0.73, 0.75, 0.99], [0, 1, 1]);
  const traceOpacity = useTransform(p, [0.54, 0.58, 0.74, 0.77], [0, 1, 1, 0]);

  // Stage 4: patch travels from the guardrail frame to the failing node and locks in
  const patchX = useTransform(p, [0.75, 0.82], [0, -690]);
  const patchY = useTransform(p, [0.75, 0.82], [0, -230]);
  const patchOpacity = useTransform(p, [0.74, 0.76, 0.84, 0.86], [0, 1, 1, 0]);
  const lockOpacity = useTransform(p, [0.82, 0.84, 0.99], [0, 1, 1]);
  const healLen = useTransform(p, [0.75, 0.82], [0, 1]);
  const healOpacity = useTransform(p, [0.75, 0.77, 0.86, 0.9], [0, 1, 1, 0]);
  const restoredOpacity = useTransform(p, [0.8, 0.84, 0.99], [0, 1, 1]);
  const bridgeFade = useTransform(p, [0.8, 0.88], [1, 0.25]);

  const nodeColor = (s) => (s.fail ? failColor : s.warn ? warnColor : G);

  return (
    <svg viewBox="0 0 1600 900" className="h-full w-full" preserveAspectRatio="xMidYMid meet" aria-hidden>
      {/* pipelines */}
      <g fill="none" strokeWidth="1.5">
        {SERVICES.filter((s) => s.x === 430).map((s) => (
          <motion.path key={s.id} id={`pipe-${s.id}`} d={`M ${GW.x + 60} ${GW.y} C 280 ${GW.y}, 280 ${s.y}, ${s.x - 95} ${s.y}`} className="flow" style={{ stroke: nodeColor(s) }} strokeOpacity="0.8" />
        ))}
        {SERVICES.filter((s) => s.x === 430).map((s, i) => {
          const right = SERVICES[i + 3];
          return <motion.path key={`h-${s.id}`} id={`pipe-h-${s.id}`} d={`M ${s.x + 95} ${s.y} L ${right.x - 95} ${right.y}`} className="flow" style={{ stroke: nodeColor(right) }} strokeOpacity="0.65" />;
        })}
      </g>
      {/* traffic packets */}
      {SERVICES.filter((s) => s.x === 430).map((s, i) => (
        <g key={`pk-${s.id}`}>
          {[0, 1].map((k) => (
            <circle key={k} r="3.5" fill={INK}>
              <animateMotion dur={`${1.6 + i * 0.3}s`} begin={`-${k * 0.8}s`} repeatCount="indefinite">
                <mpath href={`#pipe-${s.id}`} />
              </animateMotion>
            </circle>
          ))}
          <circle r="3" fill={G}>
            <animateMotion dur={`${1.3 + i * 0.2}s`} repeatCount="indefinite">
              <mpath href={`#pipe-h-${s.id}`} />
            </animateMotion>
          </circle>
        </g>
      ))}

      {/* gateway */}
      <rect x={GW.x - 60} y={GW.y - 44} width="120" height="88" fill="#0A0A0C" stroke={G} strokeWidth="1.5" />
      <text x={GW.x} y={GW.y - 6} textAnchor="middle" fill={INK} fontSize="13" fontWeight="700" fontFamily={MONO}>API</text>
      <text x={GW.x} y={GW.y + 12} textAnchor="middle" fill={INK} fontSize="13" fontWeight="700" fontFamily={MONO}>GATEWAY</text>
      <text x={GW.x} y={GW.y + 30} textAnchor="middle" fill={MUTE} fontSize="9" fontFamily={MONO}>4.8k req/s</text>
      <text x={GW.x} y={GW.y - 62} textAnchor="middle" fill={MUTE} fontSize="10" fontFamily={MONO}>INGRESS · ap-south-1</text>

      {/* services */}
      {SERVICES.map((s) => (
        <g key={s.id}>
          <motion.rect x={s.x - 95} y={s.y - 43} width="190" height="86" strokeWidth="1.5" style={{ stroke: nodeColor(s), fill: s.fail ? failFill : '#0A0A0C' }} />
          <text x={s.x - 80} y={s.y - 16} fill={INK} fontSize="13" fontWeight="600" fontFamily={MONO}>{s.label}</text>
          {s.fail ? (
            <>
              <motion.text x={s.x - 80} y={s.y + 8} fontSize="12" fontFamily={MONO} fill={G} style={{ opacity: okOpacity }}>200 OK · 34ms</motion.text>
              <motion.text x={s.x - 80} y={s.y + 8} fontSize="12" fontWeight="700" fontFamily={MONO} fill={R} style={{ opacity: errOpacity }}>500 INTERNAL ERROR</motion.text>
            </>
          ) : (
            <text x={s.x - 80} y={s.y + 8} fontSize="12" fontFamily={MONO} fill={G}>200 OK · {28 + s.y % 37}ms</text>
          )}
          {[0, 1, 2, 3, 4, 5, 6, 7].map((b) => (
            <motion.rect key={b} x={s.x - 80 + b * 21} y={s.y + 20} width="16" height="6" style={{ fill: nodeColor(s) }} opacity={0.35 + ((b * 37 + s.y) % 5) * 0.13} />
          ))}
        </g>
      ))}

      {/* failing node pulse */}
      <motion.g style={{ opacity: errOpacity }}>
        <rect x={430 - 95} y={290 - 43} width="190" height="86" fill="none" stroke={R} strokeWidth="2" className="pulse-ring" />
        <rect x={430 - 95} y={290 - 43} width="190" height="86" fill="none" stroke={R} strokeWidth="1" className="pulse-ring" style={{ animationDelay: '0.5s' }} />
      </motion.g>

      {/* MCP bridge: orders -> MCP gateway */}
      <motion.g style={{ opacity: bridgeFade }}>
        <motion.path id="bridge-1" d="M 430 247 C 430 100, 800 80, 930 190" fill="none" stroke={A} strokeWidth="2" style={{ pathLength: bridgeLen, opacity: incOpacity }} />
        <motion.path d="M 430 247 C 430 100, 800 80, 930 190" fill="none" stroke={A} strokeWidth="1" strokeOpacity="0.6" className="flow-fast" style={{ opacity: mcpOpacity }} />
        <motion.g style={{ opacity: mcpOpacity }}>
          <circle r="4" fill={R}>
            <animateMotion dur="1.4s" repeatCount="indefinite"><mpath href="#bridge-1" /></animateMotion>
          </circle>
        </motion.g>

        {/* stack trace snippet */}
        <motion.g style={{ opacity: traceOpacity }} fontFamily={MONO} fontSize="10">
          <rect x="520" y="104" width="300" height="62" fill="#0A0A0C" stroke={R} strokeOpacity="0.6" />
          <text x="532" y="122" fill={R}>Error: ENOMEM heap exhausted</text>
          <text x="532" y="138" fill={MUTE}>  at SessionCache.set (sessionCache.js:42)</text>
          <text x="532" y="154" fill={MUTE}>  at CheckoutController.create (:88)</text>
        </motion.g>

        {/* MCP gateway */}
        <motion.g style={{ opacity: mcpOpacity }}>
          <rect x="930" y="140" width="240" height="120" fill="#0A0A0C" stroke={A} strokeWidth="1.5" />
          <rect x="930" y="140" width="240" height="24" fill={A} />
          <text x="944" y="157" fill="#0A0A0C" fontSize="12" fontWeight="800" fontFamily={MONO}>MCP PROTOCOL BRIDGE</text>
          <text x="944" y="188" fill={INK} fontSize="11" fontFamily={MONO}>jsonrpc: "2.0"</text>
          <text x="944" y="206" fill={INK} fontSize="11" fontFamily={MONO}>method: "tools/call"</text>
          <text x="944" y="224" fill={A} fontSize="11" fontFamily={MONO}>get_live_cloudwatch_logs</text>
          <text x="944" y="242" fill={MUTE} fontSize="10" fontFamily={MONO}>transport: stdio · 3 tools</text>
        </motion.g>

        {/* MCP -> Gemini */}
        <motion.path id="bridge-2" d="M 1170 200 L 1310 200" fill="none" stroke={A} strokeWidth="2" style={{ pathLength: gemLen }} />
        <motion.g style={{ opacity: gemOpacity }}>
          <circle cx="1400" cy="200" r="92" fill="#0A0A0C" stroke={LINE_HI} />
          <circle cx="1400" cy="200" r="76" fill="none" stroke={A} strokeWidth="1.5" strokeDasharray="4 8">
            <animateTransform attributeName="transform" type="rotate" from="0 1400 200" to="360 1400 200" dur="9s" repeatCount="indefinite" />
          </circle>
          <circle cx="1400" cy="200" r="56" fill="none" stroke={G} strokeOpacity="0.7" strokeDasharray="2 6">
            <animateTransform attributeName="transform" type="rotate" from="360 1400 200" to="0 1400 200" dur="6s" repeatCount="indefinite" />
          </circle>
          <path d="M1400 172 L1409 191 L1428 200 L1409 209 L1400 228 L1391 209 L1372 200 L1391 191 Z" fill={A} />
          <text x="1400" y="318" textAnchor="middle" fill={INK} fontSize="13" fontWeight="700" fontFamily={MONO}>GEMINI AI CORE</text>
          <text x="1400" y="334" textAnchor="middle" fill={MUTE} fontSize="10" fontFamily={MONO}>gemini-2.5-flash · root cause</text>
        </motion.g>

        {/* Gemini -> Guardrails */}
        <motion.path id="bridge-3" d="M 1400 292 C 1400 380, 1300 380, 1300 450" fill="none" stroke={A} strokeWidth="2" style={{ pathLength: guardLen }} />

        {/* Guardrail scanner */}
        <motion.g style={{ opacity: guardOpacity }}>
          <rect x="1010" y="450" width="420" height="230" fill="#0A0A0C" stroke={LINE_HI} />
          {[[1010, 450], [1430, 450], [1010, 680], [1430, 680]].map(([cx, cy], i) => (
            <g key={i} stroke={G} strokeWidth="2" fill="none">
              <path d={`M ${cx + (cx < 1200 ? 14 : -14)} ${cy} L ${cx} ${cy} L ${cx} ${cy + (cy < 600 ? 14 : -14)}`} />
            </g>
          ))}
          <text x="1026" y="474" fill={G} fontSize="12" fontWeight="800" fontFamily={MONO}>AI GUARDRAILS · SCANNING PAYLOAD</text>
          {['fs.rmSync(path, {recursive})? ....... none', 'DROP TABLE / TRUNCATE? ......... none', 'process.exit / eval( ? ......... none', 'child_process / curl | sh ? .... none'].map((t, i) => (
            <text key={i} x="1026" y={506 + i * 20} fill={MUTE} fontSize="11" fontFamily={MONO}>{t}</text>
          ))}
          <text x="1026" y="604" fill={INK} fontSize="11" fontFamily={MONO}>+ const MAX_ENTRIES = 5000;</text>
          <text x="1026" y="622" fill={INK} fontSize="11" fontFamily={MONO}>+ while (sessions.size &gt; MAX) evict();</text>
          <motion.g style={{ opacity: scanOpacity }}>
            <rect x="1011" y="451" width="418" height="228" fill="none" />
            <rect x="1011" y="450" width="418" height="3" fill={G} opacity="0.9">
              <animate attributeName="y" values="452;676;452" dur="1.6s" repeatCount="indefinite" />
            </rect>
          </motion.g>
          <motion.text x="1026" y="662" fill={G} fontSize="13" fontWeight="800" fontFamily={MONO} style={{ opacity: cleanOpacity }}>✓ PAYLOAD CLEAN · 14/14 RULES PASSED</motion.text>
        </motion.g>
      </motion.g>

      {/* Stage 4: patch injection */}
      <motion.path d="M 1010 560 C 850 560, 700 420, 525 300" fill="none" stroke={G} strokeWidth="2" style={{ pathLength: healLen, opacity: healOpacity }} />
      <motion.g style={{ x: patchX, y: patchY, opacity: patchOpacity }}>
        <rect x="1060" y="560" width="170" height="64" fill="#06241B" stroke={G} strokeWidth="1.5" />
        <text x="1072" y="582" fill={G} fontSize="11" fontWeight="800" fontFamily={MONO}>PATCH v1.0.3</text>
        <text x="1072" y="600" fill={INK} fontSize="10" fontFamily={MONO}>+ LRU cache, TTL 15m</text>
        <text x="1072" y="614" fill={G} fontSize="10" fontFamily={MONO}>+ guardrail passed</text>
      </motion.g>
      <motion.g style={{ opacity: lockOpacity }}>
        <rect x={430 - 99} y={290 - 47} width="198" height="94" fill="none" stroke={G} strokeWidth="2" />
        <rect x={430 - 99} y={290 - 47} width="198" height="94" fill="none" stroke={G} strokeWidth="1" className="pulse-ring" />
        <rect x={430 + 28} y={290 - 66} width="72" height="20" fill={G} />
        <text x={430 + 64} y={290 - 52} textAnchor="middle" fill="#0A0A0C" fontSize="10" fontWeight="800" fontFamily={MONO}>PATCH LOCKED</text>
      </motion.g>
      <motion.g style={{ opacity: restoredOpacity }}>
        <text x="800" y="780" textAnchor="middle" fill={G} fontSize="15" fontWeight="800" fontFamily={MONO}>ALL 6 SERVICES OPERATIONAL · MTTR 14s</text>
      </motion.g>
    </svg>
  );
}

/* ───────────────────────── Captions + chrome ───────────────────────── */

const STAGES = [
  { n: '01', tag: 'GLOBAL CLOUD TOPOLOGY', title: 'Your infrastructure never sleeps.', body: 'Multi-region AWS rings stream telemetry from every cluster, every second.', range: [0, 0.02, 0.2, 0.25], color: G },
  { n: '02', tag: 'CLUSTER DEEP ZOOM', title: 'Down to the container.', body: 'Microservices, pipelines, live API traffic. Every request is observed.', range: [0.25, 0.29, 0.45, 0.5], color: G },
  { n: '03', tag: 'ANOMALY · MCP GATEWAY', title: 'A 500 hits. The agent wakes.', body: 'Stack traces ride the MCP bridge into Gemini while AI Guardrails inspect every byte.', range: [0.5, 0.54, 0.7, 0.75], color: R },
  { n: '04', tag: 'AUTONOMOUS PATCH INJECTION', title: 'Fixed before you finish your coffee.', body: 'A verified patch locks in. Every node returns to emerald. No pager. No war room.', range: [0.75, 0.79, 0.95, 0.99], color: G },
];

function Caption({ p, stage }) {
  const opacity = useTransform(p, stage.range, [0, 1, 1, 0]);
  const y = useTransform(p, stage.range, [24, 0, 0, -24]);
  return (
    <motion.div style={{ opacity, y }} className="pointer-events-none absolute bottom-10 left-6 max-w-xl md:bottom-16 md:left-14">
      <div className="mb-3 flex items-center gap-3 text-[11px] font-semibold tracking-[0.2em]" style={{ color: stage.color }}>
        <span className="border px-1.5 py-0.5" style={{ borderColor: stage.color }}>{stage.n}</span>
        {stage.tag}
      </div>
      <h2 className="text-2xl font-extrabold leading-tight tracking-tight text-ink md:text-5xl">{stage.title}</h2>
      <p className="mt-3 max-w-md text-xs leading-relaxed text-mute md:text-sm">{stage.body}</p>
    </motion.div>
  );
}

function ProgressRail({ p }) {
  const fill = useTransform(p, [0, 1], ['0%', '100%']);
  return (
    <div className="pointer-events-none absolute right-5 top-1/2 hidden -translate-y-1/2 md:block">
      <div className="relative h-56 w-px bg-line-hi">
        <motion.div className="absolute left-0 top-0 w-px bg-ops-amber" style={{ height: fill }} />
        {STAGES.map((s, i) => (
          <span key={s.n} className="absolute -left-[3px] h-[7px] w-[7px] border border-line-hi bg-carbon" style={{ top: `${i * 33.3}%` }} />
        ))}
      </div>
      <div className="mt-3 text-right text-[10px] tracking-widest text-dim">SCROLL</div>
    </div>
  );
}

export default function ScrollyHero() {
  const ref = useRef(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start start', 'end end'] });
  const p = useSpring(scrollYProgress, { stiffness: 140, damping: 30, mass: 0.35 });

  // Camera
  const worldScale = useTransform(p, [0, 0.3], [1, 4.2]);
  const worldOpacity = useTransform(p, [0.14, 0.29], [1, 0]);
  const clusterScale = useTransform(p, [0.2, 0.4, 0.5, 0.62], [0.35, 1.5, 1.5, 1]);
  const clusterX = useTransform(p, [0.2, 0.4, 0.5, 0.62], ['0vw', '21.75vw', '21.75vw', '0vw']);
  const clusterOpacity = useTransform(p, [0.2, 0.31], [0, 1]);

  const titleOpacity = useTransform(p, [0, 0.08], [1, 0]);
  const titleY = useTransform(p, [0, 0.08], [0, -60]);
  const alertFlash = useTransform(p, [0.5, 0.53, 0.62, 0.75, 0.79], [0, 0.55, 0.22, 0.22, 0]);
  const okFlash = useTransform(p, [0.8, 0.84, 0.92], [0, 0.35, 0.12]);
  const exitFade = useTransform(p, [0.94, 1], [0, 1]);
  const skipOpacity = useTransform(p, [0.9, 0.98], [1, 0]);
  const skipEvents = useTransform(p, (v) => (v > 0.96 ? 'none' : 'auto'));

  const skip = () => document.getElementById('console')?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  return (
    <section ref={ref} className="relative h-[300vh]" aria-label="Kiro-Ops architecture story">
      <div className="sticky top-0 h-screen w-full overflow-hidden bg-carbon">
        <div className="grid-bg absolute inset-0 opacity-70" />

        <motion.div className="absolute inset-0" style={{ scale: worldScale, opacity: worldOpacity }}>
          <WorldScene />
        </motion.div>
        <motion.div className="absolute inset-0" style={{ scale: clusterScale, x: clusterX, opacity: clusterOpacity, transformOrigin: '28.3% 50%' }}>
          <ClusterScene p={p} />
        </motion.div>

        {/* flashes */}
        <motion.div className="pointer-events-none absolute inset-0" style={{ opacity: alertFlash, boxShadow: `inset 0 0 220px 40px ${R}` }} />
        <motion.div className="pointer-events-none absolute inset-0" style={{ opacity: okFlash, boxShadow: `inset 0 0 220px 40px ${G}` }} />

        {/* title */}
        <motion.div style={{ opacity: titleOpacity, y: titleY }} className="pointer-events-none absolute left-6 top-24 md:left-14 md:top-28">
          <div className="mb-3 text-[11px] font-semibold tracking-[0.25em] text-ops-amber">AUTONOMOUS SELF-HEALING SRE AGENT</div>
          <h1 className="text-5xl font-extrabold leading-none tracking-tighter text-ink md:text-8xl">KIRO<span className="text-ops-amber">-</span>OPS</h1>
          <p className="mt-4 max-w-md text-xs leading-relaxed text-mute md:text-sm">Custom MCP server. Gemini root-cause analysis. AI guardrails. Scroll to watch an outage heal itself.</p>
        </motion.div>

        {STAGES.map((s) => (
          <Caption key={s.n} p={p} stage={s} />
        ))}
        <ProgressRail p={p} />

        <motion.div className="pointer-events-none absolute inset-x-0 bottom-0 h-48 bg-linear-to-t from-carbon to-transparent" style={{ opacity: exitFade }} />

        <motion.button
          type="button"
          onClick={skip}
          style={{ opacity: skipOpacity, pointerEvents: skipEvents }}
          className="fixed bottom-6 right-6 z-40 flex items-center gap-2 border border-line-hi bg-carbon/90 px-4 py-2.5 text-xs font-semibold tracking-wide text-ink backdrop-blur transition-colors hover:border-ops-amber hover:text-ops-amber md:right-14"
        >
          Skip to Live Console <ChevronDown size={14} />
        </motion.button>
      </div>
    </section>
  );
}
