// Money-management maths from 12-money-management-and-budget.md.
// Pure functions, no I/O, so the numbers can be checked independently.

export const TIERS = {
  low: {
    id: 'low',
    label: 'Low risk',
    riskPerTrade: 0.5, // % of budget
    maxHeat: 1.5,
    maxPositions: 2,
    maxPerBucket: 1,
    maxLeverage: 3,
    minRR: 2.5,
    dailyStopR: 1.5,
    weeklyStopR: 3,
    sleeves: { investment: 70, swing: 25, leverage: 5 },
    cashBuffer: 15,
    blurb: 'Survival first. Use this until the journal proves an edge over 30+ closed trades.',
  },
  mid: {
    id: 'mid',
    label: 'Mid risk',
    riskPerTrade: 1.0,
    maxHeat: 3.0,
    maxPositions: 3,
    maxPerBucket: 2,
    maxLeverage: 5,
    minRR: 2.0,
    dailyStopR: 3,
    weeklyStopR: 6,
    sleeves: { investment: 50, swing: 30, leverage: 20 },
    cashBuffer: 10,
    blurb: 'The playbook default. Earn it with a measured positive expectancy and 90% plan adherence.',
  },
};

export const SLEEVE_LABELS = {
  investment: 'Investment (spot, 1 month+)',
  swing: 'Spot swing (Buy/Sell)',
  leverage: 'Leverage margin (Long/Short)',
};

/** Cash allocated to each sleeve at a given tier. */
export function sleeveAllocation(budget, tier) {
  const b = Number(budget) || 0;
  const t = TIERS[tier] || TIERS.low;
  return {
    investment: (b * t.sleeves.investment) / 100,
    swing: (b * t.sleeves.swing) / 100,
    leverage: (b * t.sleeves.leverage) / 100,
    buffer: (b * t.cashBuffer) / 100,
  };
}

/**
 * Fixed-fractional sizing (12 §4). Risk is constant; the stop distance decides
 * the position size, never the other way round.
 */
export function sizeTrade({ budget, riskPercent, stopPercent, price, leverage = 1, sleeveCap = null }) {
  const b = Number(budget);
  const riskPct = Number(riskPercent);
  const stopPct = Number(stopPercent);
  if (![b, riskPct, stopPct].every(Number.isFinite) || b <= 0 || riskPct <= 0 || stopPct <= 0) return null;

  const riskAmount = (b * riskPct) / 100;
  let notional = riskAmount / (stopPct / 100);
  let cappedBy = null;

  if (Number.isFinite(sleeveCap) && sleeveCap > 0 && notional > sleeveCap) {
    notional = sleeveCap;
    cappedBy = 'sleeve allocation';
  }

  const lev = Math.max(1, Number(leverage) || 1);
  const actualRisk = notional * (stopPct / 100);
  const p = Number(price);

  return {
    riskAmount,
    actualRisk, // lower than riskAmount when the sleeve cap bites
    notional,
    margin: notional / lev,
    units: Number.isFinite(p) && p > 0 ? notional / p : null,
    cappedBy,
    riskPercentEffective: (actualRisk / b) * 100,
  };
}

/**
 * Kelly fraction from measured results, expressed in R-multiples.
 *   f = p − q / (average win in R)
 * Quarter-Kelly is treated as an upper bound, never a target (12 §5).
 */
export function kelly({ winRate, avgWinR, avgLossR = 1 }) {
  const p = Number(winRate) / 100;
  const g = Number(avgWinR);
  const l = Math.abs(Number(avgLossR)) || 1;
  if (!Number.isFinite(p) || !Number.isFinite(g) || p <= 0 || p >= 1 || g <= 0) return null;
  const q = 1 - p;
  const f = p / l - q / g;
  if (!Number.isFinite(f)) return null;
  return {
    full: f * 100,
    half: (f / 2) * 100,
    quarter: (f / 4) * 100,
    edge: f > 0,
  };
}

/** Deterministic PRNG so the simulation gives the same answer twice. */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a += 0x6d2b79f5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Monte-Carlo drawdown risk (12 §6). Uses your measured win rate and average
 * R-multiples rather than a textbook assumption.
 * @returns {{probDD10, probDD20, probDD35, medianEnd, worstEnd, ruin}} percentages
 */
export function drawdownRisk({
  winRate,
  avgWinR,
  avgLossR = 1,
  riskPercent,
  trades = 200,
  runs = 4000,
  seed = 12345,
}) {
  const p = Number(winRate) / 100;
  const g = Number(avgWinR);
  const l = Math.abs(Number(avgLossR)) || 1;
  const risk = Number(riskPercent) / 100;
  if (![p, g, risk].every(Number.isFinite) || p <= 0 || p >= 1 || risk <= 0) return null;

  const rand = mulberry32(seed);
  const hit = { dd10: 0, dd20: 0, dd35: 0, ruin: 0 };
  const ends = [];

  for (let run = 0; run < runs; run++) {
    let equity = 1;
    let peak = 1;
    let worstDD = 0;
    for (let i = 0; i < trades; i++) {
      const win = rand() < p;
      // Compounding on the current equity, which is how a percentage-risk model behaves.
      equity *= 1 + (win ? g : -l) * risk;
      if (equity <= 0.05) {
        equity = 0.05;
        break;
      }
      peak = Math.max(peak, equity);
      worstDD = Math.max(worstDD, (peak - equity) / peak);
    }
    if (worstDD >= 0.1) hit.dd10++;
    if (worstDD >= 0.2) hit.dd20++;
    if (worstDD >= 0.35) hit.dd35++;
    if (equity <= 0.5) hit.ruin++; // "ruin" = half the budget gone
    ends.push(equity);
  }

  ends.sort((a, b) => a - b);
  return {
    probDD10: (hit.dd10 / runs) * 100,
    probDD20: (hit.dd20 / runs) * 100,
    probDD35: (hit.dd35 / runs) * 100,
    ruin: (hit.ruin / runs) * 100,
    medianEnd: (ends[Math.floor(runs / 2)] - 1) * 100,
    p05End: (ends[Math.floor(runs * 0.05)] - 1) * 100,
    p95End: (ends[Math.floor(runs * 0.95)] - 1) * 100,
    trades,
  };
}

/** Cumulative loss from n consecutive losers at a given risk % (compounding). */
export function losingStreak(riskPercent, n) {
  const r = Number(riskPercent) / 100;
  if (!Number.isFinite(r) || r <= 0) return null;
  const remaining = (1 - r) ** n;
  return {
    drawdown: (1 - remaining) * 100,
    recoveryNeeded: (1 / remaining - 1) * 100,
  };
}

/** Which de-risking step the current drawdown puts you on (12 §8). */
export function drawdownLadder(drawdownPercent) {
  const d = Number(drawdownPercent) || 0;
  if (d < 5) return { step: 0, multiplier: 1, action: 'Normal tier settings', tone: 'gain' };
  if (d < 10)
    return { step: 1, multiplier: 0.75, action: 'Risk × 0.75, A1/A2 setups only', tone: 'secondary' };
  if (d < 15)
    return { step: 2, multiplier: 0.5, action: 'Risk × 0.5, drop the leverage sleeve', tone: 'secondary' };
  if (d < 20)
    return { step: 3, multiplier: 0.25, action: 'Risk × 0.25, spot only, one position', tone: 'loss' };
  return { step: 4, multiplier: 0, action: 'Stop trading — full review required', tone: 'loss' };
}

/** Stop distances used for the sizing table. */
export const STOP_LADDER = [2, 3, 4, 6, 8, 10];

// ---------------------------------------------------------------------------
//  Turning a signal into money
// ---------------------------------------------------------------------------

function firstNumber(text) {
  if (text === null || text === undefined) return null;
  const m = String(text).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}

/**
 * Everything needed to actually place the trade, in USDT, from your real budget.
 *
 * @param panel      'spot' | 'leverage'
 * @param signal     the buy_sell or long_short object from an analysis
 * @param budget     free USDT
 * @param tierId     'low' | 'mid'
 * @param sleeveFree USDT still available in the relevant sleeve
 * @param riskPercentOverride  effective risk % after the drawdown ladder
 */
export function planFromSignal({
  panel,
  signal,
  budget,
  tierId = 'low',
  sleeveFree = null,
  riskPercentOverride = null,
  maintenanceMarginPct = 0.5,
}) {
  const tier = TIERS[tierId] || TIERS.low;
  const direction =
    signal?.signal === 'sell' || signal?.signal === 'short'
      ? 'short'
      : signal?.signal === 'buy' || signal?.signal === 'long'
      ? 'long'
      : null;
  if (!direction) return { tradable: false, reason: 'The signal is no_trade — nothing to size.' };

  const entry = firstNumber(signal.entry);
  const stop = firstNumber(signal.stop_loss);
  const b = Number(budget);
  if (!Number.isFinite(entry) || !Number.isFinite(stop) || entry <= 0 || stop <= 0) {
    return { tradable: false, reason: 'Entry or stop could not be read as a number.' };
  }
  if (!Number.isFinite(b) || b <= 0) {
    return { tradable: false, reason: 'No USDT budget recorded — add your USDT holding first.' };
  }

  const riskPct = Number(riskPercentOverride ?? tier.riskPerTrade);
  const stopPct = (Math.abs(entry - stop) / entry) * 100;
  if (stopPct <= 0) return { tradable: false, reason: 'Entry and stop are the same price.' };

  const isLeverage = panel === 'leverage';

  // Leverage: start from the signal's suggestion, then clamp to the tier cap and
  // to the liquidation rule (stop must be 3x closer than liquidation, 05-risk §3).
  const suggested = isLeverage ? firstNumber(signal.leverage) || tier.maxLeverage : 1;
  const liqSafeMax = Math.max(1, Math.floor(100 / (3 * stopPct + maintenanceMarginPct)));
  const leverage = isLeverage ? Math.max(1, Math.min(suggested, tier.maxLeverage, liqSafeMax)) : 1;
  const leverageCappedBy =
    !isLeverage || leverage >= suggested
      ? null
      : leverage === liqSafeMax && liqSafeMax < tier.maxLeverage
      ? 'liquidation distance'
      : 'tier cap';

  // Fixed fractional sizing, then the sleeve cap.
  const sized = sizeTrade({
    budget: b,
    riskPercent: riskPct,
    stopPercent: stopPct,
    price: entry,
    leverage,
    sleeveCap: Number.isFinite(sleeveFree) ? (isLeverage ? sleeveFree * leverage : sleeveFree) : null,
  });
  if (!sized) return { tradable: false, reason: 'Could not size this trade from the numbers given.' };

  const liqMovePct = Math.max(0.1, 100 / leverage - maintenanceMarginPct);
  const liqPrice =
    direction === 'long' ? entry * (1 - liqMovePct / 100) : entry * (1 + liqMovePct / 100);

  // Targets: profit in USDT and R at each one.
  const rawTargets = isLeverage
    ? (signal.targets || []).map((t) => ({ label: `TP${t.tp}`, price: firstNumber(t.price), riskOff: t.risk_percent }))
    : [{ label: 'Exit', price: firstNumber(signal.limit), riskOff: null }];

  const dir = direction === 'long' ? 1 : -1;
  const targets = rawTargets
    .filter((t) => Number.isFinite(t.price))
    .map((t) => {
      const move = (t.price - entry) * dir;
      return {
        ...t,
        r: Number((move / Math.abs(entry - stop)).toFixed(2)),
        profit: move * sized.units,
        movePercent: Number(((move / entry) * 100).toFixed(2)),
      };
    });

  const rr1 = targets.length ? targets[0].r : null;
  const meetsRR = rr1 !== null && rr1 >= tier.minRR;

  // A ladder exit (equal quarters) is what the playbook prescribes for leverage.
  const ladderProfit = isLeverage && targets.length === 4
    ? targets.reduce((sum, t) => sum + t.profit * 0.25, 0)
    : null;

  return {
    tradable: true,
    panel,
    direction,
    entry,
    stop,
    stopPercent: Number(stopPct.toFixed(2)),
    riskPercent: riskPct,
    riskUsdt: sized.actualRisk,
    notionalUsdt: sized.notional,
    marginUsdt: isLeverage ? sized.margin : sized.notional,
    units: sized.units,
    leverage,
    leverageSuggested: suggested,
    leverageCappedBy,
    liqPrice: isLeverage ? liqPrice : null,
    liqSafeMax,
    cappedBy: sized.cappedBy,
    targets,
    rr1,
    meetsRR,
    minRR: tier.minRR,
    ladderProfit,
    tier,
  };
}

/**
 * What the portfolio says about capacity right now: how much USDT is free in each
 * sleeve, and whether the position limits leave room for another trade.
 */
export function sleeveUsage({ holdings, prices, budget, tierId }) {
  const tier = TIERS[tierId] || TIERS.low;
  const alloc = sleeveAllocation(budget, tierId);
  const used = { investment: 0, swing: 0, leverage: 0 };
  let deployed = 0;

  for (const h of holdings || []) {
    if (h.cash) continue;
    const price = prices?.[h.coinId]?.usd;
    const amount = Number(h.amount);
    if (!Number.isFinite(price) || !Number.isFinite(amount)) continue;
    const value = price * amount;
    deployed += value;
    const sleeve = ['investment', 'swing', 'leverage'].includes(h.sleeve) ? h.sleeve : 'investment';
    used[sleeve] += value;
  }

  const free = {
    investment: Math.max(0, alloc.investment - used.investment),
    swing: Math.max(0, alloc.swing - used.swing),
    leverage: Math.max(0, alloc.leverage - used.leverage),
  };

  return { alloc, used, free, deployed, equity: (Number(budget) || 0) + deployed, tier };
}
