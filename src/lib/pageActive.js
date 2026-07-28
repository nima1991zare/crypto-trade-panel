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
 * visible. Runs once immediately when the page becomes active (unless disabled),
 * so returning to a page shows fresh data without a wasteful poll while hidden.
 */
export function useActiveInterval(callback, ms, { immediate = true, enabled = true } = {}) {
  const active = usePageActive();
  const fn = useRef(callback);
  fn.current = callback;

  useEffect(() => {
    if (!enabled || !active || !ms) return undefined;

    let stopped = false;
    const tick = () => {
      if (stopped) return;
      if (document.visibilityState !== 'visible') return;
      fn.current();
    };

    if (immediate) tick();
    const timer = setInterval(tick, ms);
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick();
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
