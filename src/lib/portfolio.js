// Portfolio holdings: { id, coinId, name, symbol, image, buyPrice, amount, addedAt }

import { readCollection, updateCollection, useCollection } from './syncstore.js';
import { isCash } from './risk.js';

export function readPortfolio() {
  return readCollection('portfolio');
}

export function usePortfolio() {
  return useCollection('portfolio');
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
  updateCollection('portfolio', (list) => {
    // Adding more of the same stablecoin tops up the budget rather than creating
    // a second cash row.
    if (cash) {
      const existing = list.find((h) => h.coinId === coin.id);
      if (existing) {
        return list.map((h) =>
          h.id === existing.id
            ? { ...h, amount: (Number(h.amount) || 0) + (Number(amount) || 0), cash: true, buyPrice: 1 }
            : h
        );
      }
    }
    return [...list, holding];
  });
  return holding;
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
