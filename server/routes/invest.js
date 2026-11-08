// =============================================================== INVEST ENGINE
// Long-term spot investment routes: /api/invest (picks + per-coin deep dive).
// Extracted verbatim from vite.config.js.

import { timeframeBlock } from '../indicators.js';
import { fetchCoinDetail, fetchFearGreed, fetchMarkets } from '../marketdata.js';
import { getCandles } from '../candles.js';
import { aiCacheGet, aiCacheSet } from '../db.js';
import { failure, readJsonBody, sendJson, sendJsonHeartbeat } from './http.js';
import { KEY_HELP, cacheControl, callJson, hasUsableApiKey, loadDotEnv } from './ai.js';
import {
  dataProvenanceBlock,
  readReferenceDocs,
  referenceFingerprint,
  tradingTimingContext,
} from './context.js';

const INVEST_PICKS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['marketMood', 'picks'],
  properties: {
    marketMood: { type: 'string', description: 'One short line on the current market backdrop.' },
    picks: {
      type: 'array',
      minItems: 1, // API limit: only 0 or 1 allowed; "cover every coin" is in the prompt
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['coin', 'name', 'verdict', 'reason'],
        properties: {
          coin: { type: 'string', description: 'Uppercase ticker.' },
          name: { type: 'string' },
          verdict: { type: 'string', enum: ['very_good', 'good', 'no_action', 'sell'] },
          reason: { type: 'string', maxLength: 160, description: 'Plain language, max 160 chars.' },
        },
      },
    },
  },
};

// Per-timeframe investment outlook (NOT a trade-entry signal): a patient
// spot-investor read of the structure on one timeframe.
const TF_OUTLOOK = {
  type: 'object',
  additionalProperties: false,
  required: ['outlook', 'note'],
  properties: {
    outlook: { type: 'string', enum: ['bullish', 'bearish', 'neutral'] },
    note: { type: 'string', maxLength: 120, description: 'Plain language, max 120 chars.' },
  },
};

const INVEST_COIN_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'verdict',
    'worthInvesting',
    'horizon',
    'categoryLabel',
    'reason',
    'points',
    'timeframes',
    'projection',
    'suggestedAlert',
  ],
  properties: {
    verdict: {
      type: 'string',
      enum: ['strong_buy', 'accumulate', 'hold', 'reduce', 'sell', 'avoid'],
    },
    worthInvesting: { type: 'boolean' },
    horizon: { type: 'string', description: 'e.g. "3-6 months", "1-2 years".' },
    categoryLabel: {
      type: 'string',
      description: 'e.g. "Meme coin", "AI coin", "Layer-1", "DeFi blue chip".',
    },
    reason: { type: 'string', description: 'Plain language a beginner understands, 3-6 sentences.' },
    // maxItems is unsupported by structured outputs, so the 3-6 range is stated here
    points: {
      type: 'array',
      minItems: 1,
      description: 'Between 3 and 6 short bullet points.',
      items: { type: 'string' },
    },
    timeframes: {
      type: 'object',
      additionalProperties: false,
      required: ['1d', '1w', '1M'],
      description:
        'Investment outlook per timeframe. Must be consistent with the verdict — never a buy-side verdict with zero bullish timeframes.',
      properties: { '1d': TF_OUTLOOK, '1w': TF_OUTLOOK, '1M': TF_OUTLOOK },
    },
    projection: {
      type: 'object',
      additionalProperties: false,
      required: [
        'trend',
        'confidence',
        'breakoutLevel',
        'breakdownLevel',
        'targetUp',
        'targetDown',
        'note',
      ],
      description:
        'Scenario map for the chart: the range/channel the price sits in, what breaking it means, and where each scenario likely goes over the horizon.',
      properties: {
        trend: { type: 'string', enum: ['up', 'down', 'sideways'] },
        confidence: { type: 'string', enum: ['low', 'medium', 'high'] },
        breakoutLevel: {
          type: 'number',
          description: 'Resistance/range top ABOVE current price. A decisive close above confirms the up scenario.',
        },
        breakdownLevel: {
          type: 'number',
          description: 'Support/range bottom BELOW current price. A decisive close below confirms the down scenario.',
        },
        targetUp: {
          type: 'number',
          description: 'Realistic price objective over the horizon if the breakout happens. Must be above breakoutLevel.',
        },
        targetDown: {
          type: 'number',
          description: 'Realistic price objective over the horizon if the breakdown happens. Must be below breakdownLevel.',
        },
        note: { type: 'string', maxLength: 220, description: 'One or two plain sentences on the scenario map.' },
      },
    },
    suggestedAlert: {
      type: ['object', 'null'],
      additionalProperties: false,
      required: ['price', 'direction', 'note'],
      properties: {
        price: { type: 'number' },
        direction: { type: 'string', enum: ['above', 'below'] },
        note: { type: 'string', maxLength: 120 },
      },
    },
  },
};

function investSystemPrompt(docs) {
  return `You are the long-term INVESTMENT engine of **Nima**. This is SPOT ONLY: no leverage, no
shorting, horizon of at least one month. Judge every coin as a patient investor would — quality of the
project, category, liquidity, market structure over months, valuation versus its own history, and how
much drawdown a holder must be able to stomach.

Rules:
- Explain everything in simple plain language a beginner understands. No jargon without a short gloss.
- Be honest and specific. If something is a lottery ticket, say so plainly.
- Position sizing and staying power matter more than precision entries at this horizon.
- Use the reference documentation for market-regime reading and risk discipline.
- Educational analysis, never financial advice, and never a promise about the future.

# REFERENCE DOCUMENTATION

${docs || '(no documents uploaded yet — rely on the rules above)'}`;
}

async function callInvest({ prompt, schema, label, cheap = false }) {
  const docs = readReferenceDocs();
  return callJson({
    system: [
      { type: 'text', text: investSystemPrompt(docs), cache_control: cacheControl() },
    ],
    messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
    schema,
    maxTokens: 8000,
    label,
    cheap,
  });
}

// Cache lifetimes. These are cost controls as much as performance controls: a
// long-term investment ranking genuinely does not change every ten minutes, and
// an in-memory-only cache meant every dev-server restart re-bought the same
// answer at full price.
const PICKS_TTL = 60 * 60 * 1000; // disk-cached, survives restarts
const COIN_ANALYSIS_TTL = 30 * 60 * 1000;

function fmtPct(n) {
  return Number.isFinite(Number(n)) ? `${Number(n).toFixed(2)}%` : 'n/a';
}

// --------------------------------------------------------- shared entry points
// The per-coin deep dive is used by two callers: the /api/invest route below and
// the chat agent's get_invest_analysis tool, so it lives in exported functions.

/** The cached "Good to invest" ranking, if one exists. Never spends a model call. */
export function investPicksCached() {
  const hit = aiCacheGet(`picks:${referenceFingerprint()}`, PICKS_TTL);
  return hit ? { ...hit.value, cached: true, cachedAt: hit.at } : null;
}

/** The cached per-coin verdict, if one exists. Never spends a model call. */
export function investCoinCached({ coinId, buyPrice }) {
  const held = Number.isFinite(Number(buyPrice)) && Number(buyPrice) > 0;
  const bucket = held ? `held:${Number(buyPrice)}` : 'new';
  const hit = aiCacheGet(`invest:v2:${coinId}:${bucket}:${referenceFingerprint()}`, COIN_ANALYSIS_TTL);
  return hit ? { ...hit.value, cached: true, cachedAt: hit.at } : null;
}

/**
 * Run the full long-term spot deep dive for one coin (main model, ~30-60s).
 * Fetches coin facts + 1d/1w/1mo candles, asks the model, caches the answer.
 */
export async function investCoinAnalysis({ coinId, symbol, buyPrice, amount }) {
  const held = Number.isFinite(Number(buyPrice)) && Number(buyPrice) > 0;
  const bucket = held ? `held:${Number(buyPrice)}` : 'new';
  // v2: schema gained timeframes/projection/history — never serve v1 cache hits.
  const cacheKey = `invest:v2:${coinId}:${bucket}:${referenceFingerprint()}`;

  const [detailR, candlesR, dailyR, monthlyR, fngR] = await Promise.allSettled([
    fetchCoinDetail(coinId),
    getCandles({ symbol, coinId, tf: '1w', limit: 200 }),
    getCandles({ symbol, coinId, tf: '1d', limit: 200 }),
    getCandles({ symbol, coinId, tf: '1mo', limit: 60 }),
    fetchFearGreed(),
  ]);
  if (detailR.status !== 'fulfilled') {
    throw new Error('Could not load coin data from CoinGecko (possible rate limit). Try again shortly.');
  }
  const d = detailR.value;
  const fng = fngR.status === 'fulfilled' ? fngR.value : null;
  const weeklySeries = candlesR.status === 'fulfilled' ? candlesR.value : null;
  const dailySeries = dailyR.status === 'fulfilled' ? dailyR.value : null;
  const monthlySeries = monthlyR.status === 'fulfilled' ? monthlyR.value : null;
  const provenance = [
    weeklySeries ? { role: 'PRIMARY', tf: '1w', series: weeklySeries } : null,
    dailySeries ? { role: 'CONTEXT', tf: '1d', series: dailySeries } : null,
    monthlySeries ? { role: 'CONTEXT', tf: '1mo', series: monthlySeries } : null,
  ].filter(Boolean);
  const structure =
    [
      dailySeries?.candles?.length
        ? timeframeBlock('DAILY CANDLES', dailySeries.candles, { candleLines: 30 })
        : '(daily candles unavailable — mark the 1d outlook neutral and say the data was missing)',
      weeklySeries?.candles?.length
        ? timeframeBlock('WEEKLY CANDLES', weeklySeries.candles, { candleLines: 40 })
        : '(weekly candles unavailable - say so rather than guessing structure)',
      monthlySeries?.candles?.length
        ? timeframeBlock('MONTHLY CANDLES', monthlySeries.candles, { candleLines: 24 })
        : '(monthly candles unavailable — mark the 1M outlook neutral and say the data was missing)',
    ].join('\n\n') + (provenance.length ? dataProvenanceBlock(provenance) : '');

  const facts = `Name: ${d.name} (${d.symbol})
Market cap rank: ${d.rank ?? 'n/a'}
Price: $${d.price}
Change 24h / 7d / 30d / 1y: ${fmtPct(d.change24h)} / ${fmtPct(d.change7d)} / ${fmtPct(
    d.change30d
  )} / ${fmtPct(d.change1y)}
Distance from all-time high: ${fmtPct(d.athChangePct)}
Market cap: $${Math.round(d.marketCap || 0).toLocaleString('en-US')} | Fully diluted: $${Math.round(
    d.fdv || 0
  ).toLocaleString('en-US')}
24h volume: $${Math.round(d.volume24h || 0).toLocaleString('en-US')}
Supply (circulating / total / max): ${d.supply.circulating ?? 'n/a'} / ${
    d.supply.total ?? 'n/a'
  } / ${d.supply.max ?? 'n/a'}
Categories: ${d.categories.join(', ') || 'n/a'}
Project description: ${d.description || 'n/a'}
${fng ? `Fear & Greed index: ${fng.value} (${fng.label})` : ''}`;

  const positionPart = held
    ? `The investor ALREADY HOLDS this coin. Average buy price: $${Number(buyPrice)}${
        amount ? `, amount held: ${amount}` : ''
      }. Current unrealised P&L: ${fmtPct(((d.price - Number(buyPrice)) / Number(buyPrice)) * 100)}.
Decide HOLD versus SELL for this specific position. Put a concrete sell trigger price in "suggestedAlert"
(direction "below" for a protective exit, "above" for a take-profit level).`
    : `The investor does NOT hold this coin yet and is considering a first spot buy. Decide whether it is
worth investing in at today's price. If a better entry is likely lower, put a buy-the-dip level in
"suggestedAlert" with direction "below"; otherwise set "suggestedAlert" to null.`;

  const prompt = `Assess **${d.name} (${d.symbol})** as a long-term SPOT investment.

${positionPart}

Also set "categoryLabel" to a short human label for what this coin actually is (e.g. "Meme coin",
"AI coin", "Layer-1", "DeFi blue chip", "Exchange token", "Stablecoin").

## TIMEFRAME OUTLOOKS ("timeframes")
Give an INVESTMENT outlook (bullish / bearish / neutral) for the daily (1d), weekly (1w) and monthly
(1M) structure, each with one short plain-language note. These are patient spot-investor reads of the
trend on that timeframe — NOT trade-entry signals, so do NOT demand short-term entry confluence.
CONSISTENCY IS MANDATORY:
- If "worthInvesting" is true or the verdict is strong_buy/accumulate, the timeframes that carry the
  thesis (at least one, normally 1w and/or 1M) MUST be bullish, and their notes must say why.
- If the verdict is sell/avoid, at least one timeframe must be bearish.
- If the timeframes genuinely do not support a buy, lower the verdict instead of contradicting yourself.

## TREND PROJECTION ("projection")
Map the range or channel the price currently sits in, using real structure from the candles:
- "breakdownLevel" < current price ($${d.price}) < "breakoutLevel". Use actual support/resistance
  (range edges, channel lines, prior swing highs/lows), not arbitrary percentages.
- "targetUp": where price realistically goes over the stated horizon IF it breaks and holds above the
  breakout level. "targetDown": where it realistically goes IF it loses the breakdown level.
- "trend": the scenario you judge more likely (up / down / sideways), matching the verdict —
  a buy-side verdict implies "up", sell/avoid implies "down".
- "note": one or two plain sentences, e.g. "Holding the $X range floor; a weekly close above $Y opens
  $Z, losing $X targets $W."

## COIN FACTS
${facts}

## PRICE STRUCTURE
${structure}

${tradingTimingContext()}`;

  const out = await callInvest({
    prompt,
    schema: INVEST_COIN_SCHEMA,
    label: 'invest-coin',
  });
  // Recent daily closes so the frontend can draw the projection
  // chart without a second candles round-trip.
  const history = (dailySeries?.candles || []).slice(-120).map((c) => ({ t: c.time, close: c.close }));

  const value = {
    ...out,
    coin: {
      id: d.id,
      name: d.name,
      symbol: d.symbol || (symbol || '').toUpperCase(),
      price: d.price,
    },
    history,
    fearGreed: fng,
    categories: d.categories,
  };
  aiCacheSet(cacheKey, value);
  return { ...value, cached: false };
}

export function investApi() {
  return {
    name: 'nima-invest-api',
    configureServer(server) {
      server.middlewares.use('/api/invest', async (req, res, next) => {
        if (req.method !== 'POST') return next();
        loadDotEnv();
        try {
          const body = await readJsonBody(req);
          const action = body.action || 'picks';
          if (!hasUsableApiKey()) return sendJson(res, 401, { error: KEY_HELP });

          // ------------------------------------------------------------ picks
          if (action === 'picks') {
            const picksKey = `picks:${referenceFingerprint()}`;
            if (!body.force) {
              const hit = aiCacheGet(picksKey, PICKS_TTL);
              if (hit) return sendJson(res, 200, { ...hit.value, cached: true, cachedAt: hit.at });
            }
            const [marketsR, fngR] = await Promise.allSettled([
              fetchMarkets({ perPage: 15 }),
              fetchFearGreed(),
            ]);
            if (marketsR.status !== 'fulfilled' || !Array.isArray(marketsR.value)) {
              return sendJson(res, 502, {
                error:
                  'CoinGecko did not return the market list (it may be rate-limiting). Try again shortly.',
              });
            }
            const rows = marketsR.value;
            const fng = fngR.status === 'fulfilled' ? fngR.value : null;

            const table = rows
              .map(
                (r, i) =>
                  `${i + 1}. ${(r.symbol || '').toUpperCase()} (${r.name}) — price $${r.current_price}, ` +
                  `24h ${fmtPct(
                    r.price_change_percentage_24h_in_currency ?? r.price_change_percentage_24h
                  )}, ` +
                  `7d ${fmtPct(r.price_change_percentage_7d_in_currency)}, ` +
                  `30d ${fmtPct(r.price_change_percentage_30d_in_currency)}, ` +
                  `1y ${fmtPct(r.price_change_percentage_1y_in_currency)}, ` +
                  `mcap $${Math.round(r.market_cap || 0).toLocaleString('en-US')}, ` +
                  `ATH distance ${fmtPct(r.ath_change_percentage)}`
              )
              .join('\n');

            const prompt = `Rank the coins below for a LONG-TERM SPOT investor, best first. Cover every coin.
Use verdicts: very_good (buy with conviction now), good (worth accumulating), no_action (fine to own but
nothing to do here), sell (reduce or avoid). Keep each reason under 160 characters and plain-spoken.

${fng ? `Fear & Greed index: ${fng.value} (${fng.label}).` : ''}

Top coins by market cap:
${table}

${tradingTimingContext()}`;

            // Coarse ranking over 15 rows with short reasons — the fast model is
            // sufficient here and roughly 15x cheaper. The per-coin deep dive
            // below stays on the main model, where the judgement actually matters.
            const out = await callInvest({
              prompt,
              schema: INVEST_PICKS_SCHEMA,
              label: 'invest-picks',
              cheap: true,
            });
            const order = { very_good: 0, good: 1, no_action: 2, sell: 3 };
            const picks = (out.picks || [])
              .map((p) => {
                const row =
                  rows.find(
                    (r) => (r.symbol || '').toUpperCase() === String(p.coin || '').toUpperCase()
                  ) ||
                  rows.find((r) => (r.name || '').toLowerCase() === String(p.name || '').toLowerCase());
                return {
                  ...p,
                  coinId: row?.id || null,
                  image: row?.image || null,
                  price: row?.current_price ?? null,
                  change24h: row?.price_change_percentage_24h ?? null,
                };
              })
              .sort((a, b) => (order[a.verdict] ?? 9) - (order[b.verdict] ?? 9));

            const value = { marketMood: out.marketMood, picks, fearGreed: fng };
            aiCacheSet(picksKey, value);
            return sendJson(res, 200, { ...value, cached: false });
          }

          // ------------------------------------------------------------- coin
          if (action === 'coin') {
            const { coinId, symbol, buyPrice, amount, force } = body;
            if (!coinId) return sendJson(res, 400, { error: 'coinId is required' });

            if (!force) {
              const hit = investCoinCached({ coinId, buyPrice });
              if (hit) return sendJson(res, 200, hit);
            }

            // Slow path (3 candle series + a deep model call) — heartbeat the
            // response so long runs never die as "Failed to fetch".
            return sendJsonHeartbeat(
              res,
              () => investCoinAnalysis({ coinId, symbol, buyPrice, amount }),
              'Investment analysis failed'
            );
          }

          return sendJson(res, 400, { error: `Unknown action "${action}"` });
        } catch (err) {
          if (err?.refusal) return sendJson(res, 502, { error: err.message });
          return failure(res, err, 'Investment analysis failed');
        }
      });
    },
  };
}
