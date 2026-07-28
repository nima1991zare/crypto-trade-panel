// ============================================================================
//  Backtest engine — measured hit rates for the playbook's mechanical setups.
//
//  Why rules and not the model: backtesting the LLM would need one paid call per
//  historical bar (thousands of dollars for a single asset). Instead this file
//  implements the *deterministic core* of 04-strategy-playbook.md — the same
//  conditions the model is instructed to apply — so the numbers you get describe
//  the edge of the method, not of one prompt.
//
//  Guarantees:
//   - No look-ahead. A setup at bar i is decided using bars 0..i only, and the
//     outcome is simulated from bar i+1 onward.
//   - Bar-conservative resolution. If a single bar contains both the stop and a
//     target, the STOP is assumed to have hit first.
//   - Costs included. Round-trip taker fees are charged in R.
//   - One position at a time, first come first served, like a real account.
// ============================================================================

import { atr, bollinger, ema, rsi } from './indicators.js';

const FEE_PER_SIDE = 0.0005; // 0.05% taker, per 09-execution-and-orders.md
const MAX_HOLD_BARS = 100;
const ATR_PAD = 0.5; // 00-master-playbook.md stop padding
const MAX_STOP_ATR = 3; // reject entries needing a wider stop
const MIN_RR = 2; // TP1 must be >= 2R
const LADDER = [0.25, 0.25, 0.25, 0.25]; // fraction closed at TP1..TP4

// ------------------------------------------------------------------ utilities

function swingHigh(c, i, span = 2) {
  for (let k = 1; k <= span; k++) {
    if (!c[i - k] || !c[i + k]) return false;
    if (c[i].high <= c[i - k].high || c[i].high <= c[i + k].high) return false;
  }
  return true;
}

function swingLow(c, i, span = 2) {
  for (let k = 1; k <= span; k++) {
    if (!c[i - k] || !c[i + k]) return false;
    if (c[i].low >= c[i - k].low || c[i].low >= c[i + k].low) return false;
  }
  return true;
}

/** Most recent confirmed swing high/low strictly before bar i. */
function lastSwing(c, i, kind, span = 2) {
  for (let j = i - span - 1; j >= Math.max(0, i - 60); j--) {
    if (kind === 'high' ? swingHigh(c, j, span) : swingLow(c, j, span)) {
      return { index: j, price: kind === 'high' ? c[j].high : c[j].low };
    }
  }
  return null;
}

function avgVolume(c, i, period = 20) {
  let sum = 0;
  let n = 0;
  for (let j = Math.max(0, i - period + 1); j <= i; j++) {
    if (Number.isFinite(c[j].volume)) {
      sum += c[j].volume;
      n++;
    }
  }
  return n ? sum / n : null;
}

function volumeConfirms(c, i, mult = 1.5) {
  const avg = avgVolume(c, i);
  if (!avg || !Number.isFinite(c[i].volume)) return false;
  return c[i].volume >= avg * mult;
}

// --------------------------------------------------------- candlestick triggers

function bullishEngulfing(c, i) {
  const p = c[i - 1];
  const b = c[i];
  if (!p || !b) return false;
  return p.close < p.open && b.close > b.open && b.close > p.high && b.open <= p.close;
}

function bearishEngulfing(c, i) {
  const p = c[i - 1];
  const b = c[i];
  if (!p || !b) return false;
  return p.close > p.open && b.close < b.open && b.close < p.low && b.open >= p.close;
}

function hammer(c, i) {
  const b = c[i];
  const body = Math.abs(b.close - b.open);
  const lower = Math.min(b.open, b.close) - b.low;
  const upper = b.high - Math.max(b.open, b.close);
  return body > 0 && lower >= 2 * body && upper <= body && b.close > b.open;
}

function shootingStar(c, i) {
  const b = c[i];
  const body = Math.abs(b.close - b.open);
  const upper = b.high - Math.max(b.open, b.close);
  const lower = Math.min(b.open, b.close) - b.low;
  return body > 0 && upper >= 2 * body && lower <= body && b.close < b.open;
}

function bullTrigger(c, i) {
  if (bullishEngulfing(c, i)) return 'bullish engulfing';
  if (hammer(c, i)) return 'hammer';
  return null;
}

function bearTrigger(c, i) {
  if (bearishEngulfing(c, i)) return 'bearish engulfing';
  if (shootingStar(c, i)) return 'shooting star';
  return null;
}

// ------------------------------------------------------------- setup detectors
// Each detector sees bars 0..i and returns a trade plan or null.

function detectA1(ctx, i) {
  const { c, e20, e50, e200, a14, r14 } = ctx;
  if (!e50[i] || !e200[i] || !a14[i]) return null;
  const price = c[i].close;

  // long: uptrend regime, pullback tagged EMA20/50, bullish trigger
  if (price > e200[i] && e20[i] > e50[i]) {
    const tol = 0.25 * a14[i];
    const tagged = [0, 1, 2, 3].some(
      (k) => c[i - k] && e20[i - k] && (c[i - k].low <= e20[i - k] + tol || c[i - k].low <= e50[i - k] + tol)
    );
    const trig = bullTrigger(c, i);
    if (tagged && trig && r14[i] >= 40) {
      const swingLowPt = Math.min(...[0, 1, 2].map((k) => c[i - k]?.low ?? Infinity));
      const stop = swingLowPt - ATR_PAD * a14[i];
      const tp1 = lastSwing(c, i, 'high')?.price;
      if (!tp1) return null;
      return plan('A1', 'long', price, stop, tp1, a14[i], `${trig} at EMA20/50 pullback in uptrend`);
    }
  }

  // short mirror
  if (price < e200[i] && e20[i] < e50[i]) {
    const tol = 0.25 * a14[i];
    const tagged = [0, 1, 2, 3].some(
      (k) => c[i - k] && e20[i - k] && (c[i - k].high >= e20[i - k] - tol || c[i - k].high >= e50[i - k] - tol)
    );
    const trig = bearTrigger(c, i);
    if (tagged && trig && r14[i] <= 60) {
      const swingHighPt = Math.max(...[0, 1, 2].map((k) => c[i - k]?.high ?? -Infinity));
      const stop = swingHighPt + ATR_PAD * a14[i];
      const tp1 = lastSwing(c, i, 'low')?.price;
      if (!tp1) return null;
      return plan('A1', 'short', price, stop, tp1, a14[i], `${trig} at EMA20/50 pullback in downtrend`);
    }
  }
  return null;
}

function detectA2(ctx, i) {
  const { c, a14, e200 } = ctx;
  if (!a14[i] || !e200[i]) return null;
  const price = c[i].close;

  // A level broken with volume in the last 2-12 bars, now retested and reclaimed.
  for (let back = 2; back <= 12; back++) {
    const bIdx = i - back;
    if (bIdx < 25) break;
    const lvlHigh = lastSwing(c, bIdx, 'high');
    if (lvlHigh && c[bIdx].close > lvlHigh.price && volumeConfirms(c, bIdx)) {
      const near = Math.abs(c[i].low - lvlHigh.price) <= 0.8 * a14[i];
      if (near && c[i].close > lvlHigh.price && bullTrigger(c, i)) {
        const stop = lvlHigh.price - ATR_PAD * a14[i];
        const tp1 = price + (c[bIdx].close - lvlHigh.price) + a14[i];
        return plan('A2', 'long', price, stop, tp1, a14[i], `retest of broken level ${lvlHigh.price.toFixed(2)}`);
      }
    }
    const lvlLow = lastSwing(c, bIdx, 'low');
    if (lvlLow && c[bIdx].close < lvlLow.price && volumeConfirms(c, bIdx)) {
      const near = Math.abs(c[i].high - lvlLow.price) <= 0.8 * a14[i];
      if (near && c[i].close < lvlLow.price && bearTrigger(c, i)) {
        const stop = lvlLow.price + ATR_PAD * a14[i];
        const tp1 = price - ((lvlLow.price - c[bIdx].close) + a14[i]);
        return plan('A2', 'short', price, stop, tp1, a14[i], `retest of broken level ${lvlLow.price.toFixed(2)}`);
      }
    }
  }
  return null;
}

function detectB1(ctx, i) {
  const { c, e200, a14 } = ctx;
  if (!e200[i] || !e200[i - 20] || !a14[i]) return null;

  // flat EMA200 = range regime
  const slope = Math.abs((e200[i] - e200[i - 20]) / e200[i - 20]);
  if (slope > 0.005) return null;

  const window = c.slice(Math.max(0, i - 40), i + 1);
  const hi = Math.max(...window.map((b) => b.high));
  const lo = Math.min(...window.map((b) => b.low));
  const height = hi - lo;
  if (height < 4 * a14[i]) return null; // too tight to fade (04-B1)

  const price = c[i].close;
  const upper = hi - height * 0.3;
  const lower = lo + height * 0.3;
  const mid = (hi + lo) / 2;

  if (price >= upper && bearTrigger(c, i)) {
    const stop = hi + ATR_PAD * a14[i];
    return plan('B1', 'short', price, stop, mid, a14[i], 'rejection at range high');
  }
  if (price <= lower && bullTrigger(c, i)) {
    const stop = lo - ATR_PAD * a14[i];
    return plan('B1', 'long', price, stop, mid, a14[i], 'rejection at range low');
  }
  return null;
}

function detectC1(ctx, i) {
  const { c, bbUpper, bbLower, bbWidth, a14 } = ctx;
  if (!bbWidth[i] || !a14[i]) return null;

  // was there a squeeze in the last 5 bars?
  let squeezed = false;
  for (let k = 1; k <= 5; k++) {
    const w = bbWidth[i - k];
    if (!w) continue;
    const window = bbWidth.slice(Math.max(0, i - k - 40), i - k + 1).filter(Boolean);
    if (!window.length) continue;
    if (w <= Math.min(...window) * 1.1) squeezed = true;
  }
  if (!squeezed) return null;

  const price = c[i].close;
  if (price > bbUpper[i] && volumeConfirms(c, i)) {
    const range = Math.max(...c.slice(i - 6, i).map((b) => b.high)) - Math.min(...c.slice(i - 6, i).map((b) => b.low));
    const stop = c[i].low - ATR_PAD * a14[i];
    return plan('C1', 'long', price, stop, price + range, a14[i], 'squeeze expansion up with volume');
  }
  if (price < bbLower[i] && volumeConfirms(c, i)) {
    const range = Math.max(...c.slice(i - 6, i).map((b) => b.high)) - Math.min(...c.slice(i - 6, i).map((b) => b.low));
    const stop = c[i].high + ATR_PAD * a14[i];
    return plan('C1', 'short', price, stop, price - range, a14[i], 'squeeze expansion down with volume');
  }
  return null;
}

// Set false to measure what the 2R gate actually filters out.
let ENFORCE_RR_GATE = true;

/** Build a full four-target plan and apply the playbook's entry gates. */
function plan(setup, direction, entry, stop, tp1, atrValue, note) {
  const risk = Math.abs(entry - stop);
  if (!(risk > 0)) return null;
  if (risk > MAX_STOP_ATR * atrValue) return null; // 00: stop too wide, entry too late
  const rr1 = Math.abs(tp1 - entry) / risk;
  if (ENFORCE_RR_GATE && rr1 < MIN_RR) return null; // 00: TP1 must be >= 2R
  const dir = direction === 'long' ? 1 : -1;
  const targets = [
    tp1,
    entry + dir * risk * rr1 * 1.6,
    entry + dir * risk * rr1 * 2.4,
    entry + dir * risk * rr1 * 3.2,
  ];
  return { setup, direction, entry, stop, targets, risk, rr1, note };
}

// ------------------------------------------------------------------ simulation

/**
 * Walk bars forward and resolve a plan. Bar-conservative: a bar containing both
 * the stop and a target counts as a stop.
 * @returns {{outcome, rMultiple, mae, mfe, barsHeld, exitPrice, exitReason, tpHits}}
 */
export function simulateTrade(candles, startIndex, tradePlan, { maxHold = MAX_HOLD_BARS } = {}) {
  const { direction, entry, stop, targets, risk } = tradePlan;
  const dir = direction === 'long' ? 1 : -1;

  let remaining = 1;
  let realised = 0;
  let tpHits = 0;
  let stopLevel = stop;
  let mae = 0;
  let mfe = 0;
  let exitReason = 'timeout';
  let exitPrice = null;
  let barsHeld = 0;

  const end = Math.min(candles.length - 1, startIndex + maxHold);
  for (let j = startIndex + 1; j <= end; j++) {
    const b = candles[j];
    barsHeld = j - startIndex;

    const adverse = dir === 1 ? (entry - b.low) / risk : (b.high - entry) / risk;
    const favourable = dir === 1 ? (b.high - entry) / risk : (entry - b.low) / risk;
    if (adverse > mae) mae = adverse;
    if (favourable > mfe) mfe = favourable;

    const stopTouched = dir === 1 ? b.low <= stopLevel : b.high >= stopLevel;
    if (stopTouched) {
      realised += remaining * ((stopLevel - entry) / risk) * dir;
      remaining = 0;
      exitReason = tpHits > 0 ? 'break-even stop after partials' : 'stop';
      exitPrice = stopLevel;
      break;
    }

    // targets in order
    while (tpHits < targets.length) {
      const t = targets[tpHits];
      const hit = dir === 1 ? b.high >= t : b.low <= t;
      if (!hit) break;
      const frac = Math.min(LADDER[tpHits], remaining);
      realised += frac * ((t - entry) / risk) * dir;
      remaining -= frac;
      tpHits += 1;
      if (tpHits === 1) stopLevel = entry; // 00: stop to break-even after TP1
    }

    if (remaining <= 1e-9) {
      exitReason = 'all targets';
      exitPrice = targets[targets.length - 1];
      break;
    }
  }

  if (remaining > 1e-9) {
    const lastBar = candles[Math.min(end, candles.length - 1)];
    realised += remaining * ((lastBar.close - entry) / risk) * dir;
    exitPrice = lastBar.close;
    if (exitReason === 'timeout') exitReason = tpHits ? 'timeout after partials' : 'timeout';
  }

  // round-trip fees expressed in R
  const feeR = (2 * FEE_PER_SIDE * entry) / risk;
  const rMultiple = realised - feeR;

  return {
    outcome: rMultiple > 0.05 ? 'win' : rMultiple < -0.05 ? 'loss' : 'breakeven',
    rMultiple: Number(rMultiple.toFixed(3)),
    grossR: Number(realised.toFixed(3)),
    feeR: Number(feeR.toFixed(3)),
    mae: Number(mae.toFixed(2)),
    mfe: Number(mfe.toFixed(2)),
    barsHeld,
    tpHits,
    exitPrice: exitPrice === null ? null : Number(exitPrice.toPrecision(8)),
    exitReason,
  };
}

// -------------------------------------------------------------------- backtest

/**
 * Technical analysis on a pegged asset is meaningless, and including one poisons
 * pooled statistics (a stablecoin's "trends" are rounding noise). Detected from
 * the data rather than a hardcoded list, so pegged assets of any name are caught.
 */
export function looksLikeStablecoin(candles) {
  if (!candles?.length) return false;
  const tail = candles.slice(-200);
  const closes = tail.map((c) => c.close).sort((a, b) => a - b);
  const median = closes[Math.floor(closes.length / 2)];
  if (!Number.isFinite(median) || median <= 0) return false;
  const pegged = Math.abs(median - 1) < 0.03;
  const ranges = tail.map((c) => (c.high - c.low) / c.close);
  const avgRange = ranges.reduce((a, b) => a + b, 0) / ranges.length;
  return pegged && avgRange < 0.01; // within 3% of $1 and moving <1% per bar
}

function buildContext(candles) {
  const closes = candles.map((c) => c.close);
  const bb = bollinger(closes, 20, 2);
  return {
    c: candles,
    e20: ema(closes, 20),
    e50: ema(closes, 50),
    e200: ema(closes, 200),
    r14: rsi(closes, 14),
    a14: atr(candles, 14),
    bbUpper: bb.upper,
    bbLower: bb.lower,
    bbWidth: bb.width,
  };
}

const DETECTORS = [detectA1, detectA2, detectB1, detectC1];

/**
 * Walk-forward backtest over a candle series.
 * Sequential, one position at a time, so the equity curve is what an account
 * following these rules would actually have experienced.
 */
export function runBacktest(candles, { maxHold = MAX_HOLD_BARS, warmup = 210 } = {}) {
  if (!Array.isArray(candles) || candles.length < warmup + 40) {
    return { error: `need at least ${warmup + 40} bars, got ${candles?.length || 0}` };
  }

  // Run the same walk twice: with the playbook's 2R gate, and without it, so the
  // filter's own contribution is measurable rather than assumed.
  ENFORCE_RR_GATE = true;
  const gated = walk(candles, { maxHold, warmup });
  ENFORCE_RR_GATE = false;
  const ungated = walk(candles, { maxHold, warmup });
  ENFORCE_RR_GATE = true;

  return {
    ...gated,
    ungated: { overall: ungated.overall, bySetup: ungated.bySetup },
  };
}

function walk(candles, { maxHold, warmup }) {
  const ctx = buildContext(candles);
  const trades = [];
  let i = warmup;
  const lastBarClosed = candles.length - 2; // never decide on the unclosed bar

  while (i < lastBarClosed) {
    let taken = null;
    for (const detect of DETECTORS) {
      const p = detect(ctx, i);
      if (p) {
        taken = p;
        break;
      }
    }
    if (!taken) {
      i += 1;
      continue;
    }

    const result = simulateTrade(candles, i, taken, { maxHold });
    trades.push({
      setup: taken.setup,
      direction: taken.direction,
      note: taken.note,
      openedAt: new Date(candles[i].time).toISOString(),
      entry: Number(taken.entry.toPrecision(8)),
      stop: Number(taken.stop.toPrecision(8)),
      targets: taken.targets.map((t) => Number(t.toPrecision(8))),
      rr1: Number(taken.rr1.toFixed(2)),
      ...result,
    });

    i += Math.max(1, result.barsHeld); // position occupied the account until it closed
  }

  return summarise(trades, candles);
}

function statsFor(list) {
  if (!list.length) return null;
  const rs = list.map((t) => t.rMultiple);
  const wins = list.filter((t) => t.outcome === 'win');
  const losses = list.filter((t) => t.outcome === 'loss');
  const grossWin = wins.reduce((a, t) => a + t.rMultiple, 0);
  const grossLoss = Math.abs(losses.reduce((a, t) => a + t.rMultiple, 0));
  let streak = 0;
  let worstStreak = 0;
  for (const t of list) {
    if (t.outcome === 'loss') {
      streak += 1;
      worstStreak = Math.max(worstStreak, streak);
    } else streak = 0;
  }
  let equity = 0;
  let peak = 0;
  let maxDd = 0;
  for (const r of rs) {
    equity += r;
    peak = Math.max(peak, equity);
    maxDd = Math.max(maxDd, peak - equity);
  }
  return {
    trades: list.length,
    wins: wins.length,
    losses: losses.length,
    winRate: Number(((wins.length / list.length) * 100).toFixed(1)),
    expectancyR: Number((rs.reduce((a, b) => a + b, 0) / list.length).toFixed(3)),
    totalR: Number(rs.reduce((a, b) => a + b, 0).toFixed(2)),
    avgWinR: wins.length ? Number((grossWin / wins.length).toFixed(2)) : 0,
    avgLossR: losses.length ? Number((-grossLoss / losses.length).toFixed(2)) : 0,
    profitFactor: grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(2)) : null,
    maxDrawdownR: Number(maxDd.toFixed(2)),
    maxConsecutiveLosses: worstStreak,
    avgMae: Number((list.reduce((a, t) => a + t.mae, 0) / list.length).toFixed(2)),
    avgMfe: Number((list.reduce((a, t) => a + t.mfe, 0) / list.length).toFixed(2)),
    avgBarsHeld: Math.round(list.reduce((a, t) => a + t.barsHeld, 0) / list.length),
  };
}

/**
 * Pool trades from several assets so per-setup samples reach a size that means
 * something (10-review-metrics.md wants 30+ instances per setup).
 */
export function poolTrades(tradeArrays) {
  const all = tradeArrays.flat().sort((a, b) => new Date(a.openedAt) - new Date(b.openedAt));
  const bySetup = {};
  for (const code of ['A1', 'A2', 'B1', 'C1']) {
    const s = statsFor(all.filter((t) => t.setup === code));
    if (s) bySetup[code] = s;
  }
  let equity = 0;
  const curve = all.map((t) => {
    equity += t.rMultiple;
    return { at: t.openedAt, r: Number(equity.toFixed(2)) };
  });
  return { overall: statsFor(all) || { trades: 0 }, bySetup, curve, sampleWarning: sampleWarning(bySetup) };
}

/** Honest labelling of what the numbers can support. */
export function sampleWarning(bySetup) {
  const thin = Object.entries(bySetup)
    .filter(([, s]) => s.trades < 30)
    .map(([code, s]) => `${code} (n=${s.trades})`);
  if (!thin.length) return null;
  return `Sample too small for a reliable per-setup conclusion: ${thin.join(', ')}. 10-review-metrics.md requires 30+ instances per setup across at least two regimes.`;
}

function summarise(trades, candles) {
  const bySetup = {};
  for (const code of ['A1', 'A2', 'B1', 'C1']) {
    const s = statsFor(trades.filter((t) => t.setup === code));
    if (s) bySetup[code] = s;
  }
  let equity = 0;
  const curve = trades.map((t) => {
    equity += t.rMultiple;
    return { at: t.openedAt, r: Number(equity.toFixed(2)) };
  });

  return {
    overall: statsFor(trades) || { trades: 0 },
    bySetup,
    curve,
    sampleWarning: sampleWarning(bySetup),
    allTrades: trades, // used for cross-asset pooling; stripped before it reaches the client
    trades: trades.slice(-60), // recent detail for the table
    period: {
      from: new Date(candles[0].time).toISOString(),
      to: new Date(candles[candles.length - 1].time).toISOString(),
      bars: candles.length,
    },
    assumptions: {
      feePerSide: `${(FEE_PER_SIDE * 100).toFixed(3)}% taker, charged both ways and expressed in R`,
      barConservative: 'a bar containing both stop and target is counted as a stop',
      ladder: 'equal quarters closed at TP1-TP4, stop to break-even after TP1',
      maxHoldBars: MAX_HOLD_BARS,
      gates: `stop <= ${MAX_STOP_ATR} x ATR14, TP1 >= ${MIN_RR}R, one position at a time`,
      lookAhead: 'none - setups decided on closed bars only, outcome simulated forward',
      notModelled: 'slippage, funding on multi-day holds, session filters, news vetoes',
    },
  };
}

/**
 * Resolve a journal entry against real price history.
 * Used to fill in outcome / R / MAE / MFE automatically instead of by hand.
 */
export function resolveJournalEntry(candles, entry) {
  const dir = entry.direction === 'short' ? 'short' : 'long';
  const e = Number(entry.entry);
  const stop = Number(entry.stop);
  const targets = (entry.targets || []).map(Number).filter(Number.isFinite);
  if (!Number.isFinite(e) || !Number.isFinite(stop) || !targets.length) {
    return { status: 'unresolvable', reason: 'entry, stop or targets missing/unparseable' };
  }

  const openedAt = new Date(entry.createdAt || 0).getTime();
  let startIndex = candles.findIndex((c) => c.time >= openedAt);
  if (startIndex === -1) return { status: 'pending', reason: 'no candles after the signal timestamp yet' };

  // Wait for the entry price to actually trade before starting the clock.
  let fillIndex = -1;
  for (let j = startIndex; j < candles.length; j++) {
    if (candles[j].low <= e && e <= candles[j].high) {
      fillIndex = j;
      break;
    }
  }
  if (fillIndex === -1) {
    return { status: 'never_filled', reason: 'price never traded at the signal entry' };
  }

  const risk = Math.abs(e - stop);
  const sim = simulateTrade(candles, fillIndex, { direction: dir, entry: e, stop, targets, risk });
  const closed = sim.exitReason !== 'timeout' && sim.exitReason !== 'timeout after partials';
  return {
    status: closed ? 'closed' : 'open',
    filledAt: new Date(candles[fillIndex].time).toISOString(),
    ...sim,
  };
}
