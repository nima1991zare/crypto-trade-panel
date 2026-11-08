// ============================================================================
//  Candle provider — deep history with REAL per-candle volume.
//
//  Why this exists: CoinGecko's free OHLC endpoint caps at 365 days, forces the
//  granularity from the window (so true 1h candles do not exist), and carries no
//  per-candle volume. The practical effect was severe — 24 candles on "1h", 13 on
//  "1mo", EMA200 impossible on every timeframe, and monthly analysis arriving at
//  the model with every indicator null. You cannot trade on that.
//
//  So candles now come from exchange public REST APIs (no key, 300-1000 bars,
//  genuine traded volume), tried in order until one answers. CoinGecko stays as
//  the last resort because it lists coins the exchanges do not.
//
//  Every result carries provenance (source, real volume yes/no, bar count) which
//  is injected into the model prompt, so a signal can never silently rest on
//  data that was not actually there.
// ============================================================================

import { cached, fetchJson } from './cache.js';
import { fetchCandles as coingeckoCandles } from './marketdata.js';

const MIN = 60 * 1000;

// How long a bar of each size stays fresh.
const TTL = {
  '15m': 1 * MIN,
  '1h': 2 * MIN,
  '4h': 5 * MIN,
  '1d': 15 * MIN,
  '1w': 60 * MIN,
  '2w': 60 * MIN,
  '1mo': 120 * MIN,
};

// Bars we want per timeframe: enough for EMA200 wherever the asset's history allows.
export const DEFAULT_LIMIT = {
  '15m': 500,
  '1h': 500,
  '4h': 500,
  '1d': 400,
  '1w': 300,
  '2w': 200,
  '1mo': 150,
};

/** Tickers that differ from the plain base symbol on some venues. */
const ALIAS = {
  kraken: { BTC: 'XBT' },
};

function baseFor(provider, symbol) {
  const s = String(symbol || '').toUpperCase();
  return ALIAS[provider]?.[s] || s;
}

// Several exchanges answer 403/451 to unrecognised clients on their public
// market-data endpoints, so requests are made with a normal browser identity.
// These are the same public endpoints a chart page in a browser would call.
const BROWSER_HEADERS = {
  'user-agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
  accept: 'application/json, text/plain, */*',
  'accept-language': 'en-US,en;q=0.9',
};

const SECONDS = { '15m': 900, '1h': 3600, '4h': 14400, '1d': 86400, '1w': 604800 };

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Normalise, sort oldest -> newest, drop anything malformed. */
function clean(rows) {
  return rows
    .filter((c) => c && [c.open, c.high, c.low, c.close].every((v) => Number.isFinite(v)))
    .sort((a, b) => a.time - b.time);
}

// ---------------------------------------------------------------- providers
// Each provider declares the intervals it can serve. `fetch` returns candles
// oldest -> newest with real volume in the base asset.

const PROVIDERS = [
  {
    name: 'Binance (spot)',
    id: 'binance',
    // The data-api mirror is served from a different edge and is usually the
    // most permissive; api.binance.com is the fallback.
    intervals: { '15m': '15m', '1h': '1h', '4h': '4h', '1d': '1d', '1w': '1w', '1mo': '1M' },
    async fetch(symbol, tf, limit) {
      const interval = this.intervals[tf];
      const pair = `${baseFor('binance', symbol)}USDT`;
      const hosts = ['https://data-api.binance.vision', 'https://api.binance.com'];
      let lastErr;
      for (const host of hosts) {
        try {
          const rows = await fetchJson(
            `${host}/api/v3/klines?symbol=${pair}&interval=${interval}&limit=${Math.min(1000, limit)}`,
            { retries: 0, headers: BROWSER_HEADERS }
          );
          if (!Array.isArray(rows) || !rows.length) throw new Error('empty');
          return clean(
            rows.map((r) => ({
              time: Number(r[0]),
              open: num(r[1]),
              high: num(r[2]),
              low: num(r[3]),
              close: num(r[4]),
              volume: num(r[5]),
            }))
          );
        } catch (err) {
          lastErr = err;
        }
      }
      throw lastErr || new Error('binance unavailable');
    },
  },
  {
    name: 'Bybit (spot)',
    id: 'bybit',
    intervals: { '15m': '15', '1h': '60', '4h': '240', '1d': 'D', '1w': 'W', '1mo': 'M' },
    async fetch(symbol, tf, limit) {
      const interval = this.intervals[tf];
      const pair = `${baseFor('bybit', symbol)}USDT`;
      const json = await fetchJson(
        `https://api.bybit.com/v5/market/kline?category=spot&symbol=${pair}&interval=${interval}&limit=${Math.min(
          1000,
          limit
        )}`,
        { retries: 0, headers: BROWSER_HEADERS }
      );
      const rows = json?.result?.list;
      if (!Array.isArray(rows) || !rows.length) throw new Error('empty');
      // Bybit returns newest first: [start, open, high, low, close, volume, turnover]
      return clean(
        rows.map((r) => ({
          time: Number(r[0]),
          open: num(r[1]),
          high: num(r[2]),
          low: num(r[3]),
          close: num(r[4]),
          volume: num(r[5]),
        }))
      );
    },
  },
  {
    name: 'OKX (spot)',
    id: 'okx',
    intervals: { '15m': '15m', '1h': '1H', '4h': '4H', '1d': '1D', '1w': '1W', '1mo': '1M' },
    async fetch(symbol, tf, limit) {
      const bar = this.intervals[tf];
      const inst = `${baseFor('okx', symbol)}-USDT`;
      const json = await fetchJson(
        `https://www.okx.com/api/v5/market/history-candles?instId=${inst}&bar=${bar}&limit=${Math.min(300, limit)}`,
        { retries: 0, headers: BROWSER_HEADERS }
      );
      const rows = json?.data;
      if (!Array.isArray(rows) || !rows.length) throw new Error('empty');
      // newest first: [ts, o, h, l, c, vol, volCcy, volCcyQuote, confirm]
      return clean(
        rows.map((r) => ({
          time: Number(r[0]),
          open: num(r[1]),
          high: num(r[2]),
          low: num(r[3]),
          close: num(r[4]),
          volume: num(r[5]),
        }))
      );
    },
  },
  {
    name: 'KuCoin (spot)',
    id: 'kucoin',
    intervals: { '15m': '15min', '1h': '1hour', '4h': '4hour', '1d': '1day', '1w': '1week' },
    async fetch(symbol, tf, limit) {
      const type = this.intervals[tf];
      const pair = `${baseFor('kucoin', symbol)}-USDT`;
      const step = SECONDS[tf] || 86400;
      const perPage = 1500; // KuCoin's hard cap per request
      // Page backwards when more history is asked for than one request can hold.
      // This is what makes monthly EMA50 and deep backtests possible: BTC-USDT
      // yields ~3,200 daily bars (Oct 2017 onward) instead of 1,500.
      const pages = Math.max(1, Math.min(5, Math.ceil((limit + 5) / perPage)));
      const collected = new Map();
      let endAt = Math.floor(Date.now() / 1000);

      for (let page = 0; page < pages; page++) {
        const startAt = endAt - step * perPage;
        const json = await fetchJson(
          `https://api.kucoin.com/api/v1/market/candles?symbol=${pair}&type=${type}` +
            `&startAt=${startAt}&endAt=${endAt}`,
          { retries: 0, headers: BROWSER_HEADERS }
        );
        const rows = json?.data;
        if (!Array.isArray(rows) || !rows.length) break;
        // newest first, and note the column order: [time(s), open, CLOSE, high, low, volume, turnover]
        for (const r of rows) {
          const t = Number(r[0]);
          if (!collected.has(t)) {
            collected.set(t, {
              time: t * 1000,
              open: num(r[1]),
              close: num(r[2]),
              high: num(r[3]),
              low: num(r[4]),
              volume: num(r[5]),
            });
          }
        }
        const oldest = Math.min(...rows.map((r) => Number(r[0])));
        if (!Number.isFinite(oldest) || oldest >= endAt) break; // no further history
        endAt = oldest - step;
      }

      if (!collected.size) throw new Error('empty');
      return clean([...collected.values()]).slice(-limit);
    },
  },
  {
    name: 'Kraken',
    id: 'kraken',
    intervals: { '15m': 15, '1h': 60, '4h': 240, '1d': 1440, '1w': 10080 },
    async fetch(symbol, tf, limit) {
      const interval = this.intervals[tf];
      const pair = `${baseFor('kraken', symbol)}USD`;
      const json = await fetchJson(
        `https://api.kraken.com/0/public/OHLC?pair=${pair}&interval=${interval}`,
        { retries: 0, headers: BROWSER_HEADERS }
      );
      if (json?.error?.length) throw new Error(json.error.join(','));
      const key = Object.keys(json?.result || {}).find((k) => k !== 'last');
      const rows = key ? json.result[key] : null;
      if (!Array.isArray(rows) || !rows.length) throw new Error('empty');
      // oldest first: [time(s), open, high, low, close, vwap, volume, count]
      return clean(
        rows.slice(-limit).map((r) => ({
          time: Number(r[0]) * 1000,
          open: num(r[1]),
          high: num(r[2]),
          low: num(r[3]),
          close: num(r[4]),
          volume: num(r[6]),
        }))
      );
    },
  },
  {
    name: 'Coinbase',
    id: 'coinbase',
    // Coinbase has no 4h granularity, so it simply does not advertise one.
    intervals: { '15m': 900, '1h': 3600, '1d': 86400 },
    async fetch(symbol, tf, limit) {
      const granularity = this.intervals[tf];
      const product = `${baseFor('coinbase', symbol)}-USD`;
      const rows = await fetchJson(
        `https://api.exchange.coinbase.com/products/${product}/candles?granularity=${granularity}`,
        { retries: 0, headers: BROWSER_HEADERS }
      );
      if (!Array.isArray(rows) || !rows.length) throw new Error('empty');
      // newest first: [time(s), low, high, open, close, volume]
      return clean(
        rows.slice(0, limit).map((r) => ({
          time: Number(r[0]) * 1000,
          low: num(r[1]),
          high: num(r[2]),
          open: num(r[3]),
          close: num(r[4]),
          volume: num(r[5]),
        }))
      );
    },
  },
];

// A provider that just failed is skipped for a while instead of being retried on
// every request (keeps a geo-blocked or down venue from slowing every analysis).
const COOLDOWN_MS = 5 * MIN;
const failedAt = new Map(); // providerId -> timestamp
const preferred = new Map(); // "SYMBOL:tf" -> providerId that last worked

function isCoolingDown(id) {
  const t = failedAt.get(id);
  return Boolean(t) && Date.now() - t < COOLDOWN_MS;
}

/**
 * Exact calendar-month bars built from daily ones. Needed because the venues
 * that offer a native monthly interval (Binance, Bybit, OKX) are geo-blocked in
 * some regions, and a 13-bar CoinGecko month series makes every indicator null.
 */
function toMonthly(daily) {
  const buckets = new Map();
  for (const c of daily) {
    const d = new Date(c.time);
    const key = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
    const b = buckets.get(key);
    if (!b) {
      buckets.set(key, { time: key, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume ?? 0 });
    } else {
      b.high = Math.max(b.high, c.high);
      b.low = Math.min(b.low, c.low);
      b.close = c.close;
      if (Number.isFinite(c.volume)) b.volume += c.volume;
    }
  }
  return [...buckets.values()].sort((a, b) => a.time - b.time);
}

/** Aggregate hourly bars into 4h buckets, for venues without a native 4h. */
function toFourHour(hourly) {
  const size = 4 * 3600 * 1000;
  const buckets = new Map();
  for (const c of hourly) {
    const key = Math.floor(c.time / size) * size;
    const b = buckets.get(key);
    if (!b) {
      buckets.set(key, { time: key, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume ?? 0 });
    } else {
      b.high = Math.max(b.high, c.high);
      b.low = Math.min(b.low, c.low);
      b.close = c.close;
      if (Number.isFinite(c.volume)) b.volume += c.volume;
    }
  }
  return [...buckets.values()].sort((a, b) => a.time - b.time);
}

/** Aggregate 1w candles into 2w buckets (no venue offers a native 2-week bar). */
function toFortnightly(weekly) {
  const out = [];
  for (let i = 0; i < weekly.length; i += 2) {
    const a = weekly[i];
    const b = weekly[i + 1];
    if (!b) {
      out.push(a);
      continue;
    }
    out.push({
      time: a.time,
      open: a.open,
      high: Math.max(a.high, b.high),
      low: Math.min(a.low, b.low),
      close: b.close,
      volume:
        Number.isFinite(a.volume) && Number.isFinite(b.volume) ? a.volume + b.volume : a.volume ?? b.volume,
    });
  }
  return out;
}

/**
 * Candles plus provenance.
 * @returns {{candles: Array, source: string, sourceId: string, realVolume: boolean, quote: string, requested: number}}
 */
export async function getCandles({ symbol, coinId, tf, limit }) {
  const bars = limit || DEFAULT_LIMIT[tf] || 300;
  const key = `bars:${(symbol || coinId || '').toUpperCase()}:${tf}:${bars}`;

  return cached(key, TTL[tf] || 10 * MIN, async () => {
    // 2-week bars are built from weekly ones.
    if (tf === '2w') {
      const weekly = await getCandles({ symbol, coinId, tf: '1w', limit: Math.min(500, bars * 2) });
      return { ...weekly, candles: toFortnightly(weekly.candles), tf: '2w' };
    }

    if (symbol) {
      const prefId = preferred.get(`${symbol}:${tf}`);
      const ordered = prefId
        ? [...PROVIDERS].sort((a, b) => (a.id === prefId ? -1 : b.id === prefId ? 1 : 0))
        : PROVIDERS;

      for (const p of ordered) {
        if (!p.intervals[tf]) continue;
        if (isCoolingDown(p.id)) continue;
        try {
          const candles = await p.fetch(symbol, tf, bars);
          if (candles.length < 10) throw new Error(`only ${candles.length} bars`);
          failedAt.delete(p.id);
          preferred.set(`${symbol}:${tf}`, p.id);
          return {
            candles,
            source: p.name,
            sourceId: p.id,
            realVolume: true,
            quote: p.id === 'kraken' || p.id === 'coinbase' ? 'USD' : 'USDT',
            requested: bars,
            tf,
          };
        } catch (err) {
          // A missing pair is a per-symbol miss, not a venue outage — only put the
          // venue in the doghouse for transport-level failures.
          const msg = String(err?.message || '');
          if (/upstream 4\d\d|rate-limited|aborted|fetch failed|ENOTFOUND|ETIMEDOUT/i.test(msg)) {
            failedAt.set(p.id, Date.now());
          }
        }
      }
    }

    // ---- derive the bar from a smaller one before giving up on exchange data.
    // Real aggregated exchange candles beat a shallow approximation every time.
    if (symbol && (tf === '1mo' || tf === '4h')) {
      try {
        const from = tf === '1mo' ? '1d' : '1h';
        const need = tf === '1mo' ? 3300 : 900;
        const base = await getCandles({ symbol, coinId, tf: from, limit: need });
        // (need is deliberately large: monthly bars are only as deep as the daily
        // history behind them, and EMA50 monthly needs 50 months.)
        if (base.sourceId !== 'coingecko' && base.candles.length > 60) {
          const candles = tf === '1mo' ? toMonthly(base.candles) : toFourHour(base.candles);
          if (candles.length >= 12) {
            return {
              ...base,
              candles,
              source: `${base.source} — ${from} bars aggregated to ${tf}`,
              tf,
            };
          }
        }
      } catch {
        /* fall through to CoinGecko */
      }
    }

    // ---- last resort: CoinGecko (shallow, approximated volume)
    const cgWindow = { '15m': 1, '1h': 1, '4h': 14, '1d': 30, '1w': 365, '1mo': 365 }[tf] || 30;
    const candles = await coingeckoCandles(coinId, tf, cgWindow, true);
    return {
      candles,
      source: 'CoinGecko (fallback)',
      sourceId: 'coingecko',
      realVolume: false,
      quote: 'USD',
      requested: bars,
      tf,
    };
  });
}

/**
 * Which indicators the returned series can actually support.
 * Injected into the prompt so the model states "not available" instead of
 * inventing a level it could not have measured.
 */
const BARS_REQUIRED = { ema20: 20, ema50: 50, ema200: 200, rsi14: 15, macd: 35, atr14: 15, bollinger20: 20 };

export function dataQuality(series, tf) {
  const n = series?.candles?.length || 0;
  const available = [];
  const missing = [];
  const detail = {};

  for (const [name, req] of Object.entries(BARS_REQUIRED)) {
    if (n >= req) {
      available.push(name);
      continue;
    }
    missing.push(name);
    // An asset that has simply not existed long enough is a permanent limit, not
    // a fetch problem — the two deserve different wording in the UI and prompt.
    detail[name] = {
      requires: req,
      have: n,
      reason:
        n > 0 && n < req
          ? `this asset only has ${n} ${tf} bars of history (needs ${req})`
          : `no ${tf} history available`,
      permanent: true,
    };
  }

  return {
    timeframe: tf,
    bars: n,
    source: series?.source || 'unknown',
    volume: series?.realVolume
      ? `real per-candle traded volume (base asset, ${series.quote} pair)`
      : 'APPROXIMATED from a rolling 24h figure — treat volume confirmation as unverified',
    indicators_available: available,
    indicators_unavailable: missing,
    unavailable_detail: detail,
  };
}

export function candleSourceSummary() {
  return {
    providers: PROVIDERS.map((p) => ({
      id: p.id,
      name: p.name,
      timeframes: Object.keys(p.intervals),
      coolingDown: isCoolingDown(p.id),
    })),
    preferred: Object.fromEntries(preferred),
  };
}
