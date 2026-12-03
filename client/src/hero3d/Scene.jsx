import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { Html, Line } from '@react-three/drei';
import { applyEnergy, arcControls, clamp01, createEnergyMaterial, createTrailGeometry, createTrailMaterial, setArc, sm, tint } from './shaders.js';

/* ───────────── world layout ───────────── */
const TAU = Math.PI * 2;
const CORE = new THREE.Vector3(0, 0, 0);
const MCP = new THREE.Vector3(12.5, 1.6, -3.2);
const GEMINI = new THREE.Vector3(21, 4.2, -10);
const WORLD_CENTER = new THREE.Vector3(7, 1, -2);
const CORE_EXIT = new THREE.Vector3(1.8, 0.2, 0);

const ORBITS = [
  { r: 6.5, tilt: new THREE.Euler(0.35, 0, 0.1), speed: 0.3 },
  { r: 8.8, tilt: new THREE.Euler(-0.25, 0, 0.3), speed: -0.22 },
  { r: 11.2, tilt: new THREE.Euler(0.12, 0, -0.35), speed: 0.16 },
];
const NODES_PER_ORBIT = 4;

function orbitPoint(out, ring, angle) {
  return out.set(Math.cos(angle) * ORBITS[ring].r, 0, Math.sin(angle) * ORBITS[ring].r).applyEuler(ORBITS[ring].tilt);
}
/** The anomaly node's orbit is scroll-driven so it always swings toward the MCP bridge during chapter 3. */
const anomalyAngle = (p, t) => -(p - 0.62) * 5.0 + Math.sin(t * 0.4) * 0.08;

/* ───────────── shared runtime state (one object, mutated every frame) ───────────── */
function useRuntime(progress) {
  const rt = useRef({
    p: 0, prevP: 0, vel: 0, time: 0,
    anomaly: 0, scan: 0, act: 0, heal: 0, flash: 0,
    phases: [0, 0, 0, 0],
    anomalyPos: new THREE.Vector3(6.5, 0, 0),
  }).current;

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.1);
    const p = clamp01(progress.get());
    const v = Math.min(3, Math.abs(p - rt.prevP) / Math.max(dt, 1e-4));
    rt.vel += (v - rt.vel) * Math.min(1, dt * 6);
    rt.prevP = p;
    rt.p = p;
    rt.time = state.clock.elapsedTime;

    rt.anomaly = sm(0.46, 0.52, p) * (1 - sm(0.77, 0.83, p));
    rt.scan = sm(0.6, 0.64, p) * (1 - sm(0.74, 0.78, p));
    rt.act = sm(0.5, 0.56, p) * (1 - sm(0.8, 0.88, p));
    rt.heal = sm(0.78, 0.84, p);
    rt.flash = rt.heal * (1 - sm(0.84, 0.93, p));

    // Particle streams accelerate with scroll position and scroll velocity
    const speed = 0.07 + p * 0.22 + rt.vel * 1.8;
    for (let i = 0; i < rt.phases.length; i++) rt.phases[i] = (rt.phases[i] + dt * speed * (1 + i * 0.12)) % 1;

    orbitPoint(rt.anomalyPos, 0, anomalyAngle(p, rt.time));
  }, -10);
  return rt;
}

/* ───────────── cinematic camera rig ───────────── */
const mkKey = () => ({ pos: new THREE.Vector3(), look: new THREE.Vector3(), fov: 50 });

function CameraRig({ rt, pointer }) {
  const keys = useMemo(() => [mkKey(), mkKey(), mkKey(), mkKey(), mkKey()], []);
  const cur = useMemo(() => ({ pos: new THREE.Vector3(), look: new THREE.Vector3(), fov: 55, init: false }), []);
  const tgt = useMemo(() => ({ pos: new THREE.Vector3(), look: new THREE.Vector3() }), []);
  const tmp = useMemo(() => new THREE.Vector3(), []);

  useFrame((state, delta) => {
    const { camera } = state;
    const dt = Math.min(delta, 0.1);
    const t = rt.time;
    const p = rt.p;

    // Chapter keyframes: 0 wide orbit | 25 dive start | 50 anomaly | 75 MCP bridge close-up | 100 pull-back reveal
    const a0 = 0.35 + t * 0.045;
    const set = (k, angle, r, h, fov) => {
      k.pos.set(WORLD_CENTER.x + Math.sin(angle) * r, WORLD_CENTER.y + h, WORLD_CENTER.z + Math.cos(angle) * r);
      k.look.copy(WORLD_CENTER);
      k.fov = fov;
    };
    set(keys[0], a0, 27, 9, 55);
    set(keys[1], a0 + 0.85, 18, 6, 50);
    keys[2].look.copy(CORE).lerp(rt.anomalyPos, 0.75);
    keys[2].pos.copy(keys[2].look).add(tmp.set(-3.2, 1.8, 7.5));
    keys[2].fov = 38;
    keys[3].look.copy(rt.anomalyPos).lerp(MCP, 0.5);
    keys[3].pos.copy(keys[3].look).add(tmp.set(-1.5, 1.8, 8.5));
    keys[3].fov = 42;
    keys[4].pos.set(6, 12, 36);
    keys[4].look.set(6, -7, 0);
    keys[4].fov = 62;

    const seg = Math.min(3, Math.floor(p / 0.25));
    const lt = clamp01((p - seg * 0.25) / 0.25);
    const e = lt * lt * (3 - 2 * lt);
    const a = keys[seg];
    const b = keys[seg + 1];
    tgt.pos.copy(a.pos).lerp(b.pos, e);
    tgt.look.copy(a.look).lerp(b.look, e);
    const fov = a.fov + (b.fov - a.fov) * e;

    // pointer parallax (weaker when zoomed in) + a short camera shake when the anomaly hits
    const par = 1 - sm(0.25, 0.6, p) * 0.6;
    tgt.pos.x += pointer.current.x * 0.9 * par;
    tgt.pos.y += pointer.current.y * 0.55 * par;
    const shake = sm(0.49, 0.51, p) * (1 - sm(0.52, 0.57, p)) * 0.09;
    tgt.pos.x += Math.sin(t * 61) * shake;
    tgt.pos.y += Math.cos(t * 53) * shake;

    if (!cur.init) {
      cur.pos.copy(tgt.pos);
      cur.look.copy(tgt.look);
      cur.fov = fov;
      cur.init = true;
    }
    const k = 1 - Math.exp(-dt * 5.5); // frame-rate independent damping
    cur.pos.lerp(tgt.pos, k);
    cur.look.lerp(tgt.look, k);
    cur.fov += (fov - cur.fov) * k;

    camera.position.copy(cur.pos);
    camera.lookAt(cur.look);
    if (Math.abs(camera.fov - cur.fov) > 0.02) {
      camera.fov = cur.fov;
      camera.updateProjectionMatrix();
    }
  });
  return null;
}

/* ───────────── labels (DOM anchored in 3D) ───────────── */
function Label({ rt, text, sub, tone = 'text-ops-green', show, position = [0, 0, 0] }) {
  const el = useRef(null);
  useFrame(() => {
    if (el.current) el.current.style.opacity = String(clamp01(show(rt)));
  });
  return (
    <Html position={position} center zIndexRange={[5, 0]} style={{ pointerEvents: 'none' }}>
      <div ref={el} style={{ opacity: 0 }} className="whitespace-nowrap border border-line-hi bg-carbon/80 px-2 py-1 text-[10px] font-semibold tracking-wider backdrop-blur-sm">
        <span className={tone}>{text}</span>
        {sub && <span className="ml-2 text-dim">{sub}</span>}
      </div>
    </Html>
  );
}

/* ───────────── cloud core: energy sphere + 3 pulse rings ───────────── */
function CloudCore({ rt }) {
  const sphereGeo = useMemo(() => new THREE.IcosahedronGeometry(1.6, 4), []);
  const ringGeos = useMemo(() => [2.5, 3.4, 4.3].map((r, i) => new THREE.TorusGeometry(r, 0.04 + i * 0.006, 12, 180)), []);
  const sphereMat = useMemo(() => createEnergyMaterial({ mode: 0, freq: 5, speed: 2.6, fresnel: 2.2, displace: 0.05 }), []);
  const ringMats = useMemo(() => [0, 1, 2].map((i) => createEnergyMaterial({ mode: 1, freq: 6 + i * 2, speed: 2.6 - i * 0.5, fresnel: 1.4, opacity: 0.95 })), []);
  const rings = useRef([]);
  const group = useRef();

  useEffect(() => () => {
    sphereGeo.dispose();
    sphereMat.dispose();
    ringGeos.forEach((g) => g.dispose());
    ringMats.forEach((m) => m.dispose());
  }, [sphereGeo, sphereMat, ringGeos, ringMats]);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.1);
    const boost = 1 + rt.p * 1.5;
    const kw = { wA: 0.55, wS: 1, wAct: 0.15, intensity: 1 + rt.anomaly * 0.3 + rt.flash * 0.8, flash: rt.flash * 0.6 + rt.anomaly * 0.12 };
    applyEnergy(sphereMat, rt, kw);
    ringMats.forEach((m) => applyEnergy(m, rt, kw));
    rings.current.forEach((r, i) => {
      if (!r) return;
      r.rotation.x += dt * (0.25 + i * 0.12) * boost * (i % 2 ? -1 : 1);
      r.rotation.y += dt * (0.18 + i * 0.1) * boost;
    });
    if (group.current) group.current.scale.setScalar(1 + rt.flash * 0.12 + Math.sin(rt.time * 2.0) * 0.015);
  });

  return (
    <group ref={group}>
      <mesh geometry={sphereGeo} material={sphereMat} />
      {ringGeos.map((g, i) => (
        <mesh key={i} ref={(m) => (rings.current[i] = m)} geometry={g} material={ringMats[i]} rotation={[0.5 + i * 0.7, i * 0.9, i * 0.4]} />
      ))}
      <Label rt={rt} text="CLOUD CORE" sub="AWS · multi-region" position={[0, 2.4, 0]} show={(r) => 1 - sm(0.3, 0.45, r.p)} />
    </group>
  );
}

/* ───────────── orbiting microservice nodes (incl. the anomaly node) ───────────── */
function Nodes({ rt }) {
  const geo = useMemo(() => new THREE.OctahedronGeometry(0.3, 1), []);
  const shockGeo = useMemo(() => new THREE.IcosahedronGeometry(0.7, 2), []);
  const nodeMat = useMemo(() => createEnergyMaterial({ mode: 0, freq: 14, speed: 3, fresnel: 1.8 }), []);
  const anomMat = useMemo(() => createEnergyMaterial({ mode: 0, freq: 14, speed: 4, fresnel: 1.6 }), []);
  const shockMat = useMemo(() => createEnergyMaterial({ mode: 0, freq: 6, speed: 5, fresnel: 3 }), []);
  const meshes = useRef([]);
  const anomRef = useRef();
  const shockRef = useRef();
  const tmp = useMemo(() => new THREE.Vector3(), []);

  const list = useMemo(() => {
    const out = [];
    ORBITS.forEach((_, ring) => {
      for (let k = 0; k < NODES_PER_ORBIT; k++) {
        if (ring === 0 && k === 0) continue; // the anomaly node is driven separately
        out.push({ ring, base: (k / NODES_PER_ORBIT) * TAU + ring * 0.7 });
      }
    });
    return out;
  }, []);

  useEffect(() => () => {
    geo.dispose();
    shockGeo.dispose();
    nodeMat.dispose();
    anomMat.dispose();
    shockMat.dispose();
  }, [geo, shockGeo, nodeMat, anomMat, shockMat]);

  useFrame(() => {
    applyEnergy(nodeMat, rt, { wA: 0.15, wS: 0.3, intensity: 0.9 });
    applyEnergy(anomMat, rt, { wA: 1, wS: 0.55, intensity: 1.1 + rt.anomaly * (1.2 + Math.sin(rt.time * 14) * 0.5) + rt.flash * 0.6, flash: rt.anomaly * 0.25 + rt.flash * 0.4 });
    list.forEach((n, i) => {
      const m = meshes.current[i];
      if (!m) return;
      orbitPoint(tmp, n.ring, n.base + rt.time * ORBITS[n.ring].speed);
      m.position.copy(tmp);
      m.rotation.y = rt.time * 0.8 + i;
    });
    if (anomRef.current) {
      anomRef.current.position.copy(rt.anomalyPos);
      anomRef.current.scale.setScalar(1.35 + rt.anomaly * (0.45 + Math.sin(rt.time * 12) * 0.12));
      anomRef.current.rotation.y = rt.time * 1.4;
    }
    if (shockRef.current) {
      const loop = (rt.time * 0.9) % 1;
      shockRef.current.position.copy(rt.anomalyPos);
      shockRef.current.scale.setScalar(0.6 + loop * 2.4);
      shockRef.current.visible = rt.anomaly > 0.02;
      applyEnergy(shockMat, rt, { wA: 1, wS: 0, intensity: 0.9, opacity: (1 - loop) * rt.anomaly * 0.8 });
    }
  });

  return (
    <group>
      {list.map((n, i) => (
        <mesh key={i} ref={(m) => (meshes.current[i] = m)} geometry={geo} material={nodeMat} />
      ))}
      <mesh ref={anomRef} geometry={geo} material={anomMat} />
      <mesh ref={shockRef} geometry={shockGeo} material={shockMat} visible={false} />
      <AnomalyLabel rt={rt} />
    </group>
  );
}

function AnomalyLabel({ rt }) {
  const ref = useRef();
  useFrame(() => ref.current && ref.current.position.copy(rt.anomalyPos));
  return (
    <group ref={ref}>
      <Label rt={rt} text="orders-service" sub="HTTP 500" tone="text-ops-red" position={[0, 0.9, 0]} show={(r) => sm(0.48, 0.53, r.p) * (1 - sm(0.78, 0.84, r.p))} />
      <Label rt={rt} text="orders-service" sub="PATCH LOCKED" tone="text-ops-green" position={[0, 0.9, 0]} show={(r) => sm(0.84, 0.9, r.p)} />
    </group>
  );
}

/* ───────────── MCP Protocol Bridge (portal gate) ───────────── */
function McpBridge({ rt }) {
  const gate = useMemo(() => new THREE.TorusGeometry(1.7, 0.05, 12, 120), []);
  const inner = useMemo(() => new THREE.TorusGeometry(1.15, 0.035, 12, 100), []);
  const disc = useMemo(() => new THREE.CircleGeometry(1.65, 64), []);
  const core = useMemo(() => new THREE.OctahedronGeometry(0.4, 1), []);
  const ringMat = useMemo(() => createEnergyMaterial({ mode: 1, freq: 8, speed: 3.2, fresnel: 1.4 }), []);
  const discMat = useMemo(() => createEnergyMaterial({ mode: 2, freq: 7, speed: 4, fresnel: 3, opacity: 0.55 }), []);
  const coreMat = useMemo(() => createEnergyMaterial({ mode: 0, freq: 10, speed: 3, fresnel: 2 }), []);
  const innerRef = useRef();
  const group = useRef();

  useEffect(() => () => {
    [gate, inner, disc, core, ringMat, discMat, coreMat].forEach((o) => o.dispose());
  }, [gate, inner, disc, core, ringMat, discMat, coreMat]);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.1);
    const live = 0.35 + rt.act * 0.9;
    const kw = { wA: 0, wS: 1, wAct: 1, intensity: live };
    applyEnergy(ringMat, rt, kw);
    applyEnergy(coreMat, rt, kw);
    applyEnergy(discMat, rt, { ...kw, opacity: 0.12 + rt.act * 0.5 });
    if (innerRef.current) innerRef.current.rotation.z += dt * (0.6 + rt.act * 2.4);
    if (group.current) group.current.rotation.y = Math.PI / 2.4 + Math.sin(rt.time * 0.5) * 0.08;
  });

  return (
    <group position={MCP.toArray()}>
      <group ref={group}>
        <mesh geometry={gate} material={ringMat} />
        <mesh ref={innerRef} geometry={inner} material={ringMat} />
        <mesh geometry={disc} material={discMat} />
      </group>
      <mesh geometry={core} material={coreMat} />
      <Label rt={rt} text="MCP PROTOCOL BRIDGE" sub="JSON-RPC 2.0" tone="text-ops-amber" position={[0, 2.4, 0]} show={(r) => sm(0.2, 0.4, r.p) * 0.55 + sm(0.5, 0.56, r.p) * 0.45} />
    </group>
  );
}

/* ───────────── Gemini AI engine ───────────── */
function GeminiEngine({ rt }) {
  const core = useMemo(() => new THREE.IcosahedronGeometry(1.35, 3), []);
  const shell = useMemo(() => new THREE.IcosahedronGeometry(1.9, 1), []);
  const ringG = useMemo(() => new THREE.TorusGeometry(2.5, 0.035, 10, 140), []);
  const coreMat = useMemo(() => createEnergyMaterial({ mode: 0, freq: 6, speed: 2.8, fresnel: 2 }), []);
  const ringMat = useMemo(() => createEnergyMaterial({ mode: 1, freq: 10, speed: 2.2, fresnel: 1.4 }), []);
  const ringA = useRef();
  const ringB = useRef();

  useEffect(() => () => {
    [core, shell, ringG, coreMat, ringMat].forEach((o) => o.dispose());
  }, [core, shell, ringG, coreMat, ringMat]);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.1);
    const kw = { wA: 0, wS: 1, wAct: 0.7, intensity: 0.7 + rt.act * 0.6 + rt.scan * 0.5, flash: rt.flash * 0.3 };
    applyEnergy(coreMat, rt, kw);
    applyEnergy(ringMat, rt, kw);
    if (ringA.current) ringA.current.rotation.x += dt * 0.6;
    if (ringB.current) ringB.current.rotation.y += dt * 0.45;
  });

  return (
    <group position={GEMINI.toArray()}>
      <mesh geometry={core} material={coreMat} />
      <mesh geometry={shell}>
        <meshBasicMaterial color="#F59E0B" wireframe transparent opacity={0.18} depthWrite={false} />
      </mesh>
      <mesh ref={ringA} geometry={ringG} material={ringMat} rotation={[1.1, 0, 0.3]} />
      <mesh ref={ringB} geometry={ringG} material={ringMat} rotation={[0.3, 0.8, 1.2]} scale={0.8} />
      <Label rt={rt} text="GEMINI AI CORE" sub="gemini-2.5-flash" tone="text-ops-amber" position={[0, 3.2, 0]} show={(r) => sm(0.2, 0.4, r.p) * 0.55 + sm(0.54, 0.6, r.p) * 0.45} />
    </group>
  );
}

/* ───────────── particle trails along spline paths ───────────── */
function Trail({ rt, index, ends, color, intensity, packets = 26 }) {
  const geo = useMemo(() => createTrailGeometry(packets, 10, 11 + index * 17), [packets, index]);
  const mat = useMemo(() => createTrailMaterial({ size: 7 }), []);
  const gl = useThree((s) => s.gl);

  useEffect(() => () => {
    geo.dispose();
    mat.dispose();
  }, [geo, mat]);

  useFrame(() => {
    const u = mat.uniforms;
    ends(u, rt);
    u.uPhase.value = rt.phases[index];
    u.uPixelRatio.value = gl.getPixelRatio();
    u.uIntensity.value = intensity(rt);
    color(u.uColor.value, rt);
  });

  return <points geometry={geo} material={mat} frustumCulled={false} />;
}

function Trails({ rt }) {
  return (
    <>
      <Trail rt={rt} index={0} ends={(u) => setArc(u, CORE_EXIT, MCP, 3.4, 2.4)} color={(c, r) => tint(c, r, 0, 0, 1)} intensity={(r) => 0.55 + 0.45 * sm(0, 0.3, r.p)} />
      <Trail rt={rt} index={1} ends={(u) => setArc(u, MCP, GEMINI, 3, -2.2)} color={(c, r) => tint(c, r, 0, 1, 1)} intensity={(r) => 0.18 + 0.82 * r.act} />
      <Trail rt={rt} index={2} ends={(u, r) => setArc(u, r.anomalyPos, MCP, 1.8, 1.4)} color={(c, r) => tint(c, r, 1, 0, 0)} intensity={(r) => r.anomaly * 1.1} packets={22} />
      <Trail rt={rt} index={3} ends={(u, r) => setArc(u, GEMINI, r.anomalyPos, 5.5, -3)} color={(c) => c.set(0.0627, 0.7255, 0.5059)} intensity={(r) => r.heal * (1 - sm(0.9, 0.98, r.p)) * 1.3} />
    </>
  );
}
/* ───────────── set dressing ───────────── */
function OrbitGuides() {
  const circle = useMemo(() => Array.from({ length: 97 }, (_, i) => new THREE.Vector3(Math.cos((i / 96) * TAU), 0, Math.sin((i / 96) * TAU))), []);
  const splines = useMemo(
    () => [arcControls(CORE_EXIT, MCP, 3.4, 2.4), arcControls(MCP, GEMINI, 3, -2.2)].map((c) => new THREE.CubicBezierCurve3(...c).getPoints(60)),
    [],
  );
  return (
    <group>
      {ORBITS.map((o, i) => (
        <group key={i} rotation={o.tilt} scale={o.r}>
          <Line points={circle} color="#2C2C33" lineWidth={1} transparent opacity={0.55} />
        </group>
      ))}
      {splines.map((pts, i) => (
        <Line key={i} points={pts} color="#2C2C33" lineWidth={1} transparent opacity={0.6} dashed dashSize={0.3} gapSize={0.25} />
      ))}
    </group>
  );
}

function Starfield() {
  const geo = useMemo(() => {
    const n = 900;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const r = 45 + Math.random() * 60;
      const th = Math.random() * TAU;
      const ph = Math.acos(2 * Math.random() - 1);
      pos[i * 3] = 7 + r * Math.sin(ph) * Math.cos(th);
      pos[i * 3 + 1] = r * Math.cos(ph) * 0.7;
      pos[i * 3 + 2] = -2 + r * Math.sin(ph) * Math.sin(th);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    return g;
  }, []);
  useEffect(() => () => geo.dispose(), [geo]);
  return (
    <points geometry={geo} frustumCulled={false}>
      <pointsMaterial color="#5A5A63" size={0.16} sizeAttenuation transparent opacity={0.7} depthWrite={false} />
    </points>
  );
}

/** Frees every GPU resource in the scene when the canvas unmounts. */
function Disposer() {
  const scene = useThree((s) => s.scene);
  useEffect(
    () => () => {
      scene.traverse((o) => {
        o.geometry?.dispose?.();
        const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
        mats.forEach((m) => {
          Object.values(m.uniforms ?? {}).forEach((u) => u?.value?.isTexture && u.value.dispose());
          m.dispose?.();
        });
      });
    },
    [scene],
  );
  return null;
}

export default function Scene({ progress, pointer }) {
  const rt = useRuntime(progress);
  return (
    <>
      <color attach="background" args={['#0A0A0C']} />
      <fog attach="fog" args={['#0A0A0C', 32, 95]} />
      <CameraRig rt={rt} pointer={pointer} />
      <Starfield />
      <gridHelper args={[140, 70, '#1F1F23', '#141418']} position={[7, -7, -4]} />
      <OrbitGuides />
      <CloudCore rt={rt} />
      <Nodes rt={rt} />
      <McpBridge rt={rt} />
      <GeminiEngine rt={rt} />
      <Trails rt={rt} />
      <Disposer />
    </>
  );
}
