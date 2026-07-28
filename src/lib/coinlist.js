// Offline coin list.
//
// Adding a holding used to depend entirely on the CoinGecko search proxy. When
// that upstream rate-limited (it is a free endpoint shared with the price and
// market polls), the search returned nothing and there was no way to record a
// position or even a USDT budget. These ids are the CoinGecko ids the rest of
// the panel already uses, so a locally matched coin behaves exactly like a
// searched one: prices, charts and analysis all keep working.
//
// This is a convenience list of majors, not a universe. Anything outside it
// still comes from the live search, and there is a manual escape hatch.

export const LOCAL_COINS = [
  { id: 'tether', name: 'Tether', symbol: 'USDT', rank: 3 },
  { id: 'usd-coin', name: 'USDC', symbol: 'USDC', rank: 7 },
  { id: 'dai', name: 'Dai', symbol: 'DAI', rank: 25 },
  { id: 'bitcoin', name: 'Bitcoin', symbol: 'BTC', rank: 1 },
  { id: 'ethereum', name: 'Ethereum', symbol: 'ETH', rank: 2 },
  { id: 'binancecoin', name: 'BNB', symbol: 'BNB', rank: 4 },
  { id: 'solana', name: 'Solana', symbol: 'SOL', rank: 5 },
  { id: 'ripple', name: 'XRP', symbol: 'XRP', rank: 6 },
  { id: 'cardano', name: 'Cardano', symbol: 'ADA', rank: 9 },
  { id: 'dogecoin', name: 'Dogecoin', symbol: 'DOGE', rank: 10 },
  { id: 'tron', name: 'TRON', symbol: 'TRX', rank: 11 },
  { id: 'avalanche-2', name: 'Avalanche', symbol: 'AVAX', rank: 12 },
  { id: 'chainlink', name: 'Chainlink', symbol: 'LINK', rank: 13 },
  { id: 'polkadot', name: 'Polkadot', symbol: 'DOT', rank: 14 },
  { id: 'matic-network', name: 'Polygon', symbol: 'MATIC', rank: 15 },
  { id: 'litecoin', name: 'Litecoin', symbol: 'LTC', rank: 16 },
  { id: 'shiba-inu', name: 'Shiba Inu', symbol: 'SHIB', rank: 17 },
  { id: 'uniswap', name: 'Uniswap', symbol: 'UNI', rank: 18 },
  { id: 'cosmos', name: 'Cosmos Hub', symbol: 'ATOM', rank: 19 },
  { id: 'stellar', name: 'Stellar', symbol: 'XLM', rank: 20 },
  { id: 'bitcoin-cash', name: 'Bitcoin Cash', symbol: 'BCH', rank: 21 },
  { id: 'near', name: 'NEAR Protocol', symbol: 'NEAR', rank: 22 },
  { id: 'aptos', name: 'Aptos', symbol: 'APT', rank: 23 },
  { id: 'filecoin', name: 'Filecoin', symbol: 'FIL', rank: 24 },
  { id: 'arbitrum', name: 'Arbitrum', symbol: 'ARB', rank: 26 },
  { id: 'optimism', name: 'Optimism', symbol: 'OP', rank: 27 },
  { id: 'injective-protocol', name: 'Injective', symbol: 'INJ', rank: 28 },
  { id: 'sui', name: 'Sui', symbol: 'SUI', rank: 29 },
  { id: 'sei-network', name: 'Sei', symbol: 'SEI', rank: 30 },
  { id: 'render-token', name: 'Render', symbol: 'RNDR', rank: 31 },
  { id: 'hedera-hashgraph', name: 'Hedera', symbol: 'HBAR', rank: 32 },
  { id: 'ethereum-classic', name: 'Ethereum Classic', symbol: 'ETC', rank: 33 },
  { id: 'monero', name: 'Monero', symbol: 'XMR', rank: 34 },
  { id: 'algorand', name: 'Algorand', symbol: 'ALGO', rank: 35 },
  { id: 'vechain', name: 'VeChain', symbol: 'VET', rank: 36 },
  { id: 'fantom', name: 'Fantom', symbol: 'FTM', rank: 37 },
  { id: 'the-graph', name: 'The Graph', symbol: 'GRT', rank: 38 },
  { id: 'aave', name: 'Aave', symbol: 'AAVE', rank: 39 },
  { id: 'pepe', name: 'Pepe', symbol: 'PEPE', rank: 40 },
  { id: 'ondo-finance', name: 'Ondo', symbol: 'ONDO', rank: 41 },
];

/** Local prefix/substring match, best matches first. */
export function searchLocalCoins(query, limit = 8) {
  const q = (query || '').trim().toLowerCase();
  if (!q) return [];
  const scored = [];
  for (const coin of LOCAL_COINS) {
    const symbol = coin.symbol.toLowerCase();
    const name = coin.name.toLowerCase();
    let score = -1;
    if (symbol === q) score = 0;
    else if (name === q) score = 1;
    else if (symbol.startsWith(q)) score = 2;
    else if (name.startsWith(q)) score = 3;
    else if (name.includes(q)) score = 4;
    if (score >= 0) scored.push({ coin, score });
  }
  scored.sort((a, b) => a.score - b.score || a.coin.rank - b.coin.rank);
  return scored.slice(0, limit).map(({ coin }) => ({ ...coin, image: null, local: true }));
}

/**
 * Merge local matches with live results, dropping duplicate ids. Local matches
 * keep their position (they are the most relevant), but the live copy of a coin
 * is richer, so its logo and current rank are folded in.
 */
export function mergeCoinResults(local, remote) {
  const out = [];
  const index = new Map();
  for (const c of local) {
    if (!c?.id || index.has(c.id)) continue;
    const copy = { ...c };
    index.set(c.id, copy);
    out.push(copy);
  }
  for (const c of remote) {
    if (!c?.id) continue;
    const existing = index.get(c.id);
    if (existing) {
      if (c.image) existing.image = c.image;
      if (c.rank != null) existing.rank = c.rank;
      if (c.name) existing.name = c.name;
      existing.local = false;
      continue;
    }
    const copy = { ...c };
    index.set(c.id, copy);
    out.push(copy);
  }
  return out;
}
