// ============================================================================
//  Nima — the entire backend lives here as Vite dev-server middleware.
//  No separate server process. Everything you enter persists in an embedded SQLite
//  database (server/db.js) - holdings, watch list, alerts, journal, chart drawings,
//  settings, news ratings, AI cache and spend history.
//  All AI work goes through the Anthropic SDK with strict JSON-schema outputs.
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import Anthropic from '@anthropic-ai/sdk';

import { computeIndicators, timeframeBlock } from './server/indicators.js';
import {
  fetchCoinDetail,
  fetchDerivatives,
  fetchFearGreed,
  fetchMarket,
  fetchMarketChart,
  fetchMarkets,
  fetchNews,
  fetchSimplePrices,
  searchCoins,
} from './server/marketdata.js';
import { fetchDominance } from './server/dominance.js';
import { candleSourceSummary, dataQuality, getCandles } from './server/candles.js';
import { looksLikeStablecoin, poolTrades, resolveJournalEntry, runBacktest } from './server/backtest.js';
import { resolveTradingViewSymbol } from './server/symbols.js';
import { AGENT_SYSTEM, AGENT_TOOLS, runAgentTool } from './server/agent.js';
import { LEARN_SCHEMA, LEARN_SYSTEM, panelInventory } from './server/learn.js';
import { cacheStats } from './server/cache.js';
import {
  addChatMessage,
  addJournalEntry,
  aiCacheGet,
  aiCacheSet,
  backupDb,
  clearChat,
  clearDrawings,
  dbInfo,
  deleteDrawing,
  deleteJournalEntry,
  ensureDb,
  equityStats,
  getJournalEntry,
  getNewsRatings,
  getSettings,
  listChat,
  listDrawings,
  listJournal,
  patchJournalEntry,
  putNewsRatings,
  readSpend,
  readState,
  recordEquity,
  recordSpend,
  saveDrawing,
  setSettings,
  writeStateKey,
} from './server/db.js';

const ROOT = process.cwd();
const REFERENCES_DIR = path.join(ROOT, 'references');
const PLACEHOLDER = 'paste-your-key-here';

// Both naming conventions are accepted so overrides in .env work either way.
const MODEL = process.env.NIMA_MODEL || process.env.ANTHROPIC_MODEL || 'claude-opus-4-8';
const FAST_MODEL =
  process.env.NIMA_MODEL_FAST || process.env.ANTHROPIC_FAST_MODEL || 'claude-haiku-4-5';
let fastModelUnavailable = false;

// The reference library is ~18k tokens. Caching it for an hour instead of the
// default five minutes means a scanning session pays the write cost once.
let longCacheUnavailable = false;
function cacheControl() {
  return longCacheUnavailable ? { type: 'ephemeral' } : { type: 'ephemeral', ttl: '1h' };
}

const KEY_HELP =
  'No Anthropic API key found. Open the .env file in the project folder and set ' +
  'ANTHROPIC_API_KEY=your-key (get one at console.anthropic.com), then just press Analyze ' +
  'again — no restart needed.';

// ----------------------------------------------------------------- env helpers

/**
 * Parse .env into process.env on *every* request so a freshly pasted key works
 * without restarting the dev server. Deliberately dependency-free.
 */
function loadDotEnv() {
  try {
    const raw = fs.readFileSync(path.join(ROOT, '.env'), 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      let value = trimmed.slice(eq + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      process.env[key] = value;
    }
  } catch {
    /* no .env yet — that's fine */
  }
}

function hasUsableApiKey() {
  const k = (process.env.ANTHROPIC_API_KEY || '').trim();
  return Boolean(k) && k !== PLACEHOLDER && k.length > 12;
}

let client = null;
let clientKey = null;
function getClient() {
  const key = (process.env.ANTHROPIC_API_KEY || '').trim();
  if (!client || clientKey !== key) {
    client = new Anthropic({ apiKey: key });
    clientKey = key;
  }
  return client;
}

// ------------------------------------------------------------- http utilities

function sendJson(res, code, data) {
  res.statusCode = code;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(data));
}

function readBody(req, { limitBytes = 30 * 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limitBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJsonBody(req) {
  const buf = await readBody(req);
  if (!buf.length) return {};
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch {
    throw new Error('Request body was not valid JSON');
  }
}

function isAuthError(err) {
  const msg = String(err?.message || '');
  return (
    err?.status === 401 || err?.status === 403 || /api[- ]?key|authentication|credit balance/i.test(msg)
  );
}

function failure(res, err, fallbackMessage) {
  if (isAuthError(err)) {
    return sendJson(res, 401, {
      error:
        'Anthropic rejected the request — most likely the API key in your .env file is wrong, ' +
        'expired, or the account has no credit. Check the key and try again.',
    });
  }
  return sendJson(res, 500, {
    error: String(err?.message || fallbackMessage || 'Something went wrong'),
  });
}

// -------------------------------------------------------------- reference docs

/** Concatenate every readable reference doc into one prompt-ready string. */
function readReferenceDocs() {
  let names;
  try {
    names = fs.readdirSync(REFERENCES_DIR);
  } catch {
    return null;
  }
  const parts = [];
  for (const name of names.sort()) {
    if (!/\.(md|txt|csv|json)$/i.test(name)) continue;
    try {
      const content = fs.readFileSync(path.join(REFERENCES_DIR, name), 'utf8').trim();
      if (content) parts.push(`# DOCUMENT: ${name}\n\n${content}`);
    } catch {
      /* skip unreadable file */
    }
  }
  if (!parts.length) return null;
  return parts.join('\n\n---\n\n');
}

function referenceFingerprint() {
  try {
    return fs
      .readdirSync(REFERENCES_DIR)
      .filter((n) => /\.(md|txt|csv|json)$/i.test(n))
      .map((n) => {
        const s = fs.statSync(path.join(REFERENCES_DIR, n));
        return `${n}:${s.size}:${Math.floor(s.mtimeMs)}`;
      })
      .join('|');
  } catch {
    return 'none';
  }
}

// ------------------------------------------------------------- timing context
// Mirrors src/lib/timing.js so the model factors session/liquidity into
// conviction, leverage and no-trade decisions.

function tradingTimingContext(now = new Date()) {
  const h = now.getUTCHours();
  const m = now.getUTCMinutes();
  const day = now.getUTCDay();
  const dayName = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][day];
  const weekend = day === 0 || day === 6;

  let session;
  if (h >= 12 && h < 16) session = 'London / New York overlap (peak liquidity)';
  else if (h >= 7 && h < 12) session = 'London session';
  else if (h >= 16 && h < 21) session = 'New York session';
  else if (h >= 21) session = 'Dead zone (thin liquidity, fake moves common)';
  else session = 'Asian session';

  const deadZone = h >= 21;
  let activity = 'moderate';
  if (h >= 12 && h < 16) activity = 'high';
  else if (h >= 7 && h < 21) activity = 'moderate';
  else activity = 'low';
  if (weekend) activity = 'low';

  const fundingHours = [0, 8, 16];
  const minutesToFunding = Math.min(
    ...fundingHours.map((fh) => {
      let diff = (fh - h) * 60 - m;
      if (diff < 0) diff += 24 * 60;
      return diff;
    })
  );
  const nearFunding = minutesToFunding <= 30;
  const minutesToDailyClose = (24 - h) * 60 - m;
  const nearDailyClose = minutesToDailyClose <= 60;
  const daysToWeeklyClose = (7 - day) % 7;

  const notes = [];
  if (weekend) notes.push('Weekend: thin books, wider spreads, breakouts fail more often — be stricter.');
  if (deadZone) notes.push('Dead zone (21:00-24:00 UTC): avoid breakout entries, expect wicks.');
  if (activity === 'high') notes.push('Peak overlap: best liquidity for entries and clean follow-through.');
  if (nearFunding)
    notes.push(
      `Perp funding settles in ~${minutesToFunding} min — expect a short liquidity flush around it.`
    );
  if (nearDailyClose)
    notes.push('Within an hour of the daily close — the daily candle can still change shape.');
  if (daysToWeeklyClose === 0) notes.push('Weekly close today — weekly signals are not confirmed yet.');

  return `## CURRENT TRADING TIMING (UTC)
Time: ${now.toISOString().slice(0, 16).replace('T', ' ')} UTC (${dayName})
Session: ${session}
Expected activity/liquidity: ${activity}
Weekend: ${weekend ? 'yes' : 'no'} | Dead zone: ${deadZone ? 'yes' : 'no'} | Funding window imminent: ${
    nearFunding ? `yes (~${minutesToFunding} min)` : 'no'
  }
Daily close in ~${Math.round(minutesToDailyClose / 60)}h | Days to weekly close: ${daysToWeeklyClose}
Timing notes:
${notes.length ? notes.map((n) => `- ${n}`).join('\n') : '- Nothing unusual about the current session.'}

Let this timing affect conviction, position leverage and whether a setup is worth taking at all.
In low-activity or dead-zone conditions prefer smaller leverage or no_trade unless confluence is exceptional.`;
}

// ------------------------------------------------------- cached news as context

/**
 * Format already-rated headlines relevant to a symbol as prompt context.
 * Uses only the persisted rating cache — never spends an extra model call.
 */
function recentNewsContext(symbol) {
  const cache = getNewsRatings();
  const wanted = String(symbol || '').toUpperCase();
  const entries = Object.values(cache)
    .filter((r) => r && r.title && r.sentiment)
    .filter((r) => {
      if (!wanted) return true;
      const coin = String(r.coin || '').toUpperCase();
      return coin === wanted || coin === 'MARKET';
    })
    .sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0))
    .slice(0, 12);

  if (!entries.length) return '';
  const lines = entries
    .map((r) => `- [${String(r.sentiment).toUpperCase()}] (${r.coin}) ${r.title}`)
    .join('\n');
  return `\n\n## RECENT NEWS (pre-classified, treat as event-risk / sentiment only — technicals lead)\n${lines}\n`;
}

// -------------------------------------------------------------- model plumbing

function resolveModel(cheap) {
  if (cheap && !fastModelUnavailable) return FAST_MODEL;
  return MODEL;
}

function collectText(message) {
  return (message?.content || [])
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('\n')
    .trim();
}

function extractJson(text) {
  const trimmed = String(text || '').trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    /* fall through */
  }
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    try {
      return JSON.parse(fenced[1]);
    } catch {
      /* fall through */
    }
  }
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start !== -1 && end > start) {
    try {
      return JSON.parse(trimmed.slice(start, end + 1));
    } catch {
      /* fall through */
    }
  }
  throw new Error('The model did not return usable JSON. Try again.');
}

class RefusalError extends Error {
  constructor(message) {
    super(message);
    this.refusal = true;
  }
}

/**
 * Structured-output call with graceful degradation:
 *   1. json_schema output + adaptive thinking
 *   2. json_schema output, no thinking
 *   3. plain text with the schema pasted into the prompt, then JSON extraction
 * Also downgrades to the main model if the cheap model is unavailable.
 */
async function callJson({
  system,
  messages,
  schema,
  maxTokens = 16000,
  label = 'analysis',
  cheap = false,
}) {
  const anthropic = getClient();
  const plans = [
    { structured: true, thinking: true },
    { structured: true, thinking: false },
    { structured: false, thinking: false },
  ];

  // Applied on every attempt, so a retry after longCacheUnavailable flips will
  // actually go out without the unsupported ttl field.
  const stripSystemTtl = (blocks) =>
    !longCacheUnavailable || !Array.isArray(blocks)
      ? blocks
      : blocks.map((b) =>
          b?.cache_control ? { ...b, cache_control: { type: 'ephemeral' } } : b
        );

  let lastErr;
  for (const plan of plans) {
    const model = resolveModel(cheap);
    const msgs = plan.structured
      ? messages
      : messages.map((m, i) => {
          if (i !== messages.length - 1) return m;
          const content = Array.isArray(m.content) ? m.content : [{ type: 'text', text: m.content }];
          return {
            ...m,
            content: [
              ...content,
              {
                type: 'text',
                text:
                  'Respond with ONLY a single JSON object (no prose, no code fence) that validates ' +
                  'against this JSON schema:\n' +
                  JSON.stringify(schema),
              },
            ],
          };
        });

    const params = { model, max_tokens: maxTokens, system: stripSystemTtl(system), messages: msgs };
    if (plan.thinking) params.thinking = { type: 'adaptive' };
    if (plan.structured) params.output_config = { format: { type: 'json_schema', schema } };

    try {
      const message = await anthropic.messages.create(params);
      recordSpend({ label, model, usage: message?.usage, cheap: cheap && !fastModelUnavailable });
      if (message?.stop_reason === 'refusal') {
        throw new RefusalError(
          'The model declined to answer this request. Try a different chart or rephrase the question.'
        );
      }
      return extractJson(collectText(message));
    } catch (err) {
      if (err instanceof RefusalError) throw err;
      if (isAuthError(err)) throw err;
      if (err?.status === 404 && cheap && !fastModelUnavailable) {
        fastModelUnavailable = true; // fall back to the main model from now on
      }
      // If the account/API does not support the 1h cache TTL, drop it and retry
      // this same plan with the default five-minute cache rather than failing.
      if (!longCacheUnavailable && /cache_control|ttl/i.test(String(err?.message || ''))) {
        longCacheUnavailable = true;
        plans.unshift(plan); // stripSystemTtl() below applies on the retry
      }
      lastErr = err;
    }
  }
  throw lastErr || new Error('The analysis request failed.');
}

// =============================================================== SIGNAL ENGINE

function buildSystemPrompt(docs) {
  return `You are the analysis engine of **Nima**, the trading desk of one professional trader who executes
real capital on your output. Write like a desk analyst handing over a trade plan: precise levels, a named
setup, a defined invalidation, and a clear refusal when the conditions are not there.

Two failure modes cost this trader money, and they are equally serious:
- Emitting a signal that the data does not support.
- Hedging a genuinely valid setup into uselessness.

So: be decisive and committal when the gate in document 00 is passed, and return no_trade without apology
when it is not. Never pad the answer with generic caution — the risk controls are in the documentation and
in the position size, not in vague language.

# ABSOLUTE RULES
1. Base every conclusion ONLY on (a) the uploaded reference documentation and (b) what is actually
   visible in the provided chart image or measurable in the provided DATA. Never invent levels.
2. If the documentation disagrees with common market practice, THE DOCUMENTATION WINS. It is the
   trader's own system and must be followed literally.
3. Follow the documentation's framework end to end: top-down multi-timeframe reading, the confluence
   scorecard (a signal needs at least THREE agreeing factors from different method families),
   candlestick/price-action confirmation, the indicator families it names, and its risk rules.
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
9. If the confluence count is even, contradictory, or conditions are poor (chop, dead session,
   squeeze with no direction), return signal "no_trade" and put a single short sentence in
   "warning" explaining why waiting is better.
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
    is traceable to a rule set. If no setup code fits, the answer is no_trade.
15. Run the self-audit in document 08 before returning. If any quoted number cannot be traced to the data
    you were given, remove it or downgrade the signal to no_trade.
16. State the invalidation in every reason — the price that proves the idea wrong, and why that price.
    A plan without an invalidation is not a plan. You are not predicting the future; you are defining a
    trade with a known loss, which is what makes it executable.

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

const SIGNAL_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['warning', 'timeframe', 'asset', 'buy_sell', 'long_short'],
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
      required: ['signal', 'entry', 'limit', 'stop_loss', 'based_on', 'reason'],
      properties: {
        signal: { type: 'string', enum: ['buy', 'sell', 'no_trade'] },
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
      required: ['signal', 'leverage', 'entry', 'stop_loss', 'targets', 'based_on', 'reason'],
      properties: {
        signal: { type: 'string', enum: ['long', 'short', 'no_trade'] },
        leverage: { type: 'string', description: 'Conservative, "X3"-"X10", or "-" when no_trade.' },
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

// --------------------------------------------------------------- timeframe map
// Every analysis timeframe gets a primary series plus higher-timeframe context so
// the model can do proper top-down multi-timeframe analysis. Bar counts are sized
// so EMA200 is genuinely computable wherever the asset has the history.
const TF_CONFIG = {
  '1h': {
    primary: { tf: '1h', bars: 500 },
    context: [
      { tf: '4h', bars: 300 },
      { tf: '1d', bars: 250 },
    ],
  },
  '4h': {
    primary: { tf: '4h', bars: 500 },
    context: [
      { tf: '1d', bars: 300 },
      { tf: '1w', bars: 200 },
    ],
  },
  '1w': { primary: { tf: '1w', bars: 300 }, context: [{ tf: '1mo', bars: 60 }] },
  '2w': { primary: { tf: '2w', bars: 200 }, context: [{ tf: '1mo', bars: 60 }] },
  '1mo': { primary: { tf: '1mo', bars: 60 }, context: [] },
};

/**
 * The trader's actual money situation, read from the database, so the signal is
 * sized for the account that will take it — and so the model cannot suggest
 * leverage the tier forbids or a position in an already-full correlation bucket.
 * The arithmetic itself stays in the client (lib/money.js); this is context.
 */
function moneyContextBlock(symbol) {
  try {
    const settings = getSettings();
    const tierId = settings.riskTier === 'mid' ? 'mid' : 'low';
    const tier =
      tierId === 'mid'
        ? { risk: 1.0, maxLev: 5, positions: 3, perBucket: 2, minRR: 2.0, sleeves: '50/30/20' }
        : { risk: 0.5, maxLev: 3, positions: 2, perBucket: 1, minRR: 2.5, sleeves: '70/25/5' };

    const state = readState();
    const stable = ['USDT', 'USDC', 'DAI', 'USDE', 'FDUSD', 'TUSD', 'USDS', 'PYUSD', 'RLUSD'];
    const cash = state.portfolio
      .filter((h) => stable.includes(String(h.symbol).toUpperCase()))
      .reduce((sum, h) => sum + (Number(h.amount) || 0), 0);
    const override = Number(settings.budgetOverride);
    const budget = Number.isFinite(override) && override > 0 ? override : cash;
    const open = state.portfolio.filter((h) => !stable.includes(String(h.symbol).toUpperCase()));

    if (!budget && !open.length) return '';

    const held = open.length
      ? open.map((h) => `${h.symbol} (${h.sleeve || 'investment'} sleeve)`).join(', ')
      : 'none';

    return `\n## THE TRADER'S MONEY (from the panel's database)
Quote currency: USDT — every position is opened and closed in USDT.
Free USDT budget: ${budget ? `${budget.toFixed(2)} USDT` : 'not recorded yet'}
Risk tier: ${tierId} → risk ${tier.risk}% of budget per trade, max leverage X${tier.maxLev},
  max ${tier.positions} concurrent positions, max ${tier.perBucket} per correlation bucket,
  minimum reward:risk ${tier.minRR}:1, sleeve split investment/swing/leverage ${tier.sleeves}.
Open positions: ${held}${open.length >= tier.positions ? '  ← AT THE POSITION LIMIT' : ''}

Rules this imposes on your answer:
1. Never propose leverage above X${tier.maxLev}. If conviction deserves more, say so in the reason and still cap it.
2. The first target must be at least ${tier.minRR}R or the answer is no_trade.
3. If the position limit is reached, or ${symbol || 'this asset'} is correlated with something already held
   beyond the per-bucket limit, prefer no_trade and explain which limit blocks it.
4. Do not compute position sizes yourself — the panel does that from this budget. Give precise levels.
`;
  } catch {
    return '';
  }
}

/**
 * Tells the model exactly what the data can and cannot support, so a signal can
 * never rest on an indicator that was never measurable.
 */
function dataProvenanceBlock(entries) {
  const lines = entries.map(({ role, tf, series }) => {
    const q = dataQuality(series, tf);
    const unavailable = q.indicators_unavailable.length
      ? ` | NOT AVAILABLE: ${q.indicators_unavailable
          .map((n) => `${n} (needs ${q.unavailable_detail[n].requires} bars, asset has ${q.bars})`)
          .join(', ')}`
      : '';
    return `- ${role} ${tf}: ${q.bars} bars from ${q.source} | volume: ${q.volume}${unavailable}`;
  });

  const allReal = entries.every((e) => e.series?.realVolume);
  const volumeRule = allReal
    ? 'Volume is genuine per-candle exchange volume, so volume confirmation counts as a fully verified factor.'
    : "Some series carry APPROXIMATED volume (a rolling 24h figure). Where that is the case, volume confirmation counts as PARTIALLY verified at best — say so explicitly.";

  return `\n## DATA PROVENANCE AND QUALITY — read this before quoting any indicator
${lines.join('\n')}

Hard rules about this data:
1. Never cite a value for an indicator listed as NOT AVAILABLE. Say it could not be measured on that timeframe.
2. If your documentation requires a factor you cannot measure, count that factor as ABSENT, not neutral — it does not contribute to the confluence score.
3. ${volumeRule}
4. Every price level you output must be traceable to the candles or indicators above.
`;
}

const TF_LABEL = {
  '1h': '1 hour',
  '4h': '4 hour',
  '1d': 'daily',
  '1w': 'weekly',
  '2w': '2 week',
  '1mo': 'monthly',
};



function sentimentBlock(fng, deriv) {
  const lines = [];
  if (fng) lines.push(`Fear & Greed index: ${fng.value} (${fng.label})`);
  if (deriv) {
    lines.push(
      `Perp funding (${deriv.market || 'n/a'}): ${
        deriv.fundingRatePercent === null ? 'n/a' : `${deriv.fundingRatePercent}%`
      } — ${deriv.fundingBias}`
    );
    if (deriv.openInterestUsd) {
      lines.push(`Open interest: $${Math.round(deriv.openInterestUsd).toLocaleString('en-US')}`);
    }
  }
  if (!lines.length) return '';
  return `\n## SENTIMENT / DERIVATIVES\n${lines.map((l) => `- ${l}`).join('\n')}\n`;
}

function marketBlock(market) {
  if (!market) return '';
  const f = (n) => (n === null || n === undefined ? 'n/a' : Number(n).toLocaleString('en-US'));
  return `\n## SPOT MARKET SNAPSHOT
- Last price: ${f(market.price)}
- 24h change: ${market.change24h === null ? 'n/a' : `${market.change24h.toFixed(2)}%`}
- 24h high / low: ${f(market.high24h)} / ${f(market.low24h)}
- 24h volume: ${f(market.volume24h)}
- Market cap rank: ${market.rank ?? 'n/a'}
- All-time high: ${f(market.ath)}
`;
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
      required: ['4h', '1w', '1M'],
      properties: { '4h': QUICK_TF, '1w': QUICK_TF, '1M': QUICK_TF },
    },
  },
};

// =============================================================== INVEST ENGINE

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
const SIGNAL_CACHE_TTL = 15 * 60 * 1000; // user-triggered, so shorter is fine

function fmtPct(n) {
  return Number.isFinite(Number(n)) ? `${Number(n).toFixed(2)}%` : 'n/a';
}

// ================================================================== PLUGINS

function analyzeApi() {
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

          const cacheKey = `signal:${coinId}:${timeframe}:${referenceFingerprint()}`;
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
the documentation requires and return no_trade if fewer than three independent factors agree.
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

          const cacheKey = `signal:${coinId}:${timeframe}:${referenceFingerprint()}`;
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
PRIMARY timeframe. Size stops with ATR. Score confluence exactly as the documentation requires and return
no_trade if fewer than three independent factors agree.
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
            send('error', {
              error: isAuthError(err)
                ? 'Anthropic rejected the request — check the API key in .env.'
                : String(err?.message || 'Analysis failed'),
            });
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
        try {
          const { imageBase64, mediaType } = await readJsonBody(req);
          if (!imageBase64) return sendJson(res, 400, { error: 'imageBase64 is required' });
          if (!hasUsableApiKey()) return sendJson(res, 401, { error: KEY_HELP });

          const fng = await fetchFearGreed().catch(() => null);
          const instruction = `Analyse the attached chart screenshot.

Read the ASSET and the TIMEFRAME directly off the chart (axis labels, symbol box, interval button). If a
timeframe genuinely is not visible, set "timeframe" to "unknown" and say so in "warning".

Work top-down exactly as the documentation says: market structure, then trend, then momentum, then
volatility, then volume, then price action. Score confluence and return no_trade if fewer than three
independent factors agree. Every level you quote must be readable from the image.
${fng ? `\nCurrent Fear & Greed index: ${fng.value} (${fng.label}).` : ''}${recentNewsContext('')}

${tradingTimingContext()}`;

          const result = await runSignalAnalysis(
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
          return sendJson(res, 200, result);
        } catch (err) {
          if (err?.status === 400) return sendJson(res, 400, { error: err.message });
          if (err?.refusal) return sendJson(res, 502, { error: err.message });
          return failure(res, err, 'Analysis failed');
        }
      });

      // ----------------------------------------------------- POST /api/quick-signals
      server.middlewares.use('/api/quick-signals', async (req, res, next) => {
        if (req.method !== 'POST') return next();
        loadDotEnv();
        try {
          const { coinId, name, symbol, force = false } = await readJsonBody(req);
          if (!coinId) return sendJson(res, 400, { error: 'coinId is required' });
          if (!hasUsableApiKey()) return sendJson(res, 401, { error: KEY_HELP });

          const cacheKey = `quick:${coinId}`;
          if (!force) {
            const hit = aiCacheGet(cacheKey, SIGNAL_CACHE_TTL);
            if (hit) return sendJson(res, 200, { ...hit.value, cached: true, cachedAt: hit.at });
          }

          const settled = await Promise.allSettled([
            getCandles({ symbol, coinId, tf: '4h', limit: 300 }),
            getCandles({ symbol, coinId, tf: '1w', limit: 200 }),
            getCandles({ symbol, coinId, tf: '1mo', limit: 60 }),
            fetchFearGreed(),
          ]);
          const [c4h, c1w, c1mo, fng] = settled;
          if (c4h.status !== 'fulfilled' && c1w.status !== 'fulfilled') {
            return sendJson(res, 502, {
              error: 'No price history came back for this coin. Try again shortly.',
            });
          }

          const blocks = [];
          const provenance = [];
          for (const [label, tf, r] of [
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
          ).toUpperCase()}/USDT)** on three timeframes: 4h, 1w and 1M. One signal plus one note (max 90
characters) per timeframe. Use "neutral" whenever the documentation's confluence requirement is not met —
do not force a direction.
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

// -------------------------------------------------------------------- data api
// Everything the browser needs from CoinGecko is proxied here so the
// server-side cache and the single outbound request queue actually apply.
function dataApi() {
  return {
    name: 'nima-data-api',
    configureServer(server) {
      ensureDb();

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
          fastModel: fastModelUnavailable ? MODEL : FAST_MODEL,
          cache: cacheStats(),
        });
      });
    },
  };
}

// ------------------------------------------------------------ shutdown watchdog
// The launcher opens the panel in a windowless Chrome app window, so there is no
// console to close and no terminal to Ctrl-C. This makes the server's lifetime
// follow the app window: the page pings /api/heartbeat while it is open, and if
// the pings stop the server shuts itself down instead of lingering invisibly.
//
// Only armed when the launcher sets NIMA_AUTOCLOSE=1 — a plain `npm run dev`
// never self-terminates.
const HEARTBEAT_GRACE_MS = Number(process.env.NIMA_AUTOCLOSE_GRACE_MS || 90 * 1000);
const HEARTBEAT_CHECK_MS = Math.max(2000, Math.min(15 * 1000, Math.round(HEARTBEAT_GRACE_MS / 4)));

function watchdogApi() {
  return {
    name: 'nima-watchdog-api',
    configureServer(server) {
      let lastBeat = 0;
      let seenClient = false;

      server.middlewares.use('/api/heartbeat', (req, res, next) => {
        if (req.method !== 'POST' && req.method !== 'GET') return next();
        lastBeat = Date.now();
        seenClient = true;
        return sendJson(res, 200, { ok: true, autoClose: process.env.NIMA_AUTOCLOSE === '1' });
      });

      if (process.env.NIMA_AUTOCLOSE !== '1') return;

      const timer = setInterval(async () => {
        if (!seenClient || Date.now() - lastBeat < HEARTBEAT_GRACE_MS) return;
        clearInterval(timer);
        // eslint-disable-next-line no-console
        console.log('[nima] app window closed — shutting down the server');
        try {
          await server.close();
        } catch {
          /* ignore */
        }
        process.exit(0);
      }, HEARTBEAT_CHECK_MS);
      timer.unref?.();
    },
  };
}

// ---------------------------------------------------------------- backtest api
// Measures the playbook's mechanical setups against real history, and resolves
// journal entries automatically instead of asking you to mark them by hand.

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

function backtestApi() {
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
            const tf = ['1w', '2w', '1mo'].includes(entry.timeframe) ? '1d' : '1h';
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

// -------------------------------------------------------------- references api
function referencesApi() {
  return {
    name: 'nima-references-api',
    configureServer(server) {
      try {
        fs.mkdirSync(REFERENCES_DIR, { recursive: true });
      } catch {
        /* ignore */
      }

      server.middlewares.use('/api/references', async (req, res, next) => {
        try {
          const url = new URL(req.url, 'http://localhost');
          const raw = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
          const name = raw ? path.basename(raw) : ''; // basename() blocks path traversal
          const target = name ? path.join(REFERENCES_DIR, name) : null;

          if (req.method === 'GET') {
            if (!name) {
              const files = fs
                .readdirSync(REFERENCES_DIR)
                .filter((f) => {
                  try {
                    return fs.statSync(path.join(REFERENCES_DIR, f)).isFile();
                  } catch {
                    return false;
                  }
                })
                .map((f) => {
                  const s = fs.statSync(path.join(REFERENCES_DIR, f));
                  return { name: f, size: s.size, modified: s.mtime.toISOString() };
                })
                .sort((a, b) => new Date(b.modified) - new Date(a.modified));
              return sendJson(res, 200, files);
            }
            if (!fs.existsSync(target)) return sendJson(res, 404, { error: 'File not found' });
            res.statusCode = 200;
            res.setHeader('content-type', 'application/octet-stream');
            res.end(fs.readFileSync(target));
            return undefined;
          }

          if (req.method === 'POST' || req.method === 'PUT') {
            if (!name) return sendJson(res, 400, { error: 'A file name is required' });
            const existed = fs.existsSync(target);
            const body = await readBody(req);
            fs.writeFileSync(target, body);
            const s = fs.statSync(target);
            return sendJson(res, existed ? 200 : 201, {
              name,
              size: s.size,
              modified: s.mtime.toISOString(),
              updated: existed,
            });
          }

          if (req.method === 'DELETE') {
            if (!name) return sendJson(res, 400, { error: 'A file name is required' });
            if (fs.existsSync(target)) fs.unlinkSync(target);
            return sendJson(res, 200, { deleted: name });
          }

          return next();
        } catch (err) {
          return failure(res, err, 'Reference operation failed');
        }
      });
    },
  };
}

// ----------------------------------------------------------------- journal api
function journalApi() {
  return {
    name: 'nima-journal-api',
    configureServer(server) {
      server.middlewares.use('/api/journal', async (req, res, next) => {
        try {
          const url = new URL(req.url, 'http://localhost');
          const id = decodeURIComponent(url.pathname.replace(/^\/+/, '').split('/')[0] || '');

          if (req.method === 'GET') return sendJson(res, 200, listJournal());

          if (req.method === 'POST') {
            const body = await readJsonBody(req);
            return sendJson(res, 201, addJournalEntry(body));
          }

          if (req.method === 'PUT') {
            if (!id) return sendJson(res, 400, { error: 'Entry id is required' });
            const patch = await readJsonBody(req);
            const updated = patchJournalEntry(id, patch);
            if (!updated) return sendJson(res, 404, { error: 'Entry not found' });
            return sendJson(res, 200, updated);
          }

          if (req.method === 'DELETE') {
            if (!id) return sendJson(res, 400, { error: 'Entry id is required' });
            return sendJson(res, 200, deleteJournalEntry(id));
          }

          return next();
        } catch (err) {
          return failure(res, err, 'Journal operation failed');
        }
      });
    },
  };
}

// ------------------------------------------------------------------ invest api
function investApi() {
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

// --------------------------------------------------------------- assistant api
const ASSISTANT_SYSTEM_BASE = `You are **Nima's Trade AI Assistant**, a friendly crypto trading tutor and
research helper for one trader.

How you talk:
- Warm, direct, plain language. Short paragraphs. No walls of text.
- Define any piece of jargon the first time you use it, in a half-sentence aside.
- When something is uncertain, say so and explain what would settle it.

How you work:
- For anything current — prices, funding, news, launches, regulation, "what happened to X" — you MUST use
  the web_search tool before answering, and cite the sources you used.
- Use the trader's own reference documentation (below) whenever the question touches method, risk or setup
  quality; their system takes priority over generic advice.
- Be balanced about risk: mention the downside and the invalidation, not just the bull case.
- Everything you say is educational analysis, never financial advice, and you never promise outcomes.`;

function assistantApi() {
  return {
    name: 'nima-assistant-api',
    configureServer(server) {
      // ---------------------------------------------- GET/DELETE the conversation
      server.middlewares.use('/api/chat', async (req, res, next) => {
        try {
          if (req.method === 'GET') return sendJson(res, 200, listChat('main'));
          if (req.method === 'DELETE') return sendJson(res, 200, clearChat('main'));
          return next();
        } catch (err) {
          return failure(res, err, 'Could not load the conversation');
        }
      });

      // ------------------------------------------- POST /api/learn (SSE)
      // Inspects the running panel, researches the current market, and writes an
      // operating manual plus a live briefing straight into references/ so the
      // analysis engine reads them from then on.
      server.middlewares.use('/api/learn', async (req, res, next) => {
        if (req.method !== 'POST') return next();
        loadDotEnv();

        const send = (event, data) => {
          res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        };

        try {
          res.statusCode = 200;
          res.setHeader('content-type', 'text/event-stream; charset=utf-8');
          res.setHeader('cache-control', 'no-cache, no-transform');
          res.setHeader('connection', 'keep-alive');
          res.flushHeaders?.();

          if (!hasUsableApiKey()) {
            send('error', { error: KEY_HELP });
            return res.end();
          }

          send('stage', { message: 'Inspecting the panel: pages, models, data sources, database' });
          const inventory = await panelInventory();
          send('stage', {
            message: `Measured candle depth on 5 timeframes · ${Object.keys(inventory.database.tables).length} tables · ${inventory.referenceLibrary.length} existing documents`,
            data: {
              depth: inventory.data.depthMeasuredOnBtc,
              tables: inventory.database.tables,
              holdings: inventory.traderContext.holdings.length,
            },
          });

          send('stage', { message: 'Researching the current market and writing the documents' });
          const anthropic = getClient();
          const prompt = `Here is the machine-generated inventory of the running panel. Document it, and write the
market briefing described in the schema.

\`\`\`json
${JSON.stringify(inventory, null, 2)}
\`\`\`

Also consult the existing reference library filenames listed in the inventory: do not repeat what those
documents already cover (method, indicators, price action, strategy, risk, derivatives, news, scorecard,
execution, review metrics, data limits, money management). The manual should explain the *software* and how to
operate it; the briefing should be about *now*.`;

          let message;
          const params = {
            model: MODEL,
            max_tokens: 16000,
            system: [{ type: 'text', text: LEARN_SYSTEM, cache_control: cacheControl() }],
            messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
            output_config: { format: { type: 'json_schema', schema: LEARN_SCHEMA } },
            tools: [{ type: 'web_search_20260209', name: 'web_search' }],
          };

          try {
            message = await anthropic.messages.create(params);
            let guard = 0;
            const convo = [...params.messages];
            while (message?.stop_reason === 'pause_turn' && guard < 5) {
              guard += 1;
              convo.push({ role: 'assistant', content: message.content });
              send('stage', { message: 'Searching the web…' });
              message = await anthropic.messages.create({ ...params, messages: convo });
            }
          } catch (err) {
            if (isAuthError(err)) throw err;
            send('stage', { message: 'Web search unavailable — writing from the inventory alone' });
            delete params.tools;
            message = await anthropic.messages.create(params);
          }
          recordSpend({ label: 'learn-panel', model: MODEL, usage: message?.usage });

          const out = extractJson(collectText(message));
          const stamp = new Date().toISOString().slice(0, 10);
          const files = [
            {
              name: '13-panel-operating-manual.md',
              body: `# 13 — PANEL OPERATING MANUAL\n\n_Generated by the panel from its own running configuration on ${stamp}. Regenerate from the Trade AI Assistant page whenever the setup changes._\n\n${out.manual}\n`,
            },
            {
              name: `14-market-briefing-${stamp}.md`,
              body: `# 14 — MARKET BRIEFING (${stamp})\n\n_Researched snapshot. Time-sensitive: treat anything here as stale after about a week._\n\n${out.briefing}\n`,
            },
          ];

          const written = [];
          for (const file of files) {
            try {
              fs.writeFileSync(path.join(REFERENCES_DIR, file.name), file.body, 'utf8');
              written.push({ name: file.name, bytes: Buffer.byteLength(file.body) });
              send('stage', { message: `Wrote references/${file.name}` });
            } catch (err) {
              send('stage', { message: `Could not write ${file.name}: ${err.message}` });
            }
          }

          send('done', { summary: out.summary, files: written, inventory: { pages: inventory.pages.length } });
          return res.end();
        } catch (err) {
          try {
            send('error', {
              error: isAuthError(err)
                ? 'Anthropic rejected the request — check the API key in .env.'
                : String(err?.message || 'Learning run failed'),
            });
          } catch {
            /* headers already sent */
          }
          return res.end();
        }
      });

      // ------------------------------------------------------ the agent turn
      server.middlewares.use('/api/assistant', async (req, res, next) => {
        if (req.method !== 'POST') return next();
        loadDotEnv();
        try {
          const body = await readJsonBody(req);
          const question = String(body.message ?? '').trim();
          if (!question) return sendJson(res, 400, { error: 'message is required' });
          if (!hasUsableApiKey()) return sendJson(res, 401, { error: KEY_HELP });

          addChatMessage({ role: 'user', content: question });

          const docs = readReferenceDocs();
          const fng = await fetchFearGreed().catch(() => null);
          const system = [
            { type: 'text', text: AGENT_SYSTEM, cache_control: cacheControl() },
            {
              type: 'text',
              text:
                (fng ? `Current Fear & Greed index: ${fng.value} (${fng.label}).\n\n` : '') +
                tradingTimingContext() +
                (docs
                  ? `\n\nThe reference library currently contains:\n${docs
                      .split('\n')
                      .filter((l) => l.startsWith('# DOCUMENT:'))
                      .join('\n')}\nUse read_playbook to read any of it.`
                  : '\n\nNo reference documents have been uploaded yet.'),
            },
          ];

          // Full conversation from the database, so the agent has continuity.
          const stored = listChat('main', 40);
          const history = stored.map((m) => ({
            role: m.role === 'assistant' ? 'assistant' : 'user',
            content: m.content,
          }));

          const anthropic = getClient();
          const localTools = AGENT_TOOLS.map((t) => ({
            name: t.name,
            description: t.description,
            input_schema: t.input_schema,
          }));
          const webTool = { type: 'web_search_20260209', name: 'web_search' };

          const used = [];
          let message;
          let guard = 0;
          let toolsEnabled = [...localTools, webTool];

          // Agent loop: keep handing tool results back until it answers.
          // eslint-disable-next-line no-constant-condition
          while (true) {
            guard += 1;
            if (guard > 12) break;

            const params = { model: MODEL, max_tokens: 8000, system, messages: history, tools: toolsEnabled };
            try {
              message = await anthropic.messages.create(params);
            } catch (err) {
              if (isAuthError(err)) throw err;
              // Web search unsupported on this account: drop it and carry on with
              // the local tools, which are the important half.
              if (toolsEnabled.includes(webTool)) {
                toolsEnabled = localTools;
                continue;
              }
              throw err;
            }
            recordSpend({ label: 'assistant', model: MODEL, usage: message?.usage });

            if (message.stop_reason === 'refusal') break;

            if (message.stop_reason === 'pause_turn') {
              history.push({ role: 'assistant', content: message.content });
              continue;
            }

            if (message.stop_reason === 'tool_use') {
              history.push({ role: 'assistant', content: message.content });
              const results = [];
              for (const block of message.content.filter((b) => b.type === 'tool_use')) {
                try {
                  const out = await runAgentTool(block.name, block.input || {}, { readReferenceDocs });
                  used.push({ tool: block.name, summary: out.summary, wrote: Boolean(out.wrote) });
                  results.push({
                    type: 'tool_result',
                    tool_use_id: block.id,
                    content: JSON.stringify(out.result).slice(0, 60000),
                  });
                } catch (err) {
                  used.push({ tool: block.name, summary: `failed: ${err.message}`, error: true });
                  results.push({
                    type: 'tool_result',
                    tool_use_id: block.id,
                    content: JSON.stringify({ error: String(err.message) }),
                    is_error: true,
                  });
                }
              }
              history.push({ role: 'user', content: results });
              continue;
            }

            break; // end_turn
          }

          if (message?.stop_reason === 'refusal') {
            const reply =
              "I'd rather not take that one on. Ask me about the setup, the risk or the market context instead.";
            addChatMessage({ role: 'assistant', content: reply });
            return sendJson(res, 200, { reply, tools: used });
          }

          const reply =
            collectText(message) || 'I could not put an answer together that time — try asking again.';
          addChatMessage({ role: 'assistant', content: reply, tools: used });
          return sendJson(res, 200, { reply, tools: used });
        } catch (err) {
          return failure(res, err, 'Assistant failed');
        }
      });
    },
  };
}

// ==================================================================== config

export default defineConfig({
  plugins: [
    react(),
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
