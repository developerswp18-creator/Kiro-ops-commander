/**
 * Cluster simulator blended with REAL host telemetry from Node's `os` module.
 * Real CPU load / memory usage of the machine running the backend is mixed into the simulated
 * microservice cluster, so the dashboard always reflects something live.
 */
import os from 'node:os';
import { SCENARIOS, NORMAL_ENDPOINTS } from './core/scenarios.js';

export const REGION_PROFILES = {
  'ap-south-1': { label: 'Mumbai', cpu: 33, mem: 11.4, lat: 46, err: 0.16 },
  'us-east-1': { label: 'N. Virginia', cpu: 37, mem: 12.1, lat: 29, err: 0.12 },
};
export const TOTAL_MEM_GB = 16;
export const HISTORY_POINTS = 60;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const noise = (amp) => (Math.random() - 0.5) * 2 * amp;
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

function cpuTimes() {
  let idle = 0;
  let total = 0;
  for (const c of os.cpus()) {
    for (const [k, v] of Object.entries(c.times)) {
      total += v;
      if (k === 'idle') idle += v;
    }
  }
  return { idle, total };
}

export class Cluster {
  /** @param {{log:(entry:object)=>void}} deps */
  constructor({ log }) {
    this.log = log;
    this.region = 'ap-south-1';
    this.severity = 0; // 0..1 incident intensity
    this.phase = 'idle'; // idle | ramp | hold | heal
    this.scenario = null;
    this.history = [];
    this.metrics = { cpu: 33, mem: 11.4, lat: 46, err: 0.16 };
    this.prevCpu = cpuTimes();
    this.realCpu = 0;
    this.lastTick = Date.now();
  }

  get profile() {
    return REGION_PROFILES[this.region];
  }

  get health() {
    return this.severity > 0.4 ? 'CRITICAL OUTAGE' : 'OPERATIONAL';
  }

  setRegion(region) {
    if (!REGION_PROFILES[region]) return false;
    this.region = region;
    return true;
  }

  startIncident(scenario) {
    this.scenario = typeof scenario === 'string' ? SCENARIOS[scenario] : scenario;
    this.phase = 'ramp';
  }

  startHealing() {
    if (this.phase !== 'idle') this.phase = 'heal';
  }

  reset() {
    this.phase = 'idle';
    this.severity = 0;
    this.scenario = null;
  }

  hostInfo() {
    const total = os.totalmem();
    const free = os.freemem();
    return {
      hostname: os.hostname(),
      platform: `${os.platform()} ${os.arch()}`,
      cpus: os.cpus().length,
      loadavg: os.loadavg().map((n) => Math.round(n * 100) / 100),
      uptimeSec: Math.round(os.uptime()),
      realCpuPct: Math.round(this.realCpu * 10) / 10,
      realMemPct: Math.round(((total - free) / total) * 1000) / 10,
      nodeRssMb: Math.round(process.memoryUsage().rss / 1048576),
    };
  }

  tick() {
    const now = Date.now();
    const dt = Math.min(5000, now - this.lastTick);
    this.lastTick = now;

    // Real CPU utilisation since the last tick
    const cur = cpuTimes();
    const dTotal = cur.total - this.prevCpu.total;
    const dIdle = cur.idle - this.prevCpu.idle;
    this.realCpu = dTotal > 0 ? clamp((1 - dIdle / dTotal) * 100, 0, 100) : 0;
    this.prevCpu = cur;

    // Incident intensity state machine
    if (this.phase === 'ramp') {
      this.severity = Math.min(1, this.severity + dt / 5500);
      if (this.severity >= 1) this.phase = 'hold';
    } else if (this.phase === 'heal') {
      this.severity = Math.max(0, this.severity - dt / 3500);
      if (this.severity <= 0) {
        this.phase = 'idle';
        this.scenario = null;
      }
    }

    const p = this.profile;
    const fx = this.scenario?.effects ?? { cpu: 0, mem: 0, lat: 0, err: 0 };
    const s = this.severity;
    const target = {
      cpu: clamp(p.cpu + this.realCpu * 0.2 + noise(2.2) + s * fx.cpu, 2, 99.5),
      mem: clamp(p.mem + (process.memoryUsage().rss / 1073741824) * 0.5 + noise(0.08) + s * fx.mem, 1, TOTAL_MEM_GB - 0.2),
      lat: clamp(p.lat + noise(5) + s * fx.lat * (1 + noise(0.06)), 5, 5000),
      err: clamp(p.err + Math.abs(noise(0.06)) + s * fx.err, 0, 100),
    };
    const a = 0.55; // smoothing
    for (const k of Object.keys(target)) this.metrics[k] = this.metrics[k] * (1 - a) + target[k] * a;

    const point = { t: now, ...Object.fromEntries(Object.entries(this.metrics).map(([k, v]) => [k, Math.round(v * 100) / 100])) };
    this.history.push(point);
    if (this.history.length > HISTORY_POINTS) this.history.shift();

    this.emitTraffic();
  }

  emitTraffic() {
    const s = this.severity;
    const n = 1 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) {
      const [method, path, service] = this.scenario && Math.random() < 0.6 ? this.hotEndpoint() : pick(NORMAL_ENDPOINTS);
      const failed = Math.random() < s * 0.55;
      const status = failed ? pick([500, 500, 502, 503]) : 200;
      const ms = Math.round(this.metrics.lat * (0.6 + Math.random() * 0.8));
      this.log({
        source: 'cluster',
        level: failed ? 'error' : ms > 800 ? 'warn' : 'info',
        message: `${method} ${path} ${status} ${ms}ms region=${this.region} svc=${service}`,
      });
    }
    if (this.scenario && s > 0.3 && Math.random() < 0.5) {
      const line = pick(this.scenario.errorLogs);
      this.log({ source: 'cluster', level: /^WARN/.test(line) ? 'warn' : 'error', message: line.replace(/^(WARN|ERROR|ALERT)\s+/, '') });
    }
  }

  hotEndpoint() {
    const map = {
      orders_service: ['POST', '/v1/checkout', 'orders-service'],
      payments_service: ['POST', '/v1/payments/settle', 'payments-service'],
      api_gateway: ['GET', '/v1/search', 'api-gateway'],
    };
    return map[this.scenario.service.replace(/-/g, '_')] ?? pick(NORMAL_ENDPOINTS);
  }
}
