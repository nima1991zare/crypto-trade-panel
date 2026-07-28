// =============================================================== INVEST ENGINE
// Long-term spot investment routes: /api/invest (picks + per-coin deep dive).
// Extracted verbatim from vite.config.js.

import { timeframeBlock } from '../indicators.js';
import { fetchCoinDetail, fetchFearGreed, fetchMarkets } from '../marketdata.js';
import { getCandles } from '../candles.js';
import { aiCacheGet, aiCacheSet } from '../db.js';
import { failure, readJsonBody, sendJson } from './http.js';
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

            const held = Number.isFinite(Number(buyPrice)) && Number(buyPrice) > 0;
            const bucket = held ? `held:${Number(buyPrice)}` : 'new';
            const cacheKey = `invest:${coinId}:${bucket}:${referenceFingerprint()}`;
            if (!force) {
              const hit = aiCacheGet(cacheKey, COIN_ANALYSIS_TTL);
              if (hit) return sendJson(res, 200, { ...hit.value, cached: true, cachedAt: hit.at });
            }

            const [detailR, candlesR, fngR] = await Promise.allSettled([
              fetchCoinDetail(coinId),
              getCandles({ symbol, coinId, tf: '1w', limit: 200 }),
              fetchFearGreed(),
            ]);
            if (detailR.status !== 'fulfilled') {
              return sendJson(res, 502, {
                error:
                  'Could not load coin data from CoinGecko (possible rate limit). Try again shortly.',
              });
            }
            const d = detailR.value;
            const fng = fngR.status === 'fulfilled' ? fngR.value : null;
            const weeklySeries = candlesR.status === 'fulfilled' ? candlesR.value : null;
            const weekly = weeklySeries?.candles?.length
              ? timeframeBlock('WEEKLY CANDLES', weeklySeries.candles, { candleLines: 40 }) +
                dataProvenanceBlock([{ role: 'PRIMARY', tf: '1w', series: weeklySeries }])
              : '(weekly candles unavailable - say so rather than guessing structure)';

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
                }. Current unrealised P&L: ${fmtPct(
                  ((d.price - Number(buyPrice)) / Number(buyPrice)) * 100
                )}.
Decide HOLD versus SELL for this specific position. Put a concrete sell trigger price in "suggestedAlert"
(direction "below" for a protective exit, "above" for a take-profit level).`
              : `The investor does NOT hold this coin yet and is considering a first spot buy. Decide whether it is
worth investing in at today's price. If a better entry is likely lower, put a buy-the-dip level in
"suggestedAlert" with direction "below"; otherwise set "suggestedAlert" to null.`;

            const prompt = `Assess **${d.name} (${d.symbol})** as a long-term SPOT investment.

${positionPart}

Also set "categoryLabel" to a short human label for what this coin actually is (e.g. "Meme coin",
"AI coin", "Layer-1", "DeFi blue chip", "Exchange token", "Stablecoin").

## COIN FACTS
${facts}

## PRICE STRUCTURE
${weekly}

${tradingTimingContext()}`;

            const out = await callInvest({
              prompt,
              schema: INVEST_COIN_SCHEMA,
              label: 'invest-coin',
            });
            const value = {
              ...out,
              coin: {
                id: d.id,
                name: d.name,
                symbol: d.symbol || (symbol || '').toUpperCase(),
                price: d.price,
              },
              fearGreed: fng,
              categories: d.categories,
            };
            aiCacheSet(cacheKey, value);
            return sendJson(res, 200, { ...value, cached: false });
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
