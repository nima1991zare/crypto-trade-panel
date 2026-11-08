// ============================================================================
//  Nima — the entire backend runs as Vite dev-server middleware.
//  No separate server process. Everything you enter persists in an embedded SQLite
//  database (server/db.js) - holdings, watch list, alerts, journal, chart drawings,
//  settings, news ratings, AI cache and spend history.
//  All AI work goes through the Anthropic SDK with strict JSON-schema outputs.
//
//  The routes themselves live in server/routes/:
//    watchdog.js   - /api/heartbeat + auto-shutdown when the app window closes
//    data.js       - market data proxy, state, drawings, equity, settings, db, spend
//    backtest.js   - /api/backtest, /api/journal-resolve
//    references.js - the playbook document library
//    signals.js    - the AI signal engine (analyze-coin, stream, image, quick, news)
//    journal.js    - trade journal CRUD
//    invest.js     - long-term spot investment engine
//    assistant.js  - tool-using chat agent + self-learning run
//  Shared plumbing: server/routes/http.js, ai.js, context.js.
// ============================================================================

import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

import { watchdogApi } from './server/routes/watchdog.js';
import { dataApi } from './server/routes/data.js';
import { backtestApi } from './server/routes/backtest.js';
import { referencesApi } from './server/routes/references.js';
import { analyzeApi } from './server/routes/signals.js';
import { journalApi } from './server/routes/journal.js';
import { investApi } from './server/routes/invest.js';
import { assistantApi } from './server/routes/assistant.js';

// Node 18+ destroys any request that takes longer than 5 minutes
// (server.requestTimeout), which the UI surfaces as a bare "Failed to fetch".
// AI analysis calls legitimately run longer than that, so the cap comes off.
function longRunningRequests() {
  return {
    name: 'nima-long-running-requests',
    configureServer(server) {
      if (server.httpServer) {
        server.httpServer.requestTimeout = 0;
      }
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    longRunningRequests(),
    watchdogApi(),
    dataApi(),
    backtestApi(),
    referencesApi(),
    analyzeApi(),
    journalApi(),
    investApi(),
    assistantApi(),
  ],
  server: {
    port: 5173,
    strictPort: false,
  },
});
