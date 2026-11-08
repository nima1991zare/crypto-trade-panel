// Market data layer. CoinGecko-first, key-free.
//
// Rationale: CoinGecko is reachable in regions where Binance / OKX / Bybit REST
// endpoints are geo-blocked, and it needs no API key. The trade-off is that the
// free OHLC endpoint carries **no per-candle volume**, so we approximate a volume
// trend from `market_chart.total_volumes` (a rolling 24h figure) and label it
// clearly everywhere it reaches the model, so volume confirmation is never
// treated as fully verified.

import { cached, fetchJson, fetchText } from './cache.js';

const BASE = 'https://api.coingecko.com/api/v3';

const MIN = 60 * 1000;
const TTL = {
  markets: 45 * 1000,
  market: 45 * 1000,
  detail: 10 * MIN,
  candles: 5 * MIN,
  fng: 15 * MIN,
  derivatives: 2 * MIN,
  news: 5 * MIN,
  search: 10 * MIN,
};

// CoinGecko free OHLC only accepts these day windows.
const ALLOWED_DAYS = [1, 7, 14, 30, 90, 180, 365];
function clampDays(days) {
  return ALLOWED_DAYS.reduce(
    (best, d) => (Math.abs(d - days) < Math.abs(best - days) ? d : best),
    ALLOWED_DAYS[0]
  );
}

const BUCKET_MS = {
  '15m': 15 * MIN,
  '1h': 60 * MIN,
  '4h': 4 * 60 * MIN,
  '1d': 24 * 60 * MIN,
  '1w': 7 * 24 * 60 * MIN,
  '2w': 14 * 24 * 60 * MIN,
};

function bucketStart(ts, tf) {
  if (tf === '1mo') {
    const d = new Date(ts);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  }
  const size = BUCKET_MS[tf];
  if (!size) return ts;
  if (tf === '1w' || tf === '2w') {
    // anchor weekly buckets to Mondays 00:00 UTC
    const d = new Date(ts);
    const dow = (d.getUTCDay() + 6) % 7;
    const monday = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - dow * 86400000;
    if (tf === '1w') return monday;
    const weeks = Math.floor(monday / BUCKET_MS['1w']);
    return (weeks - (weeks % 2)) * BUCKET_MS['1w'];
  }
  return Math.floor(ts / size) * size;
}

/**
 * Aggregated OHLCV candles, oldest -> newest.
 * @param {string} coinId  CoinGecko coin id (e.g. "bitcoin")
 * @param {string} tf      one of 1h | 4h | 1d | 1w | 2w | 1mo
 * @param {number} days    requested history window (clamped to CoinGecko's set)
 * @param {boolean} withVolume attach rolling-24h volume samples
 */
export async function fetchCandles(coinId, tf, days, withVolume = true) {
  const d = clampDays(days);
  const key = `candles:${coinId}:${tf}:${d}:${withVolume ? 'v' : 'n'}`;
  return cached(key, TTL.candles, async () => {
    const raw = await fetchJson(`${BASE}/coins/${coinId}/ohlc?vs_currency=usd&days=${d}`);
    if (!Array.isArray(raw) || raw.length === 0) throw new Error('no OHLC data returned');

    let volumeSamples = [];
    if (withVolume) {
      try {
        const chart = await fetchJson(
          `${BASE}/coins/${coinId}/market_chart?vs_currency=usd&days=${d}`
        );
        volumeSamples = Array.isArray(chart?.total_volumes) ? chart.total_volumes : [];
      } catch {
        volumeSamples = [];
      }
    }

    // aggregate raw candles into the requested bucket size
    const buckets = new Map();
    for (const [ts, o, h, l, c] of raw) {
      const start = bucketStart(ts, tf);
      const b = buckets.get(start);
      if (!b) buckets.set(start, { time: start, open: o, high: h, low: l, close: c });
      else {
        b.high = Math.max(b.high, h);
        b.low = Math.min(b.low, l);
        b.close = c;
      }
    }

    const candles = [...buckets.values()].sort((a, b) => a.time - b.time);

    if (volumeSamples.length) {
      for (const candle of candles) {
        let best = null;
        let bestDist = Infinity;
        for (const [ts, v] of volumeSamples) {
          const dist = Math.abs(ts - candle.time);
          if (dist < bestDist) {
            bestDist = dist;
            best = v;
          }
        }
        candle.volume = best ?? undefined;
      }
    }

    return candles;
  });
}

export async function fetchMarket(coinId) {
  return cached(`market:${coinId}`, TTL.market, async () => {
    const rows = await fetchJson(
      `${BASE}/coins/markets?vs_currency=usd&ids=${encodeURIComponent(
        coinId
      )}&price_change_percentage=24h`
    );
    const r = Array.isArray(rows) ? rows[0] : null;
    if (!r) throw new Error('coin not found on CoinGecko');
    return {
      price: r.current_price ?? null,
      change24h: r.price_change_percentage_24h ?? null,
      high24h: r.high_24h ?? null,
      low24h: r.low_24h ?? null,
      volume24h: r.total_volume ?? null,
      marketCap: r.market_cap ?? null,
      rank: r.market_cap_rank ?? null,
      ath: r.ath ?? null,
    };
  });
}

export async function fetchMarkets({ perPage = 20, page = 1, ids = null, sparkline = false } = {}) {
  const idsPart = ids ? `&ids=${encodeURIComponent(ids.join(','))}` : '';
  const url =
    `${BASE}/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=${perPage}&page=${page}` +
    `&sparkline=${sparkline}&price_change_percentage=24h,7d,30d,1y${idsPart}`;
  return cached(
    `markets:${perPage}:${page}:${ids ? ids.join(',') : 'top'}:${sparkline}`,
    TTL.markets,
    () => fetchJson(url)
  );
}

export async function fetchSimplePrices(ids) {
  if (!ids?.length) return {};
  const key = `simple:${[...ids].sort().join(',')}`;
  return cached(key, TTL.market, () =>
    fetchJson(
      `${BASE}/simple/price?ids=${encodeURIComponent(
        ids.join(',')
      )}&vs_currencies=usd&include_24hr_change=true`
    )
  );
}

export async function searchCoins(query) {
  const q = String(query || '').trim();
  if (!q) return [];
  return cached(
    `search:${q.toLowerCase()}`,
    TTL.search,
    async () => {
      const json = await fetchJson(`${BASE}/search?query=${encodeURIComponent(q)}`);
      return (json?.coins || []).slice(0, 12).map((c) => ({
        id: c.id,
        name: c.name,
        symbol: (c.symbol || '').toUpperCase(),
        image: c.thumb || c.large || null,
        rank: c.market_cap_rank ?? null,
      }));
    },
    // Coin ids and names are stable, so a repeated search still works while
    // CoinGecko is rate-limiting us.
    { staleOnError: true }
  );
}

function stripHtml(s) {
  return String(s || '')
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function fetchCoinDetail(coinId) {
  return cached(`detail:${coinId}`, TTL.detail, async () => {
    const j = await fetchJson(
      `${BASE}/coins/${coinId}?localization=false&tickers=false&market_data=true&community_data=false&developer_data=false&sparkline=false`
    );
    const md = j?.market_data || {};
    return {
      id: j?.id,
      name: j?.name,
      symbol: (j?.symbol || '').toUpperCase(),
      categories: (j?.categories || []).filter(Boolean).slice(0, 8),
      description: stripHtml(j?.description?.en).slice(0, 600),
      rank: j?.market_cap_rank ?? null,
      price: md.current_price?.usd ?? null,
      change24h: md.price_change_percentage_24h ?? null,
      change7d: md.price_change_percentage_7d ?? null,
      change30d: md.price_change_percentage_30d ?? null,
      change1y: md.price_change_percentage_1y ?? null,
      athChangePct: md.ath_change_percentage?.usd ?? null,
      atlChangePct: md.atl_change_percentage?.usd ?? null,
      marketCap: md.market_cap?.usd ?? null,
      fdv: md.fully_diluted_valuation?.usd ?? null,
      volume24h: md.total_volume?.usd ?? null,
      supply: {
        circulating: md.circulating_supply ?? null,
        total: md.total_supply ?? null,
        max: md.max_supply ?? null,
      },
    };
  });
}

export async function fetchFearGreed() {
  return cached('fng', TTL.fng, async () => {
    const j = await fetchJson('https://api.alternative.me/fng/?limit=1');
    const d = j?.data?.[0];
    if (!d) return null;
    return { value: Number(d.value), label: d.value_classification };
  });
}

export async function fetchDerivatives(base) {
  const sym = String(base || '').toUpperCase();
  if (!sym) return null;
  return cached(`deriv:${sym}`, TTL.derivatives, async () => {
    const rows = await fetchJson(`${BASE}/derivatives?include_tickers=unexpired`);
    if (!Array.isArray(rows)) return null;
    const matches = rows.filter(
      (r) =>
        String(r.symbol || '')
          .toUpperCase()
          .startsWith(sym) && String(r.contract_type || '').toLowerCase() === 'perpetual'
    );
    if (!matches.length) return null;
    const pick =
      matches.find((r) => String(r.market || '').toLowerCase().includes('binance')) || matches[0];
    const funding = Number(pick.funding_rate);
    const bias = !Number.isFinite(funding)
      ? 'unknown'
      : funding > 0.005
      ? 'long-heavy (longs paying shorts)'
      : funding < -0.005
      ? 'short-heavy (shorts paying longs)'
      : 'balanced';
    return {
      market: pick.market || null,
      symbol: pick.symbol || null,
      fundingRatePercent: Number.isFinite(funding) ? funding : null,
      fundingBias: bias,
      openInterestUsd: Number.isFinite(Number(pick.open_interest))
        ? Number(pick.open_interest)
        : null,
    };
  });
}

// -------------------------------------------------------------------- RSS news
const FEEDS = [
  { url: 'https://cointelegraph.com/rss', source: 'Cointelegraph' },
  { url: 'https://www.coindesk.com/arc/outboundfeeds/rss/', source: 'CoinDesk' },
];

const ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  '#39': "'",
  nbsp: ' ',
  '#8217': '\u2019',
  '#8216': '\u2018',
  '#8220': '\u201c',
  '#8221': '\u201d',
  '#8211': '\u2013',
  '#8212': '\u2014',
};

function decodeEntities(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (full, code) => {
      if (ENTITIES[code] !== undefined) return ENTITIES[code];
      if (/^#x/i.test(code)) return String.fromCharCode(parseInt(code.slice(2), 16));
      if (/^#/.test(code)) return String.fromCharCode(parseInt(code.slice(1), 10));
      return full;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function tag(block, name) {
  const m = block.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? decodeEntities(m[1]) : '';
}

function parseRss(xml, source) {
  const items = [];
  const blocks = xml.match(/<item[\s\S]*?<\/item>/gi) || [];
  for (const b of blocks) {
    const title = tag(b, 'title');
    if (!title) continue;
    let link = tag(b, 'link');
    if (!link) {
      const m = b.match(/<link[^>]*href="([^"]+)"/i);
      link = m ? m[1] : '';
    }
    const rawDate = tag(b, 'pubDate') || tag(b, 'dc:date') || tag(b, 'updated');
    const parsed = rawDate ? new Date(rawDate) : null;
    items.push({
      title,
      link,
      date:
        parsed && !Number.isNaN(parsed.getTime())
          ? parsed.toISOString()
          : new Date().toISOString(),
      source,
    });
  }
  return items;
}

export async function fetchNews() {
  return cached('news', TTL.news, async () => {
    const results = await Promise.allSettled(
      FEEDS.map(async (f) => parseRss(await fetchText(f.url), f.source))
    );
    const merged = results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
    merged.sort((a, b) => new Date(b.date) - new Date(a.date));
    const seen = new Set();
    const unique = [];
    for (const it of merged) {
      const k = it.title.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      unique.push(it);
    }
    return unique.slice(0, 40);
  });
}

export async function fetchMarketChart(coinId, days) {
  return cached(`chart:${coinId}:${days}`, TTL.candles, () =>
    fetchJson(`${BASE}/coins/${coinId}/market_chart?vs_currency=usd&days=${days}`)
  );
}
