import { useEffect, useRef, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { PerformanceMonitor } from '@react-three/drei';
import { AnimatePresence, motion, useMotionValueEvent, useScroll, useSpring, useTransform } from 'framer-motion';
import { ChevronDown } from 'lucide-react';
import Scene from './Scene.jsx';
import { KineticLine, KineticTag } from './KineticText.jsx';

const G = '#10B981';
const R = '#EF4444';
const A = '#F59E0B';

const CHAPTERS = [
  { n: '01', tag: 'GLOBAL CLOUD TOPOLOGY', title: 'Your infrastructure never sleeps.', body: 'A multi-ring cloud core and its orbiting microservices stream telemetry across every region, every second.', color: G },
  { n: '02', tag: 'CLUSTER DEEP DIVE', title: 'Down into the service rings.', body: 'The camera dives between live microservice orbits. Every node, every request, observed.', color: G },
  { n: '03', tag: 'ANOMALY · MCP PROTOCOL BRIDGE', title: 'A 500 hits. The agent wakes.', body: 'The failing node flashes crimson. Stack traces ride the MCP bridge to Gemini while three guardrail layers scan the payload.', color: R },
  { n: '04', tag: 'AUTONOMOUS PATCH INJECTION', title: 'Fixed before you finish your coffee.', body: 'A verified patch streams back and locks in. Every node returns to emerald. Pull back to Mission Control.', color: G },
];

const chapterOf = (p) => (p < 0.25 ? 0 : p < 0.5 ? 1 : p < 0.75 ? 2 : 3);
const phaseOf = (p) =>
  p < 0.5 ? ['SYSTEM HEALTHY', G] : p < 0.6 ? ['ANOMALY DETECTED', R] : p < 0.75 ? ['GUARDRAIL SCAN', A] : p < 0.8 ? ['PATCH INJECTING', A] : ['PATCH LOCKED · HEALTHY', G];

export default function ScrollyHero3D({ onFail }) {
  const ref = useRef(null);
  const pointer = useRef({ x: 0, y: 0 });
  const maxDpr = Math.min(typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1, 1.75);
  const [dpr, setDpr] = useState(maxDpr);
  const [visible, setVisible] = useState(true);
  const [chapter, setChapter] = useState(0);
  const [phase, setPhase] = useState(phaseOf(0));
  const chapterRef = useRef(0);
  const phaseRef = useRef(phaseOf(0)[0]);

  const { scrollYProgress } = useScroll({ target: ref, offset: ['start start', 'end end'] });
  const p = useSpring(scrollYProgress, { stiffness: 140, damping: 30, mass: 0.35 });

  useMotionValueEvent(p, 'change', (v) => {
    const c = chapterOf(v);
    if (c !== chapterRef.current) {
      chapterRef.current = c;
      setChapter(c);
    }
    const ph = phaseOf(v);
    if (ph[0] !== phaseRef.current) {
      phaseRef.current = ph[0];
      setPhase(ph);
    }
  });

  // Pointer parallax without giving the canvas pointer events (the page must keep scrolling on touch)
  useEffect(() => {
    const onMove = (e) => {
      pointer.current.x = (e.clientX / window.innerWidth) * 2 - 1;
      pointer.current.y = -((e.clientY / window.innerHeight) * 2 - 1);
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => window.removeEventListener('pointermove', onMove);
  }, []);

  // Stop rendering whenever the hero is off-screen so the dashboard below never pays for WebGL
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return undefined;
    const io = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { threshold: 0 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const alertFlash = useTransform(p, [0.5, 0.53, 0.62, 0.75, 0.79], [0, 0.5, 0.2, 0.2, 0]);
  const okFlash = useTransform(p, [0.8, 0.84, 0.92], [0, 0.3, 0.1]);
  const exitFade = useTransform(p, [0.9, 1], [0, 1]);
  const skipOpacity = useTransform(p, [0.9, 0.98], [1, 0]);
  const skipEvents = useTransform(p, (v) => (v > 0.96 ? 'none' : 'auto'));
  const captionY = useSpring(useTransform(p, [0, 1], [0, -36]), { stiffness: 70, damping: 18 });
  const railFill = useTransform(p, [0, 1], ['0%', '100%']);

  const skip = () => document.getElementById('console')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const ch = CHAPTERS[chapter];

  return (
    <section ref={ref} className="relative h-[300vh]" aria-label="Kiro-Ops 3D architecture story">
      <div className="sticky top-0 h-screen w-full overflow-hidden bg-carbon">
        <div className="pointer-events-none absolute inset-0" aria-hidden>
          <Canvas
            frameloop={visible ? 'always' : 'never'}
            dpr={dpr}
            camera={{ position: [7, 10, 29], fov: 55, near: 0.1, far: 220 }}
            gl={{ antialias: dpr < 2, alpha: false, powerPreference: 'high-performance', stencil: false }}
            onCreated={({ gl }) => {
              // Safety nets: a lost context or a GLSL compile error drops to the 2D hero instead of leaving a blank screen
              gl.debug.onShaderError = () => onFail('shader-error');
              gl.domElement.addEventListener('webglcontextlost', (e) => {
                e.preventDefault();
                onFail('context-lost');
              });
            }}
          >
            <PerformanceMonitor flipflops={3} onDecline={() => setDpr(1)} onIncline={() => setDpr(maxDpr)} onFallback={() => onFail('low-fps')} />
            <Scene progress={p} pointer={pointer} />
          </Canvas>
        </div>

        {/* flashes */}
        <motion.div className="pointer-events-none absolute inset-0" style={{ opacity: alertFlash, boxShadow: `inset 0 0 220px 40px ${R}` }} />
        <motion.div className="pointer-events-none absolute inset-0" style={{ opacity: okFlash, boxShadow: `inset 0 0 220px 40px ${G}` }} />
        <div className="pointer-events-none absolute inset-0" style={{ boxShadow: 'inset 0 0 180px 60px #0A0A0C' }} />

        {/* title (chapter 1) */}
        <div className="pointer-events-none absolute left-6 top-24 md:left-14 md:top-28">
          <KineticTag active={chapter === 0} color={A}>AUTONOMOUS SELF-HEALING SRE AGENT</KineticTag>
          <h1 className="text-5xl font-extrabold leading-none tracking-tighter text-ink md:text-8xl">
            <KineticLine text="KIRO-OPS" by="char" active={chapter === 0} stagger={0.06} delay={0.15} />
          </h1>
        </div>

        {/* HUD */}
        <div className="pointer-events-none absolute right-6 top-24 text-right md:right-14 md:top-28">
          <div className="flex items-center justify-end gap-2 text-[11px] font-bold tracking-[0.2em]" style={{ color: phase[1] }}>
            <span className={`inline-block h-2 w-2 ${phase[1] === R ? 'blink' : ''}`} style={{ background: phase[1] }} />
            <KineticLine key={phase[0]} text={phase[0]} active by="word" stagger={0.05} delay={0} />
          </div>
        </div>

        {/* chapter caption */}
        <motion.div style={{ y: captionY }} className="pointer-events-none absolute bottom-10 left-6 max-w-xl md:bottom-16 md:left-14">
          <motion.div
            key={`ghost-${chapter}`}
            initial={{ y: 50, opacity: 0 }}
            animate={{ y: 0, opacity: 0.09 }}
            transition={{ type: 'spring', stiffness: 120, damping: 14 }}
            className="absolute -top-24 -left-2 select-none text-[9rem] font-extrabold leading-none tracking-tighter text-ink md:-top-32 md:text-[12rem]"
            aria-hidden
          >
            {ch.n}
          </motion.div>
          <AnimatePresence mode="wait">
          <motion.div key={chapter} className="relative" exit={{ opacity: 0, y: -22, transition: { type: 'spring', stiffness: 320, damping: 30 } }}>
            <KineticTag active color={ch.color}>
              <span className="border px-1.5 py-0.5" style={{ borderColor: ch.color }}>{ch.n}</span>
              {ch.tag}
            </KineticTag>
            <h2 className="text-2xl font-extrabold leading-tight tracking-tight text-ink md:text-5xl">
              <KineticLine text={ch.title} active stagger={0.07} delay={0.1} />
            </h2>
            <p className="mt-3 max-w-md text-xs leading-relaxed text-mute md:text-sm">
              <KineticLine text={ch.body} active stagger={0.012} delay={0.35} unitClass="" />
            </p>
          </motion.div>
          </AnimatePresence>
        </motion.div>

        {/* progress rail */}
        <div className="pointer-events-none absolute right-5 top-1/2 hidden -translate-y-1/2 md:block">
          <div className="relative h-56 w-px bg-line-hi">
            <motion.div className="absolute left-0 top-0 w-px bg-ops-amber" style={{ height: railFill }} />
            {CHAPTERS.map((c, i) => (
              <motion.span key={c.n} className="absolute -left-[3px] h-[7px] w-[7px] border border-line-hi" animate={{ background: i <= chapter ? A : '#0A0A0C' }} style={{ top: `${i * 33.3}%` }} />
            ))}
          </div>
          <div className="mt-3 text-right text-[10px] tracking-widest text-dim">SCROLL</div>
        </div>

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
