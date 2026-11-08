// ------------------------------------------------------------ prompt context
// Reference docs, timing/session context, cached news, the trader's money
// situation and data-provenance blocks — everything that gets prepended to an
// analysis prompt. Extracted verbatim from vite.config.js.

import fs from 'node:fs';
import path from 'node:path';

import { dataQuality } from '../candles.js';
import { getNewsRatings, getSettings, readState } from '../db.js';
import { ROOT } from './ai.js';

export const REFERENCES_DIR = path.join(ROOT, 'references');

// -------------------------------------------------------------- reference docs

/** Concatenate every readable reference doc into one prompt-ready string. */
export function readReferenceDocs() {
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

export function referenceFingerprint() {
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

export function tradingTimingContext(now = new Date()) {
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

Let this timing affect conviction, leverage and the risk grade — never the decision to answer.
In low-activity or dead-zone conditions prefer smaller leverage, grade the risk higher and lower the
confidence unless confluence is exceptional.`;
}

// ------------------------------------------------------- cached news as context

/**
 * Format already-rated headlines relevant to a symbol as prompt context.
 * Uses only the persisted rating cache — never spends an extra model call.
 */
export function recentNewsContext(symbol) {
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

// --------------------------------------------------------------- timeframe map
// Every analysis timeframe gets a primary series plus higher-timeframe context so
// the model can do proper top-down multi-timeframe analysis. Bar counts are sized
// so EMA200 is genuinely computable wherever the asset has the history.
export const TF_CONFIG = {
  '15m': {
    primary: { tf: '15m', bars: 500 },
    context: [
      { tf: '1h', bars: 300 },
      { tf: '4h', bars: 250 },
    ],
  },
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

export const TF_LABEL = {
  '15m': '15 minute',
  '1h': '1 hour',
  '4h': '4 hour',
  '1d': 'daily',
  '1w': 'weekly',
  '2w': '2 week',
  '1mo': 'monthly',
};

/**
 * The trader's actual money situation, read from the database, so the signal is
 * sized for the account that will take it — and so the model cannot suggest
 * leverage the tier forbids or a position in an already-full correlation bucket.
 * The arithmetic itself stays in the client (lib/money.js); this is context.
 */
export function moneyContextBlock(symbol) {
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
2. Aim for a first target of at least ${tier.minRR}R. If structure genuinely cannot offer that, keep the
   plan but grade risk "high", state the actual R multiple, and say what would need to change.
3. If the position limit is reached, or ${symbol || 'this asset'} is correlated with something already held
   beyond the per-bucket limit, still give the directional plan but flag the blocking limit in "warning"
   and grade the risk accordingly.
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
export function dataProvenanceBlock(entries) {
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

export function sentimentBlock(fng, deriv) {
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

export function marketBlock(market) {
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
