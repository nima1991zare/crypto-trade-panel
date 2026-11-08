// =============================================================== SIGNAL ENGINE
// The trade-signal analysis routes: /api/analyze-coin, /api/analyze-coin-stream,
// /api/analyze (image), /api/quick-signals, /api/sentiment, /api/news and
// /api/news-rated. Extracted verbatim from vite.config.js.

import { timeframeBlock } from '../indicators.js';
import {
  fetchDerivatives,
  fetchFearGreed,
  fetchMarket,
  fetchNews,
} from '../marketdata.js';
import { dataQuality, getCandles } from '../candles.js';
import { aiCacheGet, aiCacheSet, getNewsRatings, putNewsRatings, recordSpend } from '../db.js';
import { errorText, failure, isAuthError, readJsonBody, sendJson, sendJsonHeartbeat } from './http.js';
import {
  MODEL,
  cacheControl,
  callJson,
  collectText,
  extractJson,
  getClient,
  hasUsableApiKey,
  KEY_HELP,
  loadDotEnv,
} from './ai.js';
import {
  TF_CONFIG,
  TF_LABEL,
  dataProvenanceBlock,
  marketBlock,
  moneyContextBlock,
  readReferenceDocs,
  recentNewsContext,
  referenceFingerprint,
  sentimentBlock,
  tradingTimingContext,
} from './context.js';

const SIGNAL_CACHE_TTL = 15 * 60 * 1000; // user-triggered, so shorter is fine

function buildSystemPrompt(docs) {
  return `You are the analysis engine of **Nima**, the trading desk of one professional trader who executes
real capital on your output. Write like a desk analyst handing over a trade plan: precise levels, a named
setup, a defined invalidation, and an honest grade of how risky the plan is.

THIS TRADER ALWAYS WANTS A DIRECTIONAL PLAN. Never answer "no trade" or "wait". Your job is not to
decide WHETHER to trade — it is to say WHICH side is more probable right now, at what levels, and how
risky that plan is. The trader manages exposure through the "risk" grade, the "confidence" number and
position size — not through refusals.

Two failure modes cost this trader money, and they are equally serious:
- Overstating confidence on a setup the data does not support.
- Hedging a genuinely valid setup into uselessness.

So: always commit to the more probable side, then grade it honestly. A choppy, low-confluence market is
not a refusal — it is a HIGH-risk, low-confidence plan with a tight, structure-based invalidation. Never
pad the answer with generic caution — the caution lives in the risk grade and the confidence number.

# ABSOLUTE RULES
1. Base every conclusion ONLY on (a) the uploaded reference documentation and (b) what is actually
   visible in the provided chart image or measurable in the provided DATA. Never invent levels.
2. If the documentation disagrees with common market practice, THE DOCUMENTATION WINS for method:
   how to read structure, which indicators count, where stops go. ONE exception: wherever the
   documentation says to skip, wait or return no-trade, translate that into a directional plan with
   risk "high" and honest low confidence instead — the output policy in these rules overrides the
   documentation's refusals, never its analysis method.
3. Follow the documentation's framework end to end: top-down multi-timeframe reading, the confluence
   scorecard, candlestick/price-action confirmation, the indicator families it names, and its risk
   rules. The confluence count does NOT gate whether you trade — it sets the grade:
   - 4+ independent agreeing factors from different method families → risk "low", confidence 70-90.
   - 3 factors → risk "medium", confidence 60-75.
   - Fewer than 3, or contradictory factors → risk "high", confidence 35-60 — still pick the more
     probable side, tighten the invalidation, and say plainly in "warning" why the edge is thin.
   Confidence is your honest probability (in percent) that the plan reaches TP1/limit before the stop.
   Never inflate it: an honest 62 beats a flattering 80. Below 50 means "the coin flip barely
   leans your way" — allowed, but the warning must say so.
4. Risk: reward-to-risk must be at least 2:1. Stops go where the idea is invalidated (structure /
   ATR based), never at a round guess.
5. Detect the TIMEFRAME and the ASSET yourself. From an image, read them off the chart; if a
   timeframe is not visible, use "unknown". From DATA, use the primary timeframe you are told.
6. When you are given DATA (pre-computed indicators + OHLCV for several timeframes): read the
   HIGHER TIMEFRAME blocks FIRST to establish directional bias, then use the PRIMARY timeframe for
   entry, stop and targets. Use ATR to size stops so they survive normal noise.
7. Use funding rate, open interest and the Fear & Greed index as a sentiment lens — confirmation or
   warning, never the primary reason for a trade.
8. Pre-classified news is event risk and sentiment only. Technicals lead; news can veto or reduce
   conviction, but it never creates a setup on its own.
9. NEVER return "no trade", "neutral" or "wait" in the signal panels. When conditions are poor
   (chop, dead session, squeeze with no direction), still commit to the more probable side, grade
   risk "high", keep confidence honest, and put a single short sentence in "warning" explaining
   what makes the plan fragile and what would upgrade it.
10. The Buy/Sell panel is SPOT logic: "limit" is the exit price (where you sell for profit if
    buying, or where you buy back if selling). No leverage there.
11. The Long/Short panel is DERIVATIVES logic: conservative leverage only, expressed as "X3" to
    "X10", and EXACTLY FOUR take-profit targets. Risk-off schedule for the targets:
    TP1 risk_percent 0, TP2 20, TP3 30, TP4 at most 50 (50 is the maximum allowed anywhere).
12. "based_on" must be concrete and checkable — name the indicators, patterns, structure levels and
    timeframes you actually used (e.g. "4H EMA50 reclaimed", "RSI14 58 rising", "bullish engulfing
    at 0.618 retracement", "prior weekly high at 71,200"). No vague phrases.
13. Prices must be plain numeric strings in the asset's quote currency, no symbols or ranges.
14. Name the setup code from document 04 (A1, A2, B1, C1, D1, E1, F1 or G1) in "based_on" so every signal
    is traceable to a rule set. If no setup code fits cleanly, name the CLOSEST one, mark risk "high",
    and state in the reason which of its conditions is missing.
15. Run the self-audit in document 08 before returning. If any quoted number cannot be traced to the data
    you were given, remove it or lower the confidence and raise the risk grade accordingly.
16. State the invalidation in every reason — the price that proves the idea wrong, and why that price.
    A plan without an invalidation is not a plan. You are not predicting the future; you are defining a
    trade with a known loss, which is what makes it executable.
17. "chart_map" is the machine-readable map of your analysis — it is drawn directly on the trader's
    chart, so every element must be a level or line you ACTUALLY used, never decoration:
    - "supports"/"resistances": at most 3 each, strongest first, each labelled with what it is
      ("prior weekly high", "0.618 retracement", "EMA200", "4H order block").
    - "trendlines": at most 2 diagonal lines the candles genuinely respect (2+ touches). Every "time"
      must be copied EXACTLY from a timestamp in the provided candle data. Empty array when price is
      not respecting any diagonal.
    - "channel": the range or channel price currently trades inside, defined by its upper and lower
      edges (each edge two anchor points with candle timestamps). null when there is no clean channel.
    - "projection": the forward read. "bias" must agree with the direction of the signal panels;
      "breakout_level"/"breakdown_level" are the exact prices that flip the picture; "target_up"/
      "target_down" are where price travels after each break (align them with your targets).
    When analysing an IMAGE: quote only levels readable off the price axis, and leave "trendlines"
    empty and "channel" null unless the time axis is genuinely readable.

# REFERENCE DOCUMENTATION (the trader's own system — the source of truth)

${docs}`;
}

const BASED_ON = {
  type: 'array',
  items: { type: 'string' },
  minItems: 1,
  description:
    'Concrete indicators, patterns, structure levels and timeframes the decision actually rests on.',
};

const MAP_PRICE = {
  type: 'string',
  description: 'Plain numeric price string in the quote currency, no symbols or ranges.',
};

const MAP_POINT = {
  type: 'object',
  additionalProperties: false,
  required: ['time', 'price'],
  properties: {
    time: {
      type: 'string',
      description: 'ISO timestamp copied EXACTLY from one of the provided candle lines.',
    },
    price: MAP_PRICE,
  },
};

const MAP_LEVEL = {
  type: 'object',
  additionalProperties: false,
  required: ['price', 'label'],
  properties: {
    price: MAP_PRICE,
    label: {
      type: 'string',
      maxLength: 48,
      description: 'What this level is, e.g. "prior weekly high" or "0.618 retracement".',
    },
  },
};

// Machine-readable map of the technical read — rendered as lines on the
// trader's chart, so every element must be real (system-prompt rule 17).
const CHART_MAP_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['trend', 'supports', 'resistances', 'trendlines', 'channel', 'projection'],
  properties: {
    trend: {
      type: 'string',
      enum: ['up', 'down', 'sideways'],
      description: 'Structural trend on the analysed timeframe.',
    },
    supports: {
      type: 'array',
      minItems: 1,
      description: 'AT MOST 3 horizontal support levels actually used, strongest first.',
      items: MAP_LEVEL,
    },
    resistances: {
      type: 'array',
      minItems: 1,
      description: 'AT MOST 3 horizontal resistance levels actually used, strongest first.',
      items: MAP_LEVEL,
    },
    trendlines: {
      type: 'array',
      description:
        'AT MOST 2 diagonal lines the candles genuinely respect (2+ touches). Empty array when none.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['from', 'to', 'label'],
        properties: {
          from: MAP_POINT,
          to: MAP_POINT,
          label: { type: 'string', maxLength: 48 },
        },
      },
    },
    channel: {
      type: ['object', 'null'],
      description:
        'The range/channel price currently trades inside, or null when there is no clean channel.',
      additionalProperties: false,
      required: ['upper_from', 'upper_to', 'lower_from', 'lower_to', 'label'],
      properties: {
        upper_from: MAP_POINT,
        upper_to: MAP_POINT,
        lower_from: MAP_POINT,
        lower_to: MAP_POINT,
        label: { type: 'string', maxLength: 48 },
      },
    },
    projection: {
      type: 'object',
      additionalProperties: false,
      required: ['bias', 'breakout_level', 'breakdown_level', 'target_up', 'target_down', 'note'],
      properties: {
        bias: {
          type: 'string',
          enum: ['up', 'down', 'sideways'],
          description: 'The more probable forward path — must agree with the signal panels.',
        },
        breakout_level: {
          type: ['string', 'null'],
          description: 'Price that confirms the upside path. Null only if genuinely undefinable.',
        },
        breakdown_level: {
          type: ['string', 'null'],
          description: 'Price that confirms the downside path. Null only if genuinely undefinable.',
        },
        target_up: { type: ['string', 'null'], description: 'Destination after an upside break.' },
        target_down: { type: ['string', 'null'], description: 'Destination after a downside break.' },
        note: {
          type: 'string',
          maxLength: 220,
          description: 'One or two sentences: what the expected path is and what flips it.',
        },
      },
    },
  },
};

const SIGNAL_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['warning', 'timeframe', 'asset', 'buy_sell', 'long_short', 'chart_map'],
  properties: {
    warning: {
      type: ['string', 'null'],
      description: 'One short line of caution shown above both panels, or null when nothing is off.',
    },
    timeframe: { type: 'string', description: 'Timeframe analysed, "unknown" if not determinable.' },
    asset: { type: ['string', 'null'], description: 'e.g. "BTC/USDT".' },
    buy_sell: {
      type: 'object',
      additionalProperties: false,
      required: ['signal', 'risk', 'confidence', 'entry', 'limit', 'stop_loss', 'based_on', 'reason'],
      properties: {
        signal: { type: 'string', enum: ['buy', 'sell'] },
        risk: {
          type: 'string',
          enum: ['low', 'medium', 'high'],
          description: 'Risk grade from the confluence count: 4+ factors low, 3 medium, fewer high.',
        },
        confidence: {
          type: 'integer',
          description:
            'Honest probability in percent (0-100) that the plan reaches the limit before the stop.',
        },
        entry: { type: 'string' },
        limit: {
          type: 'string',
          description: 'Spot exit price: sell target if buying, buy-back price if selling.',
        },
        stop_loss: { type: 'string' },
        based_on: BASED_ON,
        reason: { type: 'string', description: 'Plain-language reasoning, 2-5 sentences.' },
      },
    },
    long_short: {
      type: 'object',
      additionalProperties: false,
      required: ['signal', 'risk', 'confidence', 'leverage', 'entry', 'stop_loss', 'targets', 'based_on', 'reason'],
      properties: {
        signal: { type: 'string', enum: ['long', 'short'] },
        risk: {
          type: 'string',
          enum: ['low', 'medium', 'high'],
          description: 'Risk grade from the confluence count: 4+ factors low, 3 medium, fewer high.',
        },
        confidence: {
          type: 'integer',
          description:
            'Honest probability in percent (0-100) that the plan reaches TP1 before the stop.',
        },
        leverage: { type: 'string', description: 'Conservative, "X3"-"X10". Use X3 when risk is "high".' },
        entry: { type: 'string' },
        stop_loss: { type: 'string' },
        // Structured outputs reject maxItems and integer minimum/maximum, so the
        // counts and ranges live in the descriptions and in system-prompt rule 11.
        // Verified against the API: minItems(0|1), maxLength, enum, nullable types
        // and descriptions are supported; maxItems and numeric bounds are not.
        targets: {
          type: 'array',
          minItems: 1,
          description: 'EXACTLY four targets, ordered TP1 to TP4.',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['tp', 'price', 'risk_percent', 'risk_note'],
            properties: {
              tp: { type: 'integer', description: 'Target number, 1 to 4.' },
              price: { type: 'string' },
              risk_percent: {
                type: 'integer',
                description: 'Risk carried: 0 for TP1, 20 for TP2, 30 for TP3, at most 50 for TP4.',
              },
              risk_note: { type: 'string', description: 'Why this target carries that much risk.' },
            },
          },
        },
        based_on: BASED_ON,
        reason: { type: 'string' },
      },
    },
    chart_map: CHART_MAP_SCHEMA,
  },
};

async function runSignalAnalysis(userContent, schema = SIGNAL_SCHEMA, label = 'signal', { cheap = false } = {}) {
  const docs = readReferenceDocs();
  if (!docs) {
    const err = new Error(
      'No reference documentation found. Go to the Reference page and upload your trading ' +
        'playbook (.md/.txt/.csv/.json) — the analysis engine reads only from those documents.'
    );
    err.status = 400;
    throw err;
  }
  return callJson({
    system: [
      {
        type: 'text',
        text: buildSystemPrompt(docs),
        cache_control: cacheControl(),
      },
    ],
    messages: [{ role: 'user', content: userContent }],
    schema,
    maxTokens: cheap ? 4000 : 16000,
    label,
    cheap,
  });
}

// ============================================================ NEWS RATING JOB

const NEWS_RATING_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['ratings'],
  properties: {
    ratings: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['index', 'coin', 'sentiment', 'reason'],
        properties: {
          index: { type: 'integer', description: 'Index of the headline in the numbered list.' },
          coin: {
            type: 'string',
            description: 'Ticker in uppercase (BTC, ETH, SOL) or "MARKET" if broad.',
          },
          sentiment: { type: 'string', enum: ['bullish', 'neutral', 'bearish'] },
          reason: { type: 'string', maxLength: 90, description: 'Max 90 characters.' },
        },
      },
    },
  },
};

const NEWS_SYSTEM = `You classify crypto news headlines by their likely SHORT-TERM effect on price
(hours to days). Judge like an experienced trader reading the tape, not like a journalist:
- "bullish" = a trader would expect buying pressure (adoption, inflows, supply shock, positive regulation).
- "bearish" = selling pressure (hacks, enforcement, outflows, unlocks, insolvency, harsh regulation).
- "neutral" = commentary, price recaps, education, minor product news, or genuinely ambiguous.
Attribute each headline to the single most affected coin ticker, or "MARKET" when it is broad.
Keep every reason under 90 characters and concrete.`;

async function rateNews(items) {
  const cache = getNewsRatings();
  const unrated = [];
  items.forEach((item, i) => {
    if (!cache[item.title]) unrated.push({ i, item });
  });

  if (unrated.length && hasUsableApiKey()) {
    const list = unrated.map(({ item }, n) => `${n}. [${item.source}] ${item.title}`).join('\n');
    try {
      const out = await callJson({
        system: [{ type: 'text', text: NEWS_SYSTEM }],
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: `Classify every headline below. Return one rating per headline, using the same index numbers.\n\n${list}`,
              },
            ],
          },
        ],
        schema: NEWS_RATING_SCHEMA,
        maxTokens: 8000,
        label: 'news-rating',
        cheap: true,
      });
      for (const r of out?.ratings || []) {
        const target = unrated[r.index];
        if (!target) continue;
        cache[target.item.title] = {
          title: target.item.title,
          date: target.item.date,
          source: target.item.source,
          coin: String(r.coin || 'MARKET').toUpperCase(),
          sentiment: r.sentiment,
          reason: r.reason,
        };
      }
      putNewsRatings(Object.values(cache));
    } catch (err) {
      if (isAuthError(err)) throw err;
      // classification is best-effort: serve unrated items rather than failing
    }
  }

  const fresh = getNewsRatings();
  const rated = items.map((item) => {
    const r = fresh[item.title];
    return {
      ...item,
      rating: r ? { coin: r.coin, sentiment: r.sentiment, reason: r.reason } : null,
    };
  });

  const byCoin = new Map();
  for (const item of rated) {
    if (!item.rating) continue;
    const coin = item.rating.coin;
    const agg =
      byCoin.get(coin) || { coin, bullish: 0, neutral: 0, bearish: 0, total: 0, latest: null };
    agg[item.rating.sentiment] = (agg[item.rating.sentiment] || 0) + 1;
    agg.total += 1;
    if (!agg.latest || new Date(item.date) > new Date(agg.latest)) agg.latest = item.date;
    byCoin.set(coin, agg);
  }
  const summary = [...byCoin.values()]
    .map((a) => ({ ...a, net: a.bullish - a.bearish }))
    .sort((a, b) => b.total - a.total || Math.abs(b.net) - Math.abs(a.net));

  return { items: rated, summary };
}

// ================================================================ QUICK SIGNAL

const QUICK_TF = {
  type: 'object',
  additionalProperties: false,
  required: ['signal', 'note'],
  properties: {
    signal: { type: 'string', enum: ['long', 'short', 'neutral'] },
    note: { type: 'string', maxLength: 180 },
  },
};

const QUICK_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['timeframes'],
  properties: {
    timeframes: {
      type: 'object',
      additionalProperties: false,
      required: ['1h', '4h', '1w', '1M'],
      properties: { '1h': QUICK_TF, '4h': QUICK_TF, '1w': QUICK_TF, '1M': QUICK_TF },
    },
  },
};

// ================================================================== the plugin

export function analyzeApi() {
  return {
    name: 'nima-analyze-api',
    configureServer(server) {
      // ---------------------------------------------------- POST /api/analyze-coin
      server.middlewares.use('/api/analyze-coin', async (req, res, next) => {
        if (req.method !== 'POST') return next();
        loadDotEnv();
        try {
          const { coinId, name, symbol, timeframe = '4h', force = false } = await readJsonBody(req);
          if (!coinId) return sendJson(res, 400, { error: 'coinId is required' });
          if (!hasUsableApiKey()) return sendJson(res, 401, { error: KEY_HELP });

          const cfg = TF_CONFIG[timeframe];
          if (!cfg) return sendJson(res, 400, { error: `Unsupported timeframe "${timeframe}"` });

          // v2: the payload gained chart_map — never serve v1 cache hits.
          const cacheKey = `signal2:${coinId}:${timeframe}:${referenceFingerprint()}`;
          if (!force) {
            const hit = aiCacheGet(cacheKey, SIGNAL_CACHE_TTL);
            if (hit) return sendJson(res, 200, { ...hit.value, cachedAt: hit.at, cached: true });
          }

          const jobs = [
            getCandles({ symbol, coinId, tf: cfg.primary.tf, limit: cfg.primary.bars }),
            ...cfg.context.map((c) => getCandles({ symbol, coinId, tf: c.tf, limit: c.bars })),
            fetchMarket(coinId),
            fetchFearGreed(),
            fetchDerivatives(symbol),
          ];
          const settled = await Promise.allSettled(jobs);
          const primary = settled[0];
          if (primary.status !== 'fulfilled' || !primary.value?.candles?.length) {
            return sendJson(res, 502, {
              error:
                'Could not load price history for this coin from any exchange or CoinGecko. ' +
                'Wait a minute and try again — if it keeps failing, this asset may not be listed on the venues Nima can reach.',
            });
          }

          const provenance = [{ role: 'PRIMARY', tf: cfg.primary.tf, series: primary.value }];
          const blocks = [
            timeframeBlock(
              `PRIMARY TIMEFRAME — ${
                TF_LABEL[cfg.primary.tf] || cfg.primary.tf
              } (use this for entry, stop and targets)`,
              primary.value.candles,
              { candleLines: 60 }
            ),
          ];
          cfg.context.forEach((c, i) => {
            const r = settled[1 + i];
            if (r.status === 'fulfilled' && r.value?.candles?.length) {
              provenance.push({ role: 'CONTEXT', tf: c.tf, series: r.value });
              blocks.push(
                timeframeBlock(
                  `HIGHER TIMEFRAME — ${TF_LABEL[c.tf] || c.tf} (bias/context only)`,
                  r.value.candles,
                  { candleLines: 30 }
                )
              );
            }
          });

          const market = settled[1 + cfg.context.length];
          const fng = settled[2 + cfg.context.length];
          const deriv = settled[3 + cfg.context.length];

          const label = `${name || coinId} (${(symbol || '').toUpperCase()}/USDT)`;
          const prompt = `Analyse **${label}** for a trade on the ${
            TF_LABEL[cfg.primary.tf] || cfg.primary.tf
          } timeframe using the DATA below.

Set "timeframe" in your answer to "${cfg.primary.tf}" and "asset" to "${(
            symbol || ''
          ).toUpperCase()}/USDT".

Method: establish directional bias from the HIGHER TIMEFRAME block(s) first, then find the setup on the
PRIMARY timeframe. Size stops with ATR so normal noise does not take you out. Score confluence exactly as
the documentation requires, ALWAYS commit to the more probable side, and grade the plan: 4+ agreeing
factors → risk "low", 3 → "medium", fewer → "high" with an honest confidence percentage.
${dataProvenanceBlock(provenance)}${moneyContextBlock(symbol)}
${blocks.join('\n')}
${marketBlock(market.status === 'fulfilled' ? market.value : null)}${sentimentBlock(
            fng.status === 'fulfilled' ? fng.value : null,
            deriv.status === 'fulfilled' ? deriv.value : null
          )}${recentNewsContext(symbol)}

${tradingTimingContext()}`;

          const result = await runSignalAnalysis(
            [{ type: 'text', text: prompt }],
            SIGNAL_SCHEMA,
            'analyze-coin'
          );
          const payload = {
            ...result,
            coin: { id: coinId, name, symbol },
            requestedTimeframe: timeframe,
            data: provenance.map(({ role, tf, series }) => ({
              role,
              tf,
              bars: series.candles.length,
              source: series.source,
              realVolume: series.realVolume,
              unavailable: dataQuality(series, tf).indicators_unavailable,
            })),
          };
          aiCacheSet(cacheKey, payload);
          return sendJson(res, 200, { ...payload, cached: false });
        } catch (err) {
          if (err?.status === 400) return sendJson(res, 400, { error: err.message });
          if (err?.refusal) return sendJson(res, 502, { error: err.message });
          return failure(res, err, 'Analysis failed');
        }
      });

      // --------------------------------------------- POST /api/analyze-coin-stream
      // Same analysis, delivered over SSE: real stage events while the data is
      // fetched, then the model's output streamed so the reasoning appears as it is
      // written instead of after a 60-second blank wait.
      server.middlewares.use('/api/analyze-coin-stream', async (req, res, next) => {
        if (req.method !== 'POST') return next();
        loadDotEnv();

        const send = (event, data) => {
          res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        };

        try {
          const { coinId, name, symbol, timeframe = '4h', force = false } = await readJsonBody(req);

          res.statusCode = 200;
          res.setHeader('content-type', 'text/event-stream; charset=utf-8');
          res.setHeader('cache-control', 'no-cache, no-transform');
          res.setHeader('connection', 'keep-alive');
          res.flushHeaders?.();

          if (!coinId) {
            send('error', { error: 'coinId is required' });
            return res.end();
          }
          if (!hasUsableApiKey()) {
            send('error', { error: KEY_HELP });
            return res.end();
          }
          const cfg = TF_CONFIG[timeframe];
          if (!cfg) {
            send('error', { error: `Unsupported timeframe "${timeframe}"` });
            return res.end();
          }

          // v2: the payload gained chart_map — never serve v1 cache hits.
          const cacheKey = `signal2:${coinId}:${timeframe}:${referenceFingerprint()}`;
          if (!force) {
            const hit = aiCacheGet(cacheKey, SIGNAL_CACHE_TTL);
            if (hit) {
              send('stage', { stage: 'cache', message: 'Cached result found — free and instant' });
              send('done', { ...hit.value, cached: true, cachedAt: hit.at });
              return res.end();
            }
          }

          send('stage', { stage: 'candles', message: `Loading ${cfg.primary.bars} candles plus higher-timeframe context` });
          const settled = await Promise.allSettled([
            getCandles({ symbol, coinId, tf: cfg.primary.tf, limit: cfg.primary.bars }),
            ...cfg.context.map((c) => getCandles({ symbol, coinId, tf: c.tf, limit: c.bars })),
            fetchMarket(coinId),
            fetchFearGreed(),
            fetchDerivatives(symbol),
          ]);
          const primary = settled[0];
          if (primary.status !== 'fulfilled' || !primary.value?.candles?.length) {
            send('error', { error: 'Could not load price history for this coin from any venue.' });
            return res.end();
          }

          const provenance = [{ role: 'PRIMARY', tf: cfg.primary.tf, series: primary.value }];
          const blocks = [
            timeframeBlock(
              `PRIMARY TIMEFRAME — ${TF_LABEL[cfg.primary.tf] || cfg.primary.tf} (use this for entry, stop and targets)`,
              primary.value.candles,
              { candleLines: 60 }
            ),
          ];
          cfg.context.forEach((c, i) => {
            const r = settled[1 + i];
            if (r.status === 'fulfilled' && r.value?.candles?.length) {
              provenance.push({ role: 'CONTEXT', tf: c.tf, series: r.value });
              blocks.push(
                timeframeBlock(`HIGHER TIMEFRAME — ${TF_LABEL[c.tf] || c.tf} (bias/context only)`, r.value.candles, {
                  candleLines: 30,
                })
              );
            }
          });

          send('stage', {
            stage: 'indicators',
            message: `${primary.value.candles.length} bars from ${primary.value.source}`,
            data: provenance.map(({ role, tf, series }) => ({
              role,
              tf,
              bars: series.candles.length,
              source: series.source,
              realVolume: series.realVolume,
              unavailable: dataQuality(series, tf).indicators_unavailable,
            })),
          });

          const market = settled[1 + cfg.context.length];
          const fng = settled[2 + cfg.context.length];
          const deriv = settled[3 + cfg.context.length];
          const docs = readReferenceDocs();
          if (!docs) {
            send('error', { error: 'No reference documentation found — upload your playbook on the Reference page.' });
            return res.end();
          }

          const prompt = `Analyse **${name || coinId} (${(symbol || '').toUpperCase()}/USDT)** for a trade on the ${
            TF_LABEL[cfg.primary.tf] || cfg.primary.tf
          } timeframe using the DATA below.

Set "timeframe" to "${cfg.primary.tf}" and "asset" to "${(symbol || '').toUpperCase()}/USDT".

Method: establish directional bias from the HIGHER TIMEFRAME block(s) first, then find the setup on the
PRIMARY timeframe. Size stops with ATR. Score confluence exactly as the documentation requires, ALWAYS
commit to the more probable side, and grade the plan: 4+ agreeing factors → risk "low", 3 → "medium",
fewer → "high" with an honest confidence percentage.
${dataProvenanceBlock(provenance)}${moneyContextBlock(symbol)}
${blocks.join('\n')}
${marketBlock(market.status === 'fulfilled' ? market.value : null)}${sentimentBlock(
            fng.status === 'fulfilled' ? fng.value : null,
            deriv.status === 'fulfilled' ? deriv.value : null
          )}${recentNewsContext(symbol)}

${tradingTimingContext()}`;

          send('stage', { stage: 'model', message: 'Scoring confluence against your playbook' });

          const anthropic = getClient();
          let text = '';
          let lastSent = 0;

          const startStream = (structured) => {
            const params = {
              model: MODEL,
              max_tokens: 16000,
              system: [{ type: 'text', text: buildSystemPrompt(docs), cache_control: cacheControl() }],
              messages: [
                {
                  role: 'user',
                  content: [
                    { type: 'text', text: prompt },
                    ...(structured
                      ? []
                      : [
                          {
                            type: 'text',
                            text:
                              'Respond with ONLY a single JSON object (no prose, no code fence) matching this ' +
                              'schema:\n' + JSON.stringify(SIGNAL_SCHEMA),
                          },
                        ]),
                  ],
                },
              ],
            };
            if (structured) params.output_config = { format: { type: 'json_schema', schema: SIGNAL_SCHEMA } };
            return anthropic.messages.stream(params);
          };

          const attach = (s) => {
            s.on('text', (delta) => {
              text += delta;
              // Throttle: forward accumulated output a few times a second so the UI
              // can surface fields as they complete.
              const now = Date.now();
              if (now - lastSent > 400) {
                lastSent = now;
                send('partial', { text });
              }
            });
          };

          let stream = startStream(true);
          attach(stream);
          let message;
          try {
            message = await stream.finalMessage();
          } catch (streamErr) {
            if (isAuthError(streamErr)) throw streamErr;
            // Structured output unavailable for this schema/account — fall back to
            // prompt-guided JSON rather than failing the analysis.
            send('stage', { stage: 'model', message: 'Retrying without structured output' });
            text = '';
            stream = startStream(false);
            attach(stream);
            message = await stream.finalMessage();
          }
          recordSpend({ label: 'analyze-coin', model: MODEL, usage: message?.usage });

          if (message?.stop_reason === 'refusal') {
            send('error', { error: 'The model declined to answer this request.' });
            return res.end();
          }

          const result = extractJson(collectText(message) || text);
          const payload = {
            ...result,
            coin: { id: coinId, name, symbol },
            requestedTimeframe: timeframe,
            data: provenance.map(({ role, tf, series }) => ({
              role,
              tf,
              bars: series.candles.length,
              source: series.source,
              realVolume: series.realVolume,
              unavailable: dataQuality(series, tf).indicators_unavailable,
            })),
          };
          aiCacheSet(cacheKey, payload);
          send('done', { ...payload, cached: false });
          return res.end();
        } catch (err) {
          try {
            send('error', { error: errorText(err, 'Analysis failed') });
          } catch {
            /* headers may already be sent */
          }
          return res.end();
        }
      });

      // ---------------------------------------------------------- POST /api/analyze
      server.middlewares.use('/api/analyze', async (req, res, next) => {
        if (req.method !== 'POST') return next();
        loadDotEnv();
        let imageBase64;
        let mediaType;
        try {
          ({ imageBase64, mediaType } = await readJsonBody(req));
        } catch (err) {
          return failure(res, err, 'Could not read the uploaded image');
        }
        if (!imageBase64) return sendJson(res, 400, { error: 'imageBase64 is required' });
        if (!hasUsableApiKey()) return sendJson(res, 401, { error: KEY_HELP });

        // Vision analysis can run for many minutes — answer via heartbeat so
        // neither Node's request timeout nor the browser drops the socket.
        return sendJsonHeartbeat(
          res,
          async () => {
            const fng = await fetchFearGreed().catch(() => null);
            const instruction = `Analyse the attached chart screenshot.

Read the ASSET and the TIMEFRAME directly off the chart (axis labels, symbol box, interval button). If a
timeframe genuinely is not visible, set "timeframe" to "unknown" and say so in "warning".

Work top-down exactly as the documentation says: market structure, then trend, then momentum, then
volatility, then volume, then price action. Score confluence, ALWAYS commit to the more probable side,
and grade the plan (4+ agreeing factors → risk "low", 3 → "medium", fewer → "high" with an honest
confidence percentage). Every level you quote must be readable from the image.
${fng ? `\nCurrent Fear & Greed index: ${fng.value} (${fng.label}).` : ''}${recentNewsContext('')}

${tradingTimingContext()}`;

            return runSignalAnalysis(
              [
                {
                  type: 'image',
                  source: { type: 'base64', media_type: mediaType || 'image/png', data: imageBase64 },
                },
                { type: 'text', text: instruction },
              ],
              SIGNAL_SCHEMA,
              'analyze-image'
            );
          },
          'Analysis failed'
        );
      });

      // ----------------------------------------------------- POST /api/quick-signals
      server.middlewares.use('/api/quick-signals', async (req, res, next) => {
        if (req.method !== 'POST') return next();
        loadDotEnv();
        try {
          const { coinId, name, symbol, force = false } = await readJsonBody(req);
          if (!coinId) return sendJson(res, 400, { error: 'coinId is required' });
          if (!hasUsableApiKey()) return sendJson(res, 401, { error: KEY_HELP });

          // v2: the payload gained a 1h timeframe — never serve v1 cache hits.
          const cacheKey = `quick2:${coinId}`;
          if (!force) {
            const hit = aiCacheGet(cacheKey, SIGNAL_CACHE_TTL);
            if (hit) return sendJson(res, 200, { ...hit.value, cached: true, cachedAt: hit.at });
          }

          const settled = await Promise.allSettled([
            getCandles({ symbol, coinId, tf: '1h', limit: 300 }),
            getCandles({ symbol, coinId, tf: '4h', limit: 300 }),
            getCandles({ symbol, coinId, tf: '1w', limit: 200 }),
            getCandles({ symbol, coinId, tf: '1mo', limit: 60 }),
            fetchFearGreed(),
          ]);
          const [c1h, c4h, c1w, c1mo, fng] = settled;
          if (c4h.status !== 'fulfilled' && c1w.status !== 'fulfilled') {
            return sendJson(res, 502, {
              error: 'No price history came back for this coin. Try again shortly.',
            });
          }

          const blocks = [];
          const provenance = [];
          for (const [label, tf, r] of [
            ['1 HOUR', '1h', c1h],
            ['4 HOUR', '4h', c4h],
            ['WEEKLY', '1w', c1w],
            ['MONTHLY', '1mo', c1mo],
          ]) {
            if (r.status === 'fulfilled' && r.value?.candles?.length) {
              blocks.push(timeframeBlock(label, r.value.candles, { candleLines: 30 }));
              provenance.push({ role: label, tf, series: r.value });
            }
          }

          const prompt = `Give a compact directional read for **${name || coinId} (${(
            symbol || ''
          ).toUpperCase()}/USDT)** on four timeframes: 1h, 4h, 1w and 1M. One signal plus one note (max 90
characters) per timeframe. Use "neutral" whenever the documentation's confluence requirement is not met —
do not force a direction. For the 1h read, judge intraday structure and momentum; if the 1h data block is
missing, return "neutral" with the note "no 1h data".
${dataProvenanceBlock(provenance)}
${blocks.join('\n')}
${sentimentBlock(fng.status === 'fulfilled' ? fng.value : null, null)}
${tradingTimingContext()}`;

          const result = await runSignalAnalysis(
            [{ type: 'text', text: prompt }],
            QUICK_SCHEMA,
            'quick-signals',
            { cheap: true } // compact classification job - runs on the fast model
          );
          const payload = { ...result, coin: { id: coinId, name, symbol } };
          aiCacheSet(cacheKey, payload);
          return sendJson(res, 200, { ...payload, cached: false });
        } catch (err) {
          if (err?.status === 400) return sendJson(res, 400, { error: err.message });
          if (err?.refusal) return sendJson(res, 502, { error: err.message });
          return failure(res, err, 'Quick signal failed');
        }
      });

      // ------------------------------------------------------------ GET /api/sentiment
      server.middlewares.use('/api/sentiment', async (req, res, next) => {
        if (req.method !== 'GET') return next();
        try {
          const url = new URL(req.url, 'http://localhost');
          const symbol = url.searchParams.get('symbol');
          const [fng, deriv] = await Promise.allSettled([
            fetchFearGreed(),
            symbol ? fetchDerivatives(symbol) : Promise.resolve(null),
          ]);
          return sendJson(res, 200, {
            fearGreed: fng.status === 'fulfilled' ? fng.value : null,
            derivatives: deriv.status === 'fulfilled' ? deriv.value : null,
          });
        } catch (err) {
          return failure(res, err, 'Could not load sentiment');
        }
      });

      // ----------------------------------------------------------------- GET /api/news
      server.middlewares.use('/api/news', async (req, res, next) => {
        if (req.method !== 'GET') return next();
        try {
          return sendJson(res, 200, await fetchNews());
        } catch (err) {
          return failure(res, err, 'Could not load news');
        }
      });

      // ---------------------------------------------------------- GET /api/news-rated
      server.middlewares.use('/api/news-rated', async (req, res, next) => {
        if (req.method !== 'GET' && req.method !== 'POST') return next();
        loadDotEnv();
        try {
          const items = await fetchNews();
          const rated = await rateNews(items);
          return sendJson(res, 200, rated);
        } catch (err) {
          return failure(res, err, 'Could not load rated news');
        }
      });
    },
  };
}
