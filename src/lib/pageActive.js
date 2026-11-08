// Pages stay mounted once visited, so navigating away never throws away a chat,
// an analysis result or a half-typed form. The trade-off is that a hidden page's
// timers would keep firing, which would multiply CoinGecko calls and AI spend —
// so anything on an interval uses useActiveInterval and pauses while hidden.

import { createContext, useContext, useEffect, useRef } from 'react';

export const PageActiveContext = createContext(true);

/** True when the containing page is the one on screen. */
export function usePageActive() {
  return useContext(PageActiveContext);
}

/**
 * setInterval that only fires while this page is on screen AND the browser tab is
 * visible. Runs once when the page first becomes active (unless disabled). On
 * later returns to the page it only fires when a full interval has actually
 * elapsed since the last run — merely switching tabs back and forth no longer
 * restarts loads whose data is still fresh.
 */
export function useActiveInterval(callback, ms, { immediate = true, enabled = true } = {}) {
  const active = usePageActive();
  const fn = useRef(callback);
  fn.current = callback;
  // 0 = never ran. Lives in a ref, so it survives tab switches (pages stay
  // mounted) and correctly tracks "when did this last actually run".
  const lastRun = useRef(0);

  useEffect(() => {
    if (!enabled || !active || !ms) return undefined;

    let stopped = false;
    const tick = () => {
      if (stopped) return;
      if (document.visibilityState !== 'visible') return;
      lastRun.current = Date.now();
      fn.current();
    };
    const due = () => !lastRun.current || Date.now() - lastRun.current >= ms;

    if (immediate && due()) tick();
    const timer = setInterval(tick, ms);
    const onVisible = () => {
      if (document.visibilityState === 'visible' && due()) tick();
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [active, ms, immediate, enabled]);

  return active;
}
