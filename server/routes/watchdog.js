// ------------------------------------------------------------ shutdown watchdog
// The launcher opens the panel in a windowless Chrome app window, so there is no
// console to close and no terminal to Ctrl-C. This makes the server's lifetime
// follow the app window: the page pings /api/heartbeat while it is open, and if
// the pings stop the server shuts itself down instead of lingering invisibly.
//
// Only armed when the launcher sets NIMA_AUTOCLOSE=1 — a plain `npm run dev`
// never self-terminates. Extracted verbatim from vite.config.js.

import { sendJson } from './http.js';

const HEARTBEAT_GRACE_MS = Number(process.env.NIMA_AUTOCLOSE_GRACE_MS || 90 * 1000);
const HEARTBEAT_CHECK_MS = Math.max(2000, Math.min(15 * 1000, Math.round(HEARTBEAT_GRACE_MS / 4)));

export function watchdogApi() {
  return {
    name: 'nima-watchdog-api',
    configureServer(server) {
      let lastBeat = 0;
      let seenClient = false;

      server.middlewares.use('/api/heartbeat', (req, res, next) => {
        if (req.method !== 'POST' && req.method !== 'GET') return next();
        lastBeat = Date.now();
        seenClient = true;
        return sendJson(res, 200, { ok: true, autoClose: process.env.NIMA_AUTOCLOSE === '1' });
      });

      if (process.env.NIMA_AUTOCLOSE !== '1') return;

      const timer = setInterval(async () => {
        if (!seenClient || Date.now() - lastBeat < HEARTBEAT_GRACE_MS) return;
        clearInterval(timer);
        // eslint-disable-next-line no-console
        console.log('[nima] app window closed — shutting down the server');
        try {
          await server.close();
        } catch {
          /* ignore */
        }
        process.exit(0);
      }, HEARTBEAT_CHECK_MS);
      timer.unref?.();
    },
  };
}
