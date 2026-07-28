// -------------------------------------------------------------------- data api
// Everything the browser needs from CoinGecko is proxied here so the
// server-side cache and the single outbound request queue actually apply.
// Also: shared state, drawings, equity, settings, database info and spend.
// Extracted verbatim from vite.config.js (plus the automatic startup backup).

import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';

import { computeIndicators } from '../indicators.js';
import {
  fetchMarketChart,
  fetchMarkets,
  fetchSimplePrices,
  searchCoins,
} from '../marketdata.js';
import { fetchDominance } from '../dominance.js';
import { dataQuality, getCandles } from '../candles.js';
import { resolveTradingViewSymbol } from '../symbols.js';
import { cacheStats } from '../cache.js';
import {
  backupDb,
  clearDrawings,
  dbInfo,
  deleteDrawing,
  ensureDb,
  equityStats,
  getSettings,
  listDrawings,
  readSpend,
  readState,
  recordEquity,
  saveDrawing,
  setSettings,
  writeStateKey,
} from '../db.js';
import { failure, readJsonBody, sendJson } from './http.js';
import { FAST_MODEL, MODEL, ROOT, hasUsableApiKey, isFastModelUnavailable, loadDotEnv } from './ai.js';

// Automatic safety backup: at most one per 12 hours, deferred off the startup
// path so it never delays the first page load. backupDb() keeps the 10 most
// recent copies in data/backups/.
const BACKUP_MIN_AGE_MS = 12 * 60 * 60 * 1000;

function autoBackup() {
  try {
    const dir = path.join(ROOT, 'data', 'backups');
    let newest = 0;
    try {
      for (const f of fs.readdirSync(dir)) {
        if (!f.endsWith('.db')) continue;
        newest = Math.max(newest, fs.statSync(path.join(dir, f)).mtimeMs);
      }
    } catch {
      /* no backups yet */
    }
    if (Date.now() - newest < BACKUP_MIN_AGE_MS) return;
    const { backup } = backupDb();
    // eslint-disable-next-line no-console
    console.log(`[nima] database backed up to ${backup}`);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn(`[nima] automatic backup failed: ${err?.message || err}`);
  }
}

export function dataApi() {
  return {
    name: 'nima-data-api',
    configureServer(server) {
      ensureDb();
      const backupTimer = setTimeout(autoBackup, 3000);
      backupTimer.unref?.();

      server.middlewares.use('/api/markets', async (req, res, next) => {
        if (req.method !== 'GET') return next();
        try {
          const url = new URL(req.url, 'http://localhost');
          const ids = url.searchParams.get('ids');
          const perPage = Number(url.searchParams.get('perPage') || 20);
          const sparkline = url.searchParams.get('sparkline') === 'true';
          const rows = await fetchMarkets({
            perPage: ids ? Math.max(1, ids.split(',').length) : perPage,
            sparkline,
            ids: ids ? ids.split(',').filter(Boolean) : null,
          });
          return sendJson(res, 200, rows);
        } catch {
          return sendJson(res, 502, {
            error:
              'CoinGecko is not responding right now (it rate-limits free use). Retrying shortly.',
          });
        }
      });

      server.middlewares.use('/api/dominance', async (req, res, next) => {
        if (req.method !== 'GET') return next();
        try {
          return sendJson(res, 200, await fetchDominance());
        } catch {
          return sendJson(res, 502, { error: 'Dominance feed temporarily unavailable.' });
        }
      });

      server.middlewares.use('/api/search', async (req, res, next) => {
        if (req.method !== 'GET') return next();
        try {
          const url = new URL(req.url, 'http://localhost');
          return sendJson(res, 200, await searchCoins(url.searchParams.get('q')));
        } catch {
          return sendJson(res, 502, {
            error: 'Search is temporarily unavailable (upstream rate limit).',
          });
        }
      });

      server.middlewares.use('/api/prices', async (req, res, next) => {
        if (req.method !== 'GET') return next();
        try {
          const url = new URL(req.url, 'http://localhost');
          const ids = (url.searchParams.get('ids') || '').split(',').filter(Boolean);
          return sendJson(res, 200, await fetchSimplePrices(ids));
        } catch {
          return sendJson(res, 502, { error: 'Price feed temporarily unavailable.' });
        }
      });

      server.middlewares.use('/api/chart', async (req, res, next) => {
        if (req.method !== 'GET') return next();
        try {
          const url = new URL(req.url, 'http://localhost');
          const coinId = url.searchParams.get('coinId');
          const days = Number(url.searchParams.get('days') || 30);
          if (!coinId) return sendJson(res, 400, { error: 'coinId is required' });
          const json = await fetchMarketChart(coinId, days);
          return sendJson(res, 200, { prices: json?.prices || [] });
        } catch {
          return sendJson(res, 502, { error: 'History temporarily unavailable.' });
        }
      });

      // Resolve a coin to a TradingView symbol that actually exists, so the chart
      // never renders a blank iframe (see server/symbols.js for the measurement).
      server.middlewares.use('/api/tv-symbol', async (req, res, next) => {
        if (req.method !== 'GET') return next();
        try {
          const url = new URL(req.url, 'http://localhost');
          const out = await resolveTradingViewSymbol({
            symbol: url.searchParams.get('symbol'),
            coinId: url.searchParams.get('coinId'),
          });
          return sendJson(res, 200, out);
        } catch (err) {
          return sendJson(res, 200, { tvSymbol: null, venue: null, error: String(err?.message || err) });
        }
      });

      server.middlewares.use('/api/indicators', async (req, res, next) => {
        if (req.method !== 'GET') return next();
        try {
          const url = new URL(req.url, 'http://localhost');
          const coinId = url.searchParams.get('coinId');
          const tf = url.searchParams.get('tf') || '4h';
          const days = Number(url.searchParams.get('days') || 30);
          if (!coinId) return sendJson(res, 400, { error: 'coinId is required' });
          const symbol = url.searchParams.get('symbol') || '';
          const limit = Number(url.searchParams.get('limit') || 0) || undefined;
          const series = await getCandles({ symbol, coinId, tf, limit });
          return sendJson(res, 200, {
            indicators: computeIndicators(series.candles),
            quality: dataQuality(series, tf),
            source: series.source,
            realVolume: series.realVolume,
            bars: series.candles.length,
            // Return what was asked for (the chart requests 300), not a fixed 120.
            candles: limit ? series.candles.slice(-Math.min(limit, 1000)) : series.candles.slice(-120),
          });
        } catch {
          return sendJson(res, 502, { error: 'Indicator data temporarily unavailable.' });
        }
      });

      // ------------------------------------------------- shared state on disk
      // Watch list / portfolio / alerts live in data/state.json so clearing
      // browser data does not wipe them and every window sees the same thing.
      server.middlewares.use('/api/state', async (req, res, next) => {
        try {
          const url = new URL(req.url, 'http://localhost');
          const key = url.pathname.replace(/^\/+/, '').split('/')[0]; // "" | watchlist | portfolio | alerts
          if (req.method === 'GET') {
            const state = readState();
            if (!key) return sendJson(res, 200, state);
            if (state[key] === undefined) {
              return sendJson(res, 404, { error: `Unknown state key "${key}"` });
            }
            return sendJson(res, 200, state[key]);
          }
          if (req.method === 'PUT' || req.method === 'POST') {
            if (!key) {
              return sendJson(res, 400, {
                error: 'Specify /api/state/<watchlist|portfolio|alerts>',
              });
            }
            const body = await readJsonBody(req);
            const value = Array.isArray(body) ? body : body.value;
            const state = writeStateKey(key, value);
            return sendJson(res, 200, state[key]);
          }
          return next();
        } catch (err) {
          return failure(res, err, 'Could not persist state');
        }
      });

      // ------------------------------------------- background alert watcher
      // The in-app checker only runs while a window is open, so real alerts need a
      // Scheduled Task. This lets you install/remove it without touching a terminal.
      server.middlewares.use('/api/alert-watcher', async (req, res, next) => {
        const TASK = 'Nima Price Alerts';
        const runPs = (args) =>
          new Promise((resolve) => {
            execFile(
              'powershell.exe',
              ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', ...args],
              { cwd: ROOT, windowsHide: true, timeout: 60000 },
              (error, stdout, stderr) => resolve({ error, stdout: String(stdout || ''), stderr: String(stderr || '') })
            );
          });

        try {
          if (req.method === 'GET') {
            const q = await runPs([
              '-Command',
              `$t = Get-ScheduledTask -TaskName '${TASK}' -ErrorAction SilentlyContinue; ` +
                `if ($t) { $i = Get-ScheduledTaskInfo -TaskName '${TASK}'; ` +
                `@{ installed=$true; state=[string]$t.State; lastRun=[string]$i.LastRunTime; nextRun=[string]$i.NextRunTime; lastResult=$i.LastTaskResult } | ConvertTo-Json -Compress } ` +
                `else { @{ installed=$false } | ConvertTo-Json -Compress }`,
            ]);
            let info = { installed: false };
            try {
              info = JSON.parse(q.stdout.trim() || '{"installed":false}');
            } catch {
              /* leave default */
            }
            const logPath = path.join(ROOT, 'data', 'alert-watcher.log');
            let log = [];
            try {
              log = fs.readFileSync(logPath, 'utf8').trim().split(/\r?\n/).slice(-12).reverse();
            } catch {
              /* no log yet */
            }
            return sendJson(res, 200, { ...info, log, platform: process.platform });
          }

          if (req.method === 'POST') {
            const { action, minutes = 5 } = await readJsonBody(req);
            const script = path.join(ROOT, 'tools', 'install-alert-watcher.ps1');
            if (!fs.existsSync(script)) return sendJson(res, 500, { error: 'install script missing' });

            const args =
              action === 'uninstall'
                ? ['-File', script, '-Uninstall']
                : ['-File', script, '-Minutes', String(Math.max(1, Math.min(60, Number(minutes) || 5)))];
            const out = await runPs(args);
            if (out.error && !/Installed|Removed/i.test(out.stdout)) {
              return sendJson(res, 500, {
                error: (out.stderr || out.error.message || 'Task command failed').split('\n')[0],
              });
            }
            return sendJson(res, 200, { ok: true, message: out.stdout.trim().split('\n')[0] || 'done' });
          }

          return next();
        } catch (err) {
          return failure(res, err, 'Alert watcher command failed');
        }
      });

      // ------------------------------------------------------ chart drawings
      // Persisted per symbol+timeframe so a refresh, a restart or a different
      // window never loses a trend line.
      server.middlewares.use('/api/drawings', async (req, res, next) => {
        try {
          const url = new URL(req.url, 'http://localhost');
          const symbol = (url.searchParams.get('symbol') || '').toUpperCase();
          const timeframe = url.searchParams.get('tf') || null;

          if (req.method === 'GET') {
            if (!symbol) return sendJson(res, 400, { error: 'symbol is required' });
            return sendJson(res, 200, listDrawings(symbol, timeframe));
          }

          if (req.method === 'POST' || req.method === 'PUT') {
            const body = await readJsonBody(req);
            if (Array.isArray(body)) {
              const ids = body.map((d) => saveDrawing(d));
              return sendJson(res, 200, { saved: ids.length, ids });
            }
            if (!body.symbol || !body.kind) {
              return sendJson(res, 400, { error: 'symbol and kind are required' });
            }
            const id = saveDrawing(body);
            return sendJson(res, 200, { id });
          }

          if (req.method === 'DELETE') {
            const id = url.searchParams.get('id');
            if (id) return sendJson(res, 200, deleteDrawing(id));
            if (!symbol) return sendJson(res, 400, { error: 'id or symbol is required' });
            return sendJson(res, 200, clearDrawings(symbol, timeframe));
          }

          return next();
        } catch (err) {
          return failure(res, err, 'Drawing operation failed');
        }
      });

      // ---------------------------------------------------- equity history
      // The client posts total equity (USDT budget + holdings value); the server
      // keeps the peak so drawdown is measured, not guessed.
      server.middlewares.use('/api/equity', async (req, res, next) => {
        try {
          if (req.method === 'GET') return sendJson(res, 200, equityStats());
          if (req.method === 'POST') {
            const body = await readJsonBody(req);
            return sendJson(res, 200, recordEquity(body));
          }
          return next();
        } catch (err) {
          return failure(res, err, 'Equity tracking failed');
        }
      });

      // --------------------------------------------------------- settings
      // Anything you configure (account size, risk tier, budget override) lives in
      // the database, not only in the browser.
      server.middlewares.use('/api/settings', async (req, res, next) => {
        try {
          if (req.method === 'GET') return sendJson(res, 200, getSettings());
          if (req.method === 'POST' || req.method === 'PUT') {
            const patch = await readJsonBody(req);
            return sendJson(res, 200, setSettings(patch));
          }
          return next();
        } catch (err) {
          return failure(res, err, 'Settings operation failed');
        }
      });

      // ------------------------------------------------------- database info
      server.middlewares.use('/api/db', async (req, res, next) => {
        try {
          const url = new URL(req.url, 'http://localhost');
          if (req.method === 'GET') return sendJson(res, 200, dbInfo());
          if (req.method === 'POST' && url.pathname.includes('backup')) {
            return sendJson(res, 200, backupDb());
          }
          return next();
        } catch (err) {
          return failure(res, err, 'Database command failed');
        }
      });

      server.middlewares.use('/api/spend', async (req, res, next) => {
        if (req.method !== 'GET') return next();
        loadDotEnv();
        return sendJson(res, 200, {
          ...readSpend(),
          hasKey: hasUsableApiKey(),
          model: MODEL,
          fastModel: isFastModelUnavailable() ? MODEL : FAST_MODEL,
          cache: cacheStats(),
        });
      });
    },
  };
}
