import { Component, lazy, Suspense, useCallback, useState } from 'react';
import ScrollyHero from './ScrollyHero.jsx';
import { pickHeroMode, rememberHeroFailure } from '../lib/webgl.js';

// three.js lives in its own lazy chunk: the dashboard never waits for it, and a failed download falls back to 2D.
const ScrollyHero3D = lazy(() => import('../hero3d/ScrollyHero3D.jsx'));

class HeroBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error) {
    this.props.onError(error?.message || 'render-error');
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function Loading() {
  return (
    <section className="relative h-[300vh]" aria-label="Loading 3D hero">
      <div className="sticky top-0 grid h-screen place-items-center bg-carbon">
        <div className="text-[11px] tracking-[0.3em] text-dim">
          <span className="blink text-ops-amber">●</span> INITIALISING 3D CLOUD CORE
        </div>
      </div>
    </section>
  );
}

/**
 * Hero switch: 3D WebGL scrollytelling when the device can handle it, otherwise (or on any failure)
 * the lightweight SVG hero. Either way the page and the dashboard below always load.
 */
export default function Hero() {
  const [mode, setMode] = useState(() => pickHeroMode());
  const fail = useCallback((reason) => {
    rememberHeroFailure(reason);
    setMode('2d');
  }, []);

  if (mode === '2d') return <ScrollyHero />;
  return (
    <HeroBoundary onError={fail}>
      <Suspense fallback={<Loading />}>
        <ScrollyHero3D onFail={fail} />
      </Suspense>
    </HeroBoundary>
  );
}
