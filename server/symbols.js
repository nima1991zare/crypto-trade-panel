// ============================================================================
//  TradingView symbol resolution.
//
//  The chart embed used to guess `BINANCE:<SYM>USDT`. Measured against the live
//  top-20, that guess is wrong for ~20% of coins (LEO is a Bitfinex token, WBT is
//  WhiteBIT's, FIGR_HELOC is not on Binance at all) and the widget renders blank
//  with no explanation.
//
//  This resolves a coin to an exchange:pair that actually exists, by probing the
//  same venues the candle layer already uses, and caches the answer on disk. When
//  nothing is found the caller renders a local candlestick chart instead of an
//  empty iframe.
// ============================================================================

import { cached, fetchJson } from './cache.js';
import { aiCacheGet, aiCacheSet } from './db.js';

const BROWSER_HEADERS = {
  'user-agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
  accept: 'application/json, text/plain, */*',
};

const RESOLUTION_TTL = 7 * 24 * 60 * 60 * 1000; // listings rarely change

// Order matters: prefer the deepest, most-quoted venues first. Each entry knows
// how to check whether a pair exists and what TradingView calls it.
const VENUES = [
  {
    id: 'binance',
    tv: (base) => `BINANCE:${base}USDT`,
    async exists(base) {
      const j = await fetchJson(
        `https://data-api.binance.vision/api/v3/ticker/price?symbol=${base}USDT`,
        { retries: 0, headers: BROWSER_HEADERS }
      );
      return Boolean(j?.price);
    },
  },
  {
    id: 'kucoin',
    tv: (base) => `KUCOIN:${base}USDT`,
    async exists(base) {
      const j = await fetchJson(
        `https://api.kucoin.com/api/v1/market/orderbook/level1?symbol=${base}-USDT`,
        { retries: 0, headers: BROWSER_HEADERS }
      );
      return Boolean(j?.data?.price);
    },
  },
  {
    id: 'bybit',
    tv: (base) => `BYBIT:${base}USDT`,
    async exists(base) {
      const j = await fetchJson(
        `https://api.bybit.com/v5/market/tickers?category=spot&symbol=${base}USDT`,
        { retries: 0, headers: BROWSER_HEADERS }
      );
      return Boolean(j?.result?.list?.length);
    },
  },
  {
    id: 'okx',
    tv: (base) => `OKX:${base}USDT`,
    async exists(base) {
      const j = await fetchJson(`https://www.okx.com/api/v5/market/ticker?instId=${base}-USDT`, {
        retries: 0,
        headers: BROWSER_HEADERS,
      });
      return Boolean(j?.data?.length);
    },
  },
  {
    id: 'coinbase',
    tv: (base) => `COINBASE:${base}USD`,
    async exists(base) {
      const j = await fetchJson(`https://api.exchange.coinbase.com/products/${base}-USD/ticker`, {
        retries: 0,
        headers: BROWSER_HEADERS,
      });
      return Boolean(j?.price);
    },
  },
  {
    id: 'kraken',
    tv: (base) => `KRAKEN:${base === 'BTC' ? 'XBT' : base}USD`,
    async exists(base) {
      const pair = `${base === 'BTC' ? 'XBT' : base}USD`;
      const j = await fetchJson(`https://api.kraken.com/0/public/Ticker?pair=${pair}`, {
        retries: 0,
        headers: BROWSER_HEADERS,
      });
      return Boolean(j?.result && Object.keys(j.result).length && !j.error?.length);
    },
  },
];

/**
 * @returns {{tvSymbol: string|null, venue: string|null, checked: string[], base: string}}
 */
export async function resolveTradingViewSymbol({ symbol, coinId }) {
  const base = String(symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!base) return { tvSymbol: null, venue: null, checked: [], base: '' };

  const key = `tvsym:${base}`;
  const hit = aiCacheGet(key, RESOLUTION_TTL);
  if (hit) return hit.value;

  return cached(`tvsym-live:${base}`, 60 * 1000, async () => {
    const checked = [];
    for (const v of VENUES) {
      checked.push(v.id);
      try {
        if (await v.exists(base)) {
          const value = { tvSymbol: v.tv(base), venue: v.id, checked, base, coinId: coinId || null };
          aiCacheSet(key, value);
          return value;
        }
      } catch {
        // venue unreachable or pair missing — try the next one
      }
    }
    const value = { tvSymbol: null, venue: null, checked, base, coinId: coinId || null };
    aiCacheSet(key, value); // cache the negative too, so we stop re-probing
    return value;
  });
}
