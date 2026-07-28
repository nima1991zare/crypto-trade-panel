// Market dominance: USDT.D, BTC.D and OTHERS.D, with a 24h trend.
//
// Definitions follow TradingView's CRYPTOCAP series so the numbers match a
// chart the user might pull up alongside the panel:
//   BTC.D    = BTC market cap / total crypto market cap
//   USDT.D   = USDT market cap / total crypto market cap
//   OTHERS.D = everything outside the top 10 / total crypto market cap
//
// Current values come from CoinGecko /global, which is authoritative and also
// *defines* the top-10 set (it returns exactly ten shares). Deriving OTHERS.D
// from that same payload avoids cross-source drift: computing the top 10 from
// /coins/markets instead puts HYPE in the list and drops stETH, which moved
// OTHERS.D by 0.23pp in testing.
//
// The 24h trend needs dominance as it stood yesterday. Dominance is a ratio, so
// both halves have to be rolled back:
//   mcap_then  = mcap_now  / (1 + coinMcapChange24h/100)
//   total_then = total_now / (1 + totalMcapChange24h/100)
//   dominance_then = mcap_then / total_then
// Cross-checked against /global: BTC.D computed 56.4108 vs reported 56.4253.

import { cached, fetchJson } from './cache.js';

const BASE = 'https://api.coingecko.com/api/v3';
const TTL = 5 * 60 * 1000;

// CoinGecko's /coins/markets list omits some staked/wrapped derivatives that do
// appear in /global's top ten, so their 24h change has to be fetched by id.
// Symbols not covered here degrade to "unchanged" and are reported in
// `unresolved` rather than silently distorting the trend.
const ID_BY_SYMBOL = {
  steth: 'staked-ether',
  wsteth: 'wrapped-steth',
  weth: 'weth',
  wbtc: 'wrapped-bitcoin',
  wbeth: 'wrapped-beacon-eth',
  wbt: 'whitebit',
  susde: 'ethena-staked-usde',
  usds: 'usds',
  figr_heloc: 'figure-heloc',
  leo: 'leo-token',
  bgb: 'bitget-token',
  hype: 'hyperliquid',
};

/**
 * @returns {Promise<{
 *   total: number, updatedAt: string,
 *   items: Array<{ key: string, label: string, value: number, change24h: number|null, invert: boolean }>,
 *   unresolved: string[], unresolvedShare: number
 * }>}
 */
export async function fetchDominance() {
  return cached(
    'dominance',
    TTL,
    async () => {
      const [global, markets] = await Promise.all([
        fetchJson(`${BASE}/global`),
        fetchJson(`${BASE}/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=100&page=1&sparkline=false`),
      ]);

      const shares = global?.data?.market_cap_percentage || {};
      const totalNow = Number(global?.data?.total_market_cap?.usd);
      const totalChange = Number(global?.data?.market_cap_change_percentage_24h_usd);
      if (!Number.isFinite(totalNow) || !Object.keys(shares).length) {
        throw new Error('dominance: unexpected /global payload');
      }
      const totalThen = Number.isFinite(totalChange) ? totalNow / (1 + totalChange / 100) : null;

      const changeBySymbol = new Map();
      for (const c of Array.isArray(markets) ? markets : []) {
        const chg = c?.market_cap_change_percentage_24h;
        if (c?.symbol && chg != null) changeBySymbol.set(String(c.symbol).toLowerCase(), Number(chg));
      }

      // Fill in any top-10 member the markets list did not carry.
      const missingIds = Object.keys(shares)
        .filter((sym) => !changeBySymbol.has(sym) && ID_BY_SYMBOL[sym])
        .map((sym) => ID_BY_SYMBOL[sym]);
      if (missingIds.length) {
        const extra = await fetchJson(
          `${BASE}/coins/markets?vs_currency=usd&ids=${encodeURIComponent(missingIds.join(','))}`
        ).catch(() => []);
        for (const c of Array.isArray(extra) ? extra : []) {
          const chg = c?.market_cap_change_percentage_24h;
          if (c?.symbol && chg != null) changeBySymbol.set(String(c.symbol).toLowerCase(), Number(chg));
        }
      }

      // Roll every top-10 member back 24h to get yesterday's top-10 total.
      const unresolved = [];
      let unresolvedShare = 0;
      let topThen = 0;
      const thenBySymbol = {};
      for (const [sym, share] of Object.entries(shares)) {
        const mcapNow = (Number(share) / 100) * totalNow;
        const chg = changeBySymbol.get(sym);
        if (chg == null || !totalThen) {
          unresolved.push(sym);
          unresolvedShare += Number(share) || 0;
          topThen += mcapNow; // treat as unchanged rather than guessing
          continue;
        }
        const mcapThen = mcapNow / (1 + chg / 100);
        topThen += mcapThen;
        thenBySymbol[sym] = (mcapThen / totalThen) * 100;
      }

      const topShare = Object.values(shares).reduce((a, b) => a + (Number(b) || 0), 0);
      const othersNow = Math.max(0, 100 - topShare);
      const othersThen = totalThen ? ((totalThen - topThen) / totalThen) * 100 : null;

      const delta = (now, then) => (Number.isFinite(now) && Number.isFinite(then) ? now - then : null);

      return {
        total: totalNow,
        updatedAt: new Date().toISOString(),
        items: [
          {
            key: 'usdt',
            label: 'USDT.D',
            title: 'Tether dominance',
            value: Number(shares.usdt) || 0,
            change24h: delta(Number(shares.usdt), thenBySymbol.usdt),
            // Rising stablecoin share = capital parked on the sidelines, so up
            // is the bearish direction. The colour is inverted for this row.
            invert: true,
          },
          {
            key: 'btc',
            label: 'BTC.D',
            title: 'Bitcoin dominance',
            value: Number(shares.btc) || 0,
            change24h: delta(Number(shares.btc), thenBySymbol.btc),
            invert: false,
          },
          {
            key: 'others',
            label: 'OTHERS.D',
            title: 'Dominance outside the top 10',
            value: othersNow,
            change24h: delta(othersNow, othersThen),
            invert: false,
          },
        ],
        unresolved,
        unresolvedShare: Math.round(unresolvedShare * 1000) / 1000,
      };
    },
    // Dominance shares are slow-moving; a slightly stale reading beats an empty
    // header when CoinGecko rate-limits us.
    { staleOnError: true, maxStaleMs: 60 * 60 * 1000 }
  );
}
