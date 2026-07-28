// Polls prices every 60s for every coin with an active alert, fires a browser
// notification plus an in-app toast when a target is crossed.
//
// Limitation (surfaced in the Alerts UI): this only runs while the panel is
// open, because the checker lives in the page.

import { useCallback, useEffect, useRef, useState } from 'react';
import { alertMessage, markTriggered, readAlerts, subscribeAlerts } from './alerts.js';
import { api } from './api.js';
import { money } from './format.js';

const POLL_MS = 60000;
const HEARTBEAT_MS = 20000;

/**
 * Tells the dev server the app window is still open.
 * The launcher starts the server windowless, so this is how it knows when to
 * shut down: no heartbeat for 90s and it exits by itself. Nothing is left
 * running invisibly after you close the window.
 */
export function useHeartbeat() {
  useEffect(() => {
    const beat = () => {
      fetch('/api/heartbeat', { method: 'POST', keepalive: true }).catch(() => {});
    };
    beat();
    const timer = setInterval(beat, HEARTBEAT_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') beat();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
}

export default function useAlertChecker() {
  const [toasts, setToasts] = useState([]);
  const firedRef = useRef(new Set());

  const dismiss = useCallback((id) => {
    setToasts((list) => list.filter((t) => t.id !== id));
  }, []);

  useEffect(() => {
    let cancelled = false;

    const check = async () => {
      const active = readAlerts().filter((a) => !a.triggered && Number.isFinite(Number(a.target)));
      if (!active.length) return;
      const ids = [...new Set(active.map((a) => a.coinId))];
      let prices;
      try {
        prices = await api.prices(ids);
      } catch {
        return; // rate limited / offline — try again next tick
      }
      if (cancelled) return;

      for (const alert of active) {
        const price = prices?.[alert.coinId]?.usd;
        if (!Number.isFinite(price)) continue;
        const hit =
          alert.direction === 'above' ? price >= Number(alert.target) : price <= Number(alert.target);
        if (!hit || firedRef.current.has(alert.id)) continue;

        firedRef.current.add(alert.id);
        markTriggered(alert.id);
        const message = alertMessage(alert, money(price));

        try {
          if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
            new Notification(`Nima alert — ${alert.symbol}`, {
              body: message,
              icon: alert.image || '/icon-192.png',
            });
          }
        } catch {
          /* notifications blocked */
        }

        setToasts((list) => [...list, { id: `${alert.id}-${Date.now()}`, symbol: alert.symbol, message }]);
      }
    };

    const unsubscribe = subscribeAlerts(() => {
      check(); // an alert was added or re-armed — re-check promptly
    });

    check();
    const timer = setInterval(check, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
      unsubscribe();
    };
  }, []);

  return { toasts, dismiss };
}
