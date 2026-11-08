// ---------------------------------------------------------------- backtest api
// Measures the playbook's mechanical setups against real history, and resolves
// journal entries automatically instead of asking you to mark them by hand.
// Extracted verbatim from vite.config.js.

import { getCandles } from '../candles.js';
import { looksLikeStablecoin, poolTrades, resolveJournalEntry, runBacktest } from '../backtest.js';
import { fetchMarkets } from '../marketdata.js';
import { listJournal, patchJournalEntry, readState } from '../db.js';
import { failure, readJsonBody, sendJson } from './http.js';

function numberFrom(text) {
  if (text === null || text === undefined) return null;
  const m = String(text).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}

/** Turn a stored journal entry into a resolvable plan. */
function planFromJournal(entry) {
  const ls = entry.long_short || {};
  const bs = entry.buy_sell || {};
  const useLeverage = ls.signal === 'long' || ls.signal === 'short';
  const useSpot = bs.signal === 'buy' || bs.signal === 'sell';
  if (!useLeverage && !useSpot) return null;

  const src = useLeverage ? ls : bs;
  const direction = useLeverage ? (ls.signal === 'long' ? 'long' : 'short') : bs.signal === 'buy' ? 'long' : 'short';
  const e = numberFrom(src.entry);
  const stop = numberFrom(src.stop_loss);
  const targets = useLeverage
    ? (ls.targets || []).map((t) => numberFrom(t.price)).filter(Number.isFinite)
    : [numberFrom(bs.limit)].filter(Number.isFinite);

  if (!Number.isFinite(e) || !Number.isFinite(stop) || !targets.length) return null;
  return { direction, entry: e, stop, targets, createdAt: entry.createdAt, panel: useLeverage ? 'long_short' : 'buy_sell' };
}

// Deeper history where paging allows it: more bars means bigger per-setup samples,
// which is what 10-review-metrics.md needs before any conclusion is trustworthy.
const BACKTEST_TF_BARS = { '1h': 1400, '4h': 2900, '1d': 3200, '1w': 460 };

export function backtestApi() {
  return {
    name: 'nima-backtest-api',
    configureServer(server) {
      // ------------------------------------------------------ POST /api/backtest
      server.middlewares.use('/api/backtest', async (req, res, next) => {
        if (req.method !== 'POST') return next();
        try {
          const { coins, tf = '4h', bars } = await readJsonBody(req);
          let list = Array.isArray(coins) ? coins : null;

          if (!list || !list.length) {
            // Statistics need breadth, so the default pools the watch list with the
            // top 10 by market cap (deduplicated) rather than testing one coin.
            const state = readState();
            const watch = (state.watchlist || []).map((c) => ({ coinId: c.id, symbol: c.symbol }));
            const top = (await fetchMarkets({ perPage: 10 })).map((r) => ({
              coinId: r.id,
              symbol: (r.symbol || '').toUpperCase(),
            }));
            const seen = new Set();
            list = [...watch, ...top].filter((c) => {
              if (!c.coinId || seen.has(c.coinId)) return false;
              seen.add(c.coinId);
              return true;
            });
          }
          list = list.slice(0, 12);

          const limit = bars || BACKTEST_TF_BARS[tf] || 1000;
          const settled = await Promise.allSettled(
            list.map((c) => getCandles({ symbol: c.symbol, coinId: c.coinId, tf, limit }))
          );

          const perCoin = [];
          const tradeSets = [];
          settled.forEach((r, idx) => {
            const meta = list[idx];
            if (r.status !== 'fulfilled' || !r.value?.candles?.length) {
              perCoin.push({ ...meta, error: 'no exchange pair reachable for this asset' });
              return;
            }
            if (looksLikeStablecoin(r.value.candles)) {
              perCoin.push({ ...meta, skipped: 'stablecoin - technical analysis does not apply' });
              return;
            }
            const out = runBacktest(r.value.candles);
            if (out.error) {
              perCoin.push({ ...meta, error: out.error, bars: r.value.candles.length });
              return;
            }
            tradeSets.push(out.allTrades.map((t) => ({ ...t, symbol: meta.symbol })));
            const { allTrades, trades, curve, ...rest } = out;
            perCoin.push({
              ...meta,
              source: r.value.source,
              realVolume: r.value.realVolume,
              ...rest,
              sampleTrades: trades.slice(-8),
            });
          });

          if (!tradeSets.length) {
            return sendJson(res, 502, {
              error: 'No asset returned enough history to backtest. Try a different timeframe.',
            });
          }

          const pooled = poolTrades(tradeSets);
          return sendJson(res, 200, {
            timeframe: tf,
            barsRequested: limit,
            assets: perCoin,
            pooled,
            assumptions: runBacktest.assumptions || null,
            generatedAt: new Date().toISOString(),
          });
        } catch (err) {
          return failure(res, err, 'Backtest failed');
        }
      });

      // ---------------------------------------------- POST /api/journal/resolve
      server.middlewares.use('/api/journal-resolve', async (req, res, next) => {
        if (req.method !== 'POST') return next();
        try {
          const entries = listJournal();
          if (!entries.length) return sendJson(res, 200, { updated: 0, results: [] });

          const results = [];
          let updated = 0;

          for (const entry of entries) {
            // Never overwrite an outcome you set by hand.
            if (entry.outcomeSource === 'manual' && entry.outcome && entry.outcome !== 'open') {
              results.push({ id: entry.id, status: 'skipped', reason: 'manually set' });
              continue;
            }
            const p = planFromJournal(entry);
            if (!p) {
              results.push({ id: entry.id, status: 'unresolvable', reason: 'no numeric entry/stop/targets' });
              continue;
            }
            if (!entry.coinId) {
              results.push({ id: entry.id, status: 'unresolvable', reason: 'no coin id (image analyses cannot be resolved)' });
              continue;
            }

            // Resolve on the finest timeframe available so intrabar order is as
            // accurate as possible.
            const tf = ['1w', '2w', '1mo'].includes(entry.timeframe)
              ? '1d'
              : entry.timeframe === '15m'
              ? '15m'
              : '1h';
            let series;
            try {
              series = await getCandles({ symbol: entry.symbol, coinId: entry.coinId, tf, limit: 1400 });
            } catch {
              results.push({ id: entry.id, status: 'pending', reason: 'price history unavailable' });
              continue;
            }

            const out = resolveJournalEntry(series.candles, { ...p });
            const outcome =
              out.status === 'closed'
                ? out.outcome === 'win'
                  ? 'win'
                  : out.outcome === 'loss'
                  ? 'loss'
                  : 'breakeven'
                : 'open';

            const resolution = { ...out, panel: p.panel, resolvedTf: tf, resolvedAt: new Date().toISOString() };
            if (out.status === 'closed' || out.status === 'open') {
              patchJournalEntry(entry.id, {
                resolution,
                outcome,
                outcomeSource: 'auto',
                resultR: out.rMultiple ?? null,
                mae: out.mae ?? null,
                mfe: out.mfe ?? null,
              });
              updated += 1;
            } else {
              patchJournalEntry(entry.id, { resolution });
            }
            results.push({ id: entry.id, status: out.status, rMultiple: out.rMultiple ?? null });
          }

          const closed = listJournal().filter((e) => e.outcome === 'win' || e.outcome === 'loss');
          const rs = closed.map((e) => Number(e.resultR)).filter(Number.isFinite);
          const wins = rs.filter((r) => r > 0);
          const stats = rs.length
            ? {
                closed: rs.length,
                winRate: Number(((wins.length / rs.length) * 100).toFixed(1)),
                expectancyR: Number((rs.reduce((a, b) => a + b, 0) / rs.length).toFixed(3)),
                totalR: Number(rs.reduce((a, b) => a + b, 0).toFixed(2)),
              }
            : null;

          return sendJson(res, 200, { updated, results, stats });
        } catch (err) {
          return failure(res, err, 'Could not resolve journal entries');
        }
      });
    },
  };
}
