/** WebGL capability and device-class detection for the 3D hero. Never throws. */
const SESSION_KEY = 'kiro_ops_hero_mode';

export function detectWebGL() {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
    if (!gl) return false;
    gl.getExtension('WEBGL_lose_context')?.loseContext(); // release the probe context immediately
    return true;
  } catch {
    return false;
  }
}

function lowPowerDevice() {
  try {
    const n = navigator;
    if (n.hardwareConcurrency && n.hardwareConcurrency <= 2) return true;
    if (n.deviceMemory && n.deviceMemory <= 2) return true;
    if (n.connection?.saveData) return true;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return true;
  } catch {
    /* treat unknown as capable */
  }
  return false;
}

/**
 * '3d' | '2d'. Override with ?hero=3d (force, even on low-power) or ?hero=2d.
 * A runtime failure is remembered for the session so a broken GPU never causes a reload loop.
 */
export function pickHeroMode() {
  try {
    const q = new URLSearchParams(window.location.search).get('hero');
    if (q === '2d') return '2d';
    if (q === '3d') {
      sessionStorage.removeItem(SESSION_KEY);
      return detectWebGL() ? '3d' : '2d';
    }
    if (sessionStorage.getItem(SESSION_KEY) === '2d') return '2d';
  } catch {
    /* storage may be blocked */
  }
  if (!detectWebGL()) return '2d';
  return lowPowerDevice() ? '2d' : '3d';
}

export function rememberHeroFailure(reason) {
  try {
    sessionStorage.setItem(SESSION_KEY, '2d');
  } catch {
    /* ignore */
  }
  console.warn(`[hero] 3D disabled (${reason}). Using lightweight 2D hero.`);
}
