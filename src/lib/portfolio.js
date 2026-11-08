// Portfolio holdings: { id, coinId, name, symbol, image, buyPrice, amount, addedAt }

import { readCollection, updateCollection, useCollection } from './syncstore.js';
import { isCash } from './risk.js';

export function readPortfolio() {
  return readCollection('portfolio');
}

export function usePortfolio() {
  return useCollection('portfolio');
}

/**
 * Combine two rows of the same coin into one position: units are summed and the
 * buy price becomes the weighted average of both buys — a DCA top-up, not a
 * second row. Nothing is discarded: the base row keeps its id, sleeve, addedAt
 * and any notes; only price/amount are recalculated.
 */
function mergeHoldings(base, extra) {
  // Number(null) is 0, so missing values must be screened out explicitly —
  // a null buy price must never drag the average toward $0.
  const pos = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null);
  const baseAmt = pos(base.amount);
  const extraAmt = pos(extra.amount);
  const baseBuy = pos(base.buyPrice);
  const extraBuy = pos(extra.buyPrice);

  const amount = baseAmt !== null || extraAmt !== null ? (baseAmt || 0) + (extraAmt || 0) : null;

  let buyPrice;
  if (baseBuy !== null && extraBuy !== null) {
    buyPrice =
      baseAmt !== null && extraAmt !== null
        ? (baseBuy * baseAmt + extraBuy * extraAmt) / (baseAmt + extraAmt) // weighted average
        : (baseBuy + extraBuy) / 2; // amounts unknown: plain average is the best guess
  } else {
    buyPrice = baseBuy !== null ? baseBuy : extraBuy;
  }

  return {
    ...base,
    name: base.name || extra.name,
    image: base.image || extra.image || null,
    sleeve: base.sleeve || extra.sleeve,
    buyPrice: base.cash || isCash(base.symbol) ? 1 : buyPrice,
    amount,
  };
}

export function addHolding(coin, buyPrice, amount) {
  const symbol = (coin.symbol || '').toUpperCase();
  const cash = isCash(symbol);
  const holding = {
    id: `${coin.id}-${Date.now()}`,
    coinId: coin.id,
    name: coin.name,
    symbol,
    image: coin.image || null,
    // Cash has no meaningful entry price: it is the budget, priced at 1.00.
    buyPrice: cash ? 1 : Number(buyPrice) || null,
    amount: Number(amount) || null,
    cash,
    // Which pot of money this position came out of (12-money-management SS2)
    sleeve: cash ? 'cash' : coin.sleeve || 'investment',
    addedAt: new Date().toISOString(),
  };
  let result = holding;
  updateCollection('portfolio', (list) => {
    // Buying more of a coin you already hold averages into the existing row
    // (weighted average buy price, summed units) instead of adding a duplicate.
    // For stablecoins this simply tops up the budget.
    const existing = list.find((h) => h.coinId === coin.id);
    if (existing) {
      result = mergeHoldings(existing, holding);
      return list.map((h) => (h.id === existing.id ? result : h));
    }
    return [...list, holding];
  });
  return result;
}

/**
 * One-time cleanup for portfolios saved before same-coin buys were averaged:
 * folds duplicate rows of the same coin into one, keeping the oldest row and
 * weight-averaging the buy price across all of them. No holdings are lost.
 */
export function dedupePortfolio() {
  updateCollection('portfolio', (list) => {
    const byCoin = new Map();
    let changed = false;
    for (const h of list) {
      const prev = byCoin.get(h.coinId);
      if (prev) {
        byCoin.set(h.coinId, mergeHoldings(prev, h));
        changed = true;
      } else {
        byCoin.set(h.coinId, h);
      }
    }
    return changed ? [...byCoin.values()] : list;
  });
}

/**
 * Set the USDT wallet balance to an exact figure — used when a leverage trade is
 * settled in the journal and the trader types in the real post-fee balance from
 * the exchange. Updates the existing USDT row, or creates one if none exists.
 */
export function setCashBalance(newAmount) {
  const amount = Number(newAmount);
  if (!Number.isFinite(amount) || amount < 0) return;
  updateCollection('portfolio', (list) => {
    const usdt = list.find((h) => String(h.symbol).toUpperCase() === 'USDT');
    if (usdt) {
      return list.map((h) => (h.id === usdt.id ? { ...h, amount, cash: true, buyPrice: 1 } : h));
    }
    return [
      ...list,
      {
        id: `tether-${Date.now()}`,
        coinId: 'tether',
        name: 'Tether',
        symbol: 'USDT',
        image: null,
        buyPrice: 1,
        amount,
        cash: true,
        sleeve: 'cash',
        addedAt: new Date().toISOString(),
      },
    ];
  });
}

/** Holdings sorted by live value, largest first. Cash rows sort with the rest. */
export function sortByValue(holdings, prices) {
  const valueOf = (h) => {
    const price = isCash(h.symbol) ? 1 : prices?.[h.coinId]?.usd;
    const amount = Number(h.amount);
    if (!Number.isFinite(amount) || !Number.isFinite(price)) return -1; // unknown value last
    return amount * price;
  };
  return [...holdings].sort((a, b) => valueOf(b) - valueOf(a));
}

export function patchHolding(id, patch) {
  updateCollection('portfolio', (list) => list.map((h) => (h.id === id ? { ...h, ...patch } : h)));
}

export function removeHolding(id) {
  updateCollection('portfolio', (list) => list.filter((h) => h.id !== id));
}

export function holdingPnl(holding, price) {
  // Cash does not have a P&L — it is the denominator, not a position.
  if (holding.cash || isCash(holding.symbol)) return { pct: null, usd: null, cash: true };
  const buy = Number(holding.buyPrice);
  const now = Number(price);
  if (!Number.isFinite(buy) || !Number.isFinite(now) || buy <= 0) return { pct: null, usd: null };
  const pct = ((now - buy) / buy) * 100;
  const amount = Number(holding.amount);
  const usd = Number.isFinite(amount) && amount > 0 ? (now - buy) * amount : null;
  return { pct, usd };
}

// ------------------------------------------------------------------ watch list
export function readWatchlist() {
  return readCollection('watchlist');
}

export function useWatchlist() {
  return useCollection('watchlist');
}

export function addToWatchlist(coin) {
  updateCollection('watchlist', (list) => {
    if (list.some((c) => c.id === coin.id)) return list;
    return [
      ...list,
      { id: coin.id, name: coin.name, symbol: (coin.symbol || '').toUpperCase(), image: coin.image || null },
    ];
  });
}

export function removeFromWatchlist(coinId) {
  updateCollection('watchlist', (list) => list.filter((c) => c.id !== coinId));
}

export function reorderWatchlist(fromIndex, toIndex) {
  updateCollection('watchlist', (list) => {
    const next = [...list];
    const [moved] = next.splice(fromIndex, 1);
    if (!moved) return list;
    next.splice(toIndex, 0, moved);
    return next;
  });
}
