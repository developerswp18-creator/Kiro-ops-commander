import * as THREE from 'three';

/* Brand palette as raw sRGB triplets. Shaders write straight to the framebuffer, so no colour-space conversion is applied. */
export const EMERALD = [0x10 / 255, 0xb9 / 255, 0x81 / 255];
export const CRIMSON = [0xef / 255, 0x44 / 255, 0x44 / 255];
export const AMBER = [0xf5 / 255, 0x9e / 255, 0x0b / 255];

export const clamp01 = (v) => Math.min(1, Math.max(0, v));
/** smoothstep(a, b, x) */
export const sm = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

function lerpToward(out, arr, t) {
  out.x += (arr[0] - out.x) * t;
  out.y += (arr[1] - out.y) * t;
  out.z += (arr[2] - out.z) * t;
}

/**
 * Dynamic colour shift: emerald when healthy -> crimson during the anomaly -> amber during the guardrail scan / MCP activation.
 * wA, wS, wAct are per-object sensitivities to each phase (0..1).
 */
export function tint(out, s, wA = 0, wS = 0, wAct = 0) {
  out.set(EMERALD[0], EMERALD[1], EMERALD[2]);
  lerpToward(out, CRIMSON, clamp01(s.anomaly * wA));
  lerpToward(out, AMBER, clamp01(Math.max(s.scan * wS, s.act * wAct)));
  return out;
}

/* ───────────── Energy + fresnel shader (core, rings, nodes, portal) ───────────── */

const ENERGY_VERT = /* glsl */ `
  uniform float uTime;
  uniform float uDisplace;
  varying vec3 vNormalV;
  varying vec3 vViewDir;
  varying vec3 vObjPos;
  varying vec2 vUv;

  void main() {
    vUv = uv;
    vObjPos = position;
    float wob = sin(position.y * 3.0 + uTime * 1.6) * uDisplace;
    vec3 displaced = position + normal * wob;
    vec4 mv = modelViewMatrix * vec4(displaced, 1.0);
    vNormalV = normalize(normalMatrix * normal);
    vViewDir = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }
`;

const ENERGY_FRAG = /* glsl */ `
  uniform float uTime;
  uniform vec3 uColor;
  uniform float uIntensity;
  uniform float uFresnelPower;
  uniform float uFreq;
  uniform float uSpeed;
  uniform float uMode;
  uniform float uFlash;
  uniform float uOpacity;
  varying vec3 vNormalV;
  varying vec3 vViewDir;
  varying vec3 vObjPos;
  varying vec2 vUv;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  void main() {
    vec3 N = normalize(vNormalV);
    vec3 V = normalize(vViewDir);
    float ndv = abs(dot(N, V));
    float fres = pow(1.0 - clamp(ndv, 0.0, 1.0), uFresnelPower);

    // uMode 0: vertical bands (sphere, nodes) | 1: travelling along a ring (uv.x) | 2: radial rings (disc)
    float c0 = vObjPos.y + 0.35 * sin(vObjPos.x * 2.0 + uTime * 0.7);
    float c1 = vUv.x * 6.2831853;
    float c2 = length(vObjPos.xy);
    float coord = uMode < 0.5 ? c0 : (uMode < 1.5 ? c1 : c2);

    float wave = 0.5 + 0.5 * sin(coord * uFreq - uTime * uSpeed);
    float pulse = pow(wave, 6.0);
    float bands = uMode < 0.5 ? 1.0 : 0.0;
    float lines = pow(0.5 + 0.5 * sin(vObjPos.y * 16.0 - uTime * 2.2), 14.0) * bands * 0.5;
    float flick = 0.93 + 0.07 * hash(vec2(floor(uTime * 24.0), vObjPos.x + vObjPos.y + vObjPos.z));

    float energy = (0.16 + fres * 1.6 + pulse * 0.9 + lines) * uIntensity * flick + uFlash * (0.4 + fres * 1.6);
    vec3 col = mix(uColor, vec3(1.0), clamp(fres * 0.35 + pulse * 0.12, 0.0, 0.5));
    float alpha = clamp((0.10 + fres * 0.95 + pulse * 0.5 + lines * 0.6 + uFlash * 0.4) * uOpacity, 0.0, 1.0);
    gl_FragColor = vec4(col * energy, alpha);
  }
`;

export function createEnergyMaterial({ mode = 0, freq = 5, speed = 2.4, fresnel = 2.2, displace = 0, opacity = 1 } = {}) {
  const m = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Vector3(...EMERALD) },
      uIntensity: { value: 1 },
      uFresnelPower: { value: fresnel },
      uFreq: { value: freq },
      uSpeed: { value: speed },
      uMode: { value: mode },
      uFlash: { value: 0 },
      uOpacity: { value: opacity },
      uDisplace: { value: displace },
    },
    vertexShader: ENERGY_VERT,
    fragmentShader: ENERGY_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  m.userData.baseSpeed = speed;
  m.userData.baseOpacity = opacity;
  return m;
}

/** Writes the shared runtime state into an energy material. */
export function applyEnergy(mat, rt, { wA = 0, wS = 0, wAct = 0, intensity = 1, flash = 0, opacity } = {}) {
  const u = mat.uniforms;
  tint(u.uColor.value, rt, wA, wS, wAct);
  u.uTime.value = rt.time;
  u.uSpeed.value = mat.userData.baseSpeed * (1 + rt.p * 1.4 + rt.vel * 0.6);
  u.uIntensity.value = intensity;
  u.uFlash.value = flash;
  u.uOpacity.value = opacity ?? mat.userData.baseOpacity;
}

/* ───────────── GPU particle trails along cubic Bezier splines ───────────── */

const TRAIL_VERT = /* glsl */ `
  attribute float aOffset;
  attribute float aLag;
  attribute float aSeed;
  attribute vec3 aJitter;
  uniform vec3 uP0;
  uniform vec3 uP1;
  uniform vec3 uP2;
  uniform vec3 uP3;
  uniform float uPhase;
  uniform float uSize;
  uniform float uPixelRatio;
  uniform float uTrail;
  varying float vAlpha;
  varying float vHead;

  vec3 bezier(float t) {
    float u = 1.0 - t;
    return u * u * u * uP0 + 3.0 * u * u * t * uP1 + 3.0 * u * t * t * uP2 + t * t * t * uP3;
  }

  void main() {
    float t = fract(aOffset + uPhase - aLag * uTrail);
    vec3 p = bezier(t);
    float sw = sin(t * 18.0 + aSeed * 6.2831853 + uPhase * 6.0);
    p += aJitter * (0.10 + 0.18 * sin(t * 3.14159265)) * (0.6 + 0.4 * sw);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    float taper = 1.0 - aLag;
    vAlpha = sin(t * 3.14159265) * taper;
    vHead = taper;
    gl_PointSize = max(1.0, uSize * uPixelRatio * (0.5 + taper) * (14.0 / max(0.5, -mv.z)));
  }
`;

const TRAIL_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uIntensity;
  varying float vAlpha;
  varying float vHead;

  void main() {
    float d = length(gl_PointCoord - vec2(0.5));
    float a = pow(smoothstep(0.5, 0.0, d), 1.6);
    vec3 col = mix(uColor, vec3(1.0), vHead * vHead * 0.5 * a);
    gl_FragColor = vec4(col, a * vAlpha * uIntensity);
  }
`;

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** `packets` glowing heads, each followed by a `tail` of fading particles. */
export function createTrailGeometry(packets = 26, tail = 10, seed = 7) {
  const rand = rng(seed);
  const n = packets * tail;
  const position = new Float32Array(n * 3); // unused by the shader but required for the draw count
  const offset = new Float32Array(n);
  const lag = new Float32Array(n);
  const seedA = new Float32Array(n);
  const jitter = new Float32Array(n * 3);
  for (let p = 0; p < packets; p++) {
    const base = (p + rand() * 0.6) / packets;
    const s = rand();
    const jx = rand() * 2 - 1;
    const jy = rand() * 2 - 1;
    const jz = rand() * 2 - 1;
    for (let k = 0; k < tail; k++) {
      const i = p * tail + k;
      offset[i] = base;
      lag[i] = k / (tail - 1);
      seedA[i] = s;
      jitter.set([jx, jy, jz], i * 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  g.setAttribute('aOffset', new THREE.BufferAttribute(offset, 1));
  g.setAttribute('aLag', new THREE.BufferAttribute(lag, 1));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seedA, 1));
  g.setAttribute('aJitter', new THREE.BufferAttribute(jitter, 3));
  return g;
}

export function createTrailMaterial({ size = 7, trail = 0.07 } = {}) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uP0: { value: new THREE.Vector3() },
      uP1: { value: new THREE.Vector3() },
      uP2: { value: new THREE.Vector3() },
      uP3: { value: new THREE.Vector3() },
      uPhase: { value: 0 },
      uSize: { value: size },
      uPixelRatio: { value: 1 },
      uTrail: { value: trail },
      uColor: { value: new THREE.Vector3(...EMERALD) },
      uIntensity: { value: 1 },
    },
    vertexShader: TRAIL_VERT,
    fragmentShader: TRAIL_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

/** Control points of a smooth arcing cubic Bezier from a to b. */
export function arcControls(a, b, lift = 3, side = 2) {
  const p1 = new THREE.Vector3(a.x + (b.x - a.x) * 0.33, a.y + (b.y - a.y) * 0.33 + lift, a.z + (b.z - a.z) * 0.33 + side);
  const p2 = new THREE.Vector3(a.x + (b.x - a.x) * 0.66, a.y + (b.y - a.y) * 0.66 + lift * 0.8, a.z + (b.z - a.z) * 0.66 - side);
  return [a.clone(), p1, p2, b.clone()];
}

/** Allocation-free version of arcControls, for per-frame updates. */
export function setArc(u, a, b, lift, side) {
  u.uP0.value.copy(a);
  u.uP3.value.copy(b);
  u.uP1.value.set(a.x + (b.x - a.x) * 0.33, a.y + (b.y - a.y) * 0.33 + lift, a.z + (b.z - a.z) * 0.33 + side);
  u.uP2.value.set(a.x + (b.x - a.x) * 0.66, a.y + (b.y - a.y) * 0.66 + lift * 0.8, a.z + (b.z - a.z) * 0.66 - side);
}
