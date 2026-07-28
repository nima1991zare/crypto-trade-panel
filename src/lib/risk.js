// Risk rules from 05-risk-and-position-sizing.md, implemented so the software
// enforces them instead of trusting you to remember them.

/** Correlation buckets — 05 §4. Majors and large-cap L1s share a limit. */
export const BUCKETS = {
  majors: { label: 'Majors', members: ['BTC', 'ETH', 'WBTC', 'WETH', 'STETH', 'WSTETH', 'CBBTC'] },
  l1: {
    label: 'Large-cap L1',
    members: ['SOL', 'ADA', 'AVAX', 'DOT', 'NEAR', 'SUI', 'APT', 'TON', 'TRX', 'ATOM', 'ICP', 'SEI', 'XLM', 'XRP', 'BCH', 'LTC', 'ETC', 'HBAR', 'ALGO'],
  },
  infra: { label: 'L2 / infra', members: ['ARB', 'OP', 'MATIC', 'POL', 'LINK', 'INJ', 'GRT', 'RENDER', 'FET', 'TAO', 'IMX', 'STRK', 'ZK'] },
  memes: { label: 'Memes', members: ['DOGE', 'SHIB', 'PEPE', 'WIF', 'BONK', 'FLOKI', 'BRETT', 'MOG', 'TRUMP'] },
  exchange: { label: 'Exchange tokens', members: ['BNB', 'OKB', 'BGB', 'LEO', 'WBT', 'CRO', 'KCS', 'HT', 'GT'] },
  defi: { label: 'DeFi', members: ['UNI', 'AAVE', 'MKR', 'SKY', 'CRV', 'LDO', 'SNX', 'COMP', 'PENDLE', 'ENA', 'JUP'] },
  stable: { label: 'Stablecoins', members: ['USDT', 'USDC', 'DAI', 'USDE', 'FDUSD', 'TUSD', 'USDS', 'PYUSD', 'RLUSD'] },
};

/** Majors + large-cap L1s count as ONE bucket for the 2-position limit (05 §4). */
const MERGED = { majors: 'beta', l1: 'beta' };

/**
 * Stablecoins are trading capital, not positions: no entry price, no P&L, no
 * KEEP/SELL verdict, and they fund the sizing maths in 12-money-management.
 */
export function isCash(symbol) {
  return BUCKETS.stable.members.includes(String(symbol || '').toUpperCase());
}

/** Total tradable budget held as stablecoins. */
export function cashBudget(holdings) {
  return holdings
    .filter((h) => isCash(h.symbol))
    .reduce((sum, h) => {
      const amount = Number(h.amount);
      return sum + (Number.isFinite(amount) ? amount : 0);
    }, 0);
}

export function bucketOf(symbol) {
  const s = String(symbol || '').toUpperCase();
  for (const [key, b] of Object.entries(BUCKETS)) {
    if (b.members.includes(s)) return key;
  }
  return 'other';
}

export function bucketLabel(key) {
  return BUCKETS[key]?.label || 'Other';
}

/** Group key used for the concentration limit. */
export function limitGroupOf(symbol) {
  const b = bucketOf(symbol);
  return MERGED[b] || b;
}

export const LIMITS = { maxPositions: 3, maxPerGroup: 2 };

/**
 * Check a portfolio (or a portfolio + a candidate addition) against 05's limits.
 * @returns {{violations: string[], warnings: string[], groups: Object, ok: boolean}}
 */
export function checkExposure(holdings, candidateSymbol = null) {
  const symbols = holdings.map((h) => (h.symbol || '').toUpperCase());
  if (candidateSymbol) symbols.push(String(candidateSymbol).toUpperCase());

  const risky = symbols.filter((s) => bucketOf(s) !== 'stable');
  const groups = {};
  for (const s of risky) {
    const g = limitGroupOf(s);
    groups[g] = groups[g] || [];
    groups[g].push(s);
  }

  const violations = [];
  const warnings = [];

  if (risky.length > LIMITS.maxPositions) {
    violations.push(
      `${risky.length} open positions — 05-risk caps you at ${LIMITS.maxPositions} (stablecoins excluded).`
    );
  }
  for (const [g, list] of Object.entries(groups)) {
    if (list.length > LIMITS.maxPerGroup) {
      const label = g === 'beta' ? 'Majors + large-cap L1s' : bucketLabel(g);
      violations.push(
        `${list.length} positions in ${label} (${list.join(', ')}) — the limit is ${LIMITS.maxPerGroup}. This is one trade with ${list.length}× the intended risk.`
      );
    } else if (list.length === LIMITS.maxPerGroup) {
      const label = g === 'beta' ? 'Majors + large-cap L1s' : bucketLabel(g);
      warnings.push(`${label} is at its limit (${list.join(', ')}).`);
    }
  }

  return { violations, warnings, groups, ok: violations.length === 0 };
}

/**
 * Liquidation distance for an isolated-margin position, and the playbook's
 * "stop must be 3x closer than liquidation" test (05 §3).
 */
export function liquidationCheck({ entry, stop, leverage, maintenanceMarginPct = 0.5 }) {
  const e = Number(entry);
  const s = Number(stop);
  const lev = Number(leverage);
  if (![e, s, lev].every(Number.isFinite) || e <= 0 || s <= 0 || lev < 1) return null;

  const stopPct = (Math.abs(e - s) / e) * 100;
  const liqMovePct = Math.max(0.1, 100 / lev - maintenanceMarginPct);
  const isLong = s < e;
  const liqPrice = isLong ? e * (1 - liqMovePct / 100) : e * (1 + liqMovePct / 100);
  const ratio = liqMovePct / stopPct; // how many stop-widths away liquidation is
  const safe = ratio >= 3;

  // Largest leverage that still keeps liquidation 3 stop-widths away.
  const maxSafeLeverage = Math.max(1, Math.floor(100 / (3 * stopPct + maintenanceMarginPct)));

  return {
    stopPct: Number(stopPct.toFixed(2)),
    liqMovePct: Number(liqMovePct.toFixed(2)),
    liqPrice: Number(liqPrice.toPrecision(8)),
    ratio: Number(ratio.toFixed(2)),
    safe,
    maxSafeLeverage,
    direction: isLong ? 'long' : 'short',
  };
}
