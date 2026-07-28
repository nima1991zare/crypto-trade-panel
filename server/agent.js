// ============================================================================
//  The trader agent's toolbox.
//
//  The assistant is not a chatbot with opinions: it can read the same data the
//  rest of the panel uses — your wallet, budget, tier, watch list, live
//  indicators, rated news, journal, backtest and reference playbook — and it can
//  take a few narrow write actions (set an alert, add to the watch list, note
//  something in the journal). Every tool call is reported back to the UI so you
//  can see exactly what it looked at and what it changed.
//
//  Deliberately NOT given: anything that spends money without asking (a full
//  Opus analysis), and anything that can delete your data.
// ============================================================================

import { computeIndicators } from './indicators.js';
import { dataQuality, getCandles } from './candles.js';
import { fetchFearGreed, fetchMarkets, fetchNews, fetchSimplePrices, searchCoins } from './marketdata.js';
import { poolTrades, runBacktest } from './backtest.js';
import {
  addChatMessage,
  aiCacheGet,
  getNewsRatings,
  getSettings,
  listJournal,
  readState,
  writeStateKey,
} from './db.js';

const STABLES = ['USDT', 'USDC', 'DAI', 'USDE', 'FDUSD', 'TUSD', 'USDS', 'PYUSD', 'RLUSD'];
const TIERS = {
  low: { risk: 0.5, maxLev: 3, positions: 2, perBucket: 1, minRR: 2.5, sleeves: { investment: 70, swing: 25, leverage: 5 } },
  mid: { risk: 1.0, maxLev: 5, positions: 3, perBucket: 2, minRR: 2.0, sleeves: { investment: 50, swing: 30, leverage: 20 } },
};

function tierOf(settings) {
  return settings.riskTier === 'mid' ? { id: 'mid', ...TIERS.mid } : { id: 'low', ...TIERS.low };
}

/** The tool definitions handed to the model. */
export const AGENT_TOOLS = [
  {
    name: 'get_wallet',
    description:
      'The trader\'s wallet and money rules: USDT budget, holdings with live value and P&L, total equity, ' +
      'risk tier, per-trade risk in USDT, sleeve allocation and how much of each sleeve is already used. ' +
      'Call this before suggesting any position size or new trade.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'get_market',
    description:
      'Live price, computed indicators (EMA20/50/200, RSI14, MACD, ATR14, Bollinger) and recent candles for ' +
      'one coin on one timeframe, with data provenance so you know what was measurable.',
    input_schema: {
      type: 'object',
      properties: {
        coin: { type: 'string', description: 'Ticker or CoinGecko id, e.g. "BTC" or "bitcoin".' },
        timeframe: { type: 'string', enum: ['1h', '4h', '1d', '1w', '1mo'], description: 'Defaults to 4h.' },
      },
      required: ['coin'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_watchlist_prices',
    description: 'Current price and 24h change for the trader\'s watch list and holdings in one call.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'get_top_market',
    description: 'Top coins by market cap with 24h/7d/30d/1y changes and the Fear & Greed index.',
    input_schema: {
      type: 'object',
      properties: { limit: { type: 'integer', description: 'How many coins, 1-25. Defaults to 10.' } },
      additionalProperties: false,
    },
  },
  {
    name: 'get_news',
    description:
      'Recent crypto headlines already classified by likely short-term price effect (bullish/bearish/neutral) ' +
      'with the coin each one affects. Optionally filtered to one coin.',
    input_schema: {
      type: 'object',
      properties: { coin: { type: 'string', description: 'Optional ticker filter, e.g. "BTC".' } },
      additionalProperties: false,
    },
  },
  {
    name: 'get_journal',
    description:
      'The trader\'s logged trades with resolved outcomes: win/loss, R multiple, MAE/MFE, and the aggregate ' +
      'expectancy. This is the record of what has actually worked.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'get_backtest',
    description:
      'Measured hit rate and expectancy per setup (A1 trend pullback, A2 breakout retest, B1 range fade, ' +
      'C1 squeeze expansion) from a walk-forward test on real candles. Cached results are returned instantly; ' +
      'a fresh run takes ~30s and costs nothing.',
    input_schema: {
      type: 'object',
      properties: {
        coin: { type: 'string', description: 'Ticker, defaults to BTC.' },
        timeframe: { type: 'string', enum: ['4h', '1d'], description: 'Defaults to 4h.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'read_playbook',
    description:
      'Search the trader\'s own reference documentation (the numbered playbook in references/) and return the ' +
      'matching sections. Use this whenever a question touches method, risk limits or money management — those ' +
      'documents outrank generic market wisdom.',
    input_schema: {
      type: 'object',
      properties: { query: { type: 'string', description: 'Words to look for, e.g. "leverage cap" or "range fade".' } },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'create_alert',
    description:
      'Set a price alert. Use it when the trader asks to be told about a level, or when your advice depends on ' +
      'a level being reached. Say clearly in your reply that you created it.',
    input_schema: {
      type: 'object',
      properties: {
        coin: { type: 'string', description: 'Ticker or CoinGecko id.' },
        price: { type: 'number' },
        direction: { type: 'string', enum: ['above', 'below'] },
        note: { type: 'string', description: 'Why this level matters, max ~100 chars.' },
      },
      required: ['coin', 'price', 'direction'],
      additionalProperties: false,
    },
  },
  {
    name: 'add_to_watchlist',
    description: 'Add a coin to the trader\'s watch list so it appears on the Crypto page and dashboard signals.',
    input_schema: {
      type: 'object',
      properties: { coin: { type: 'string' } },
      required: ['coin'],
      additionalProperties: false,
    },
  },
  {
    name: 'add_journal_note',
    description:
      'Record an observation in the trading journal (not a trade signal — a note). Use it when the trader asks ' +
      'you to remember a plan, a mistake or a level to watch.',
    input_schema: {
      type: 'object',
      properties: {
        asset: { type: 'string' },
        note: { type: 'string' },
      },
      required: ['note'],
      additionalProperties: false,
    },
  },
];

// ------------------------------------------------------------------ helpers

async function resolveCoin(input) {
  const raw = String(input || '').trim();
  if (!raw) throw new Error('no coin given');
  const upper = raw.toUpperCase();

  // Prefer something the trader already tracks, so "BTC" means their BTC.
  const state = readState();
  const known = [...state.watchlist, ...state.portfolio].find(
    (c) => String(c.symbol).toUpperCase() === upper || c.id === raw || c.coinId === raw
  );
  if (known) return { coinId: known.id || known.coinId, symbol: String(known.symbol).toUpperCase() };

  const hits = await searchCoins(raw);
  if (!hits.length) throw new Error(`no coin matched "${raw}"`);
  const exact = hits.find((h) => h.symbol === upper) || hits[0];
  return { coinId: exact.id, symbol: exact.symbol };
}

function walletSnapshot(prices) {
  const settings = getSettings();
  const tier = tierOf(settings);
  const state = readState();

  const cash = state.portfolio
    .filter((h) => STABLES.includes(String(h.symbol).toUpperCase()))
    .reduce((sum, h) => sum + (Number(h.amount) || 0), 0);
  const override = Number(settings.budgetOverride);
  const budget = Number.isFinite(override) && override > 0 ? override : cash;

  const used = { investment: 0, swing: 0, leverage: 0 };
  let deployed = 0;
  const holdings = state.portfolio
    .filter((h) => !STABLES.includes(String(h.symbol).toUpperCase()))
    .map((h) => {
      const price = prices?.[h.coinId]?.usd ?? null;
      const amount = Number(h.amount);
      const value = Number.isFinite(price) && Number.isFinite(amount) ? price * amount : null;
      if (value) {
        deployed += value;
        const sleeve = ['investment', 'swing', 'leverage'].includes(h.sleeve) ? h.sleeve : 'investment';
        used[sleeve] += value;
      }
      const buy = Number(h.buyPrice);
      return {
        symbol: h.symbol,
        sleeve: h.sleeve || 'investment',
        amount: h.amount,
        buyPrice: h.buyPrice,
        price,
        valueUsdt: value === null ? null : Number(value.toFixed(2)),
        pnlPercent:
          Number.isFinite(price) && Number.isFinite(buy) && buy > 0
            ? Number((((price - buy) / buy) * 100).toFixed(2))
            : null,
      };
    });

  const alloc = {
    investment: (budget * tier.sleeves.investment) / 100,
    swing: (budget * tier.sleeves.swing) / 100,
    leverage: (budget * tier.sleeves.leverage) / 100,
  };

  return {
    quoteCurrency: 'USDT',
    usdtBudget: Number(budget.toFixed(2)),
    deployedUsdt: Number(deployed.toFixed(2)),
    totalEquityUsdt: Number((budget + deployed).toFixed(2)),
    holdings,
    openPositions: holdings.length,
    riskTier: tier.id,
    rules: {
      riskPerTradePercent: tier.risk,
      riskPerTradeUsdt: Number(((budget * tier.risk) / 100).toFixed(2)),
      maxLeverage: tier.maxLev,
      maxPositions: tier.positions,
      maxPerCorrelationBucket: tier.perBucket,
      minRewardRisk: tier.minRR,
      atPositionLimit: holdings.length >= tier.positions,
    },
    sleeves: {
      investment: { allocated: Number(alloc.investment.toFixed(2)), used: Number(used.investment.toFixed(2)), free: Number(Math.max(0, alloc.investment - used.investment).toFixed(2)) },
      swing: { allocated: Number(alloc.swing.toFixed(2)), used: Number(used.swing.toFixed(2)), free: Number(Math.max(0, alloc.swing - used.swing).toFixed(2)) },
      leverage: { allocated: Number(alloc.leverage.toFixed(2)), used: Number(used.leverage.toFixed(2)), free: Number(Math.max(0, alloc.leverage - used.leverage).toFixed(2)) },
    },
    watchlist: readState().watchlist.map((c) => c.symbol),
  };
}

// -------------------------------------------------------------- tool runner

/**
 * Execute one tool call. Returns a plain object that is JSON-stringified back to
 * the model, plus a short human summary for the UI.
 */
export async function runAgentTool(name, input = {}, { readReferenceDocs } = {}) {
  switch (name) {
    case 'get_wallet': {
      const state = readState();
      const ids = [...new Set(state.portfolio.map((h) => h.coinId))];
      const prices = ids.length ? await fetchSimplePrices(ids).catch(() => ({})) : {};
      const snap = walletSnapshot(prices);
      return {
        result: snap,
        summary: `wallet: ${snap.usdtBudget} USDT free, ${snap.openPositions} position(s), ${snap.riskTier} tier`,
      };
    }

    case 'get_market': {
      const { coinId, symbol } = await resolveCoin(input.coin);
      const tf = ['1h', '4h', '1d', '1w', '1mo'].includes(input.timeframe) ? input.timeframe : '4h';
      const series = await getCandles({ symbol, coinId, tf });
      const q = dataQuality(series, tf);
      const ind = computeIndicators(series.candles);
      const tail = series.candles.slice(-12).map((c) => ({
        t: new Date(c.time).toISOString().slice(0, 16),
        o: c.open,
        h: c.high,
        l: c.low,
        c: c.close,
      }));
      return {
        result: {
          symbol,
          timeframe: tf,
          source: series.source,
          realVolume: series.realVolume,
          bars: series.candles.length,
          indicators: ind,
          unavailableIndicators: q.indicators_unavailable,
          lastCandles: tail,
        },
        summary: `${symbol} ${tf}: ${series.candles.length} bars from ${series.source}, RSI ${ind?.rsi14?.current ?? 'n/a'}`,
      };
    }

    case 'get_watchlist_prices': {
      const state = readState();
      const ids = [...new Set([...state.watchlist.map((c) => c.id), ...state.portfolio.map((h) => h.coinId)])];
      if (!ids.length) return { result: { note: 'watch list and portfolio are both empty' }, summary: 'nothing tracked yet' };
      const prices = await fetchSimplePrices(ids);
      return { result: prices, summary: `prices for ${ids.length} tracked coin(s)` };
    }

    case 'get_top_market': {
      const limit = Math.max(1, Math.min(25, Number(input.limit) || 10));
      const [rows, fng] = await Promise.all([fetchMarkets({ perPage: limit }), fetchFearGreed().catch(() => null)]);
      return {
        result: {
          fearGreed: fng,
          coins: (rows || []).map((r) => ({
            symbol: String(r.symbol || '').toUpperCase(),
            name: r.name,
            price: r.current_price,
            change24h: r.price_change_percentage_24h,
            change7d: r.price_change_percentage_7d_in_currency,
            change30d: r.price_change_percentage_30d_in_currency,
            change1y: r.price_change_percentage_1y_in_currency,
            fromAthPercent: r.ath_change_percentage,
          })),
        },
        summary: `top ${limit} by market cap, Fear & Greed ${fng?.value ?? 'n/a'}`,
      };
    }

    case 'get_news': {
      const items = await fetchNews();
      const ratings = getNewsRatings();
      const wanted = input.coin ? String(input.coin).toUpperCase() : null;
      const rated = items
        .map((i) => ({ ...i, rating: ratings[i.title] || null }))
        .filter((i) => (wanted ? i.rating?.coin === wanted || i.rating?.coin === 'MARKET' : true))
        .slice(0, 20)
        .map((i) => ({
          title: i.title,
          source: i.source,
          date: i.date,
          coin: i.rating?.coin ?? null,
          sentiment: i.rating?.sentiment ?? 'unrated',
          why: i.rating?.reason ?? null,
        }));
      return { result: { headlines: rated }, summary: `${rated.length} headline(s)${wanted ? ` for ${wanted}` : ''}` };
    }

    case 'get_journal': {
      const entries = listJournal();
      const closed = entries.filter((e) => ['win', 'loss', 'breakeven'].includes(e.outcome));
      const rs = closed.map((e) => Number(e.resultR)).filter(Number.isFinite);
      const wins = rs.filter((r) => r > 0);
      return {
        result: {
          total: entries.length,
          closed: rs.length,
          winRatePercent: rs.length ? Number(((wins.length / rs.length) * 100).toFixed(1)) : null,
          expectancyR: rs.length ? Number((rs.reduce((a, b) => a + b, 0) / rs.length).toFixed(3)) : null,
          entries: entries.slice(0, 25).map((e) => ({
            asset: e.asset,
            timeframe: e.timeframe,
            createdAt: e.createdAt,
            outcome: e.outcome,
            resultR: e.resultR,
            mae: e.mae,
            mfe: e.mfe,
            spot: e.buy_sell?.signal,
            leverage: e.long_short?.signal,
          })),
        },
        summary: `journal: ${entries.length} logged, ${rs.length} closed`,
      };
    }

    case 'get_backtest': {
      const { coinId, symbol } = await resolveCoin(input.coin || 'BTC');
      const tf = input.timeframe === '1d' ? '1d' : '4h';
      const cached = aiCacheGet(`agent-backtest:${symbol}:${tf}`, 6 * 60 * 60 * 1000);
      if (cached) return { result: cached.value, summary: `backtest ${symbol} ${tf} (cached)` };

      const series = await getCandles({ symbol, coinId, tf, limit: tf === '1d' ? 3200 : 2900 });
      const out = runBacktest(series.candles);
      if (out.error) return { result: { error: out.error }, summary: `backtest failed: ${out.error}` };
      const pooled = poolTrades([out.allTrades]);
      const value = {
        symbol,
        timeframe: tf,
        bars: series.candles.length,
        period: out.period,
        overall: pooled.overall,
        bySetup: pooled.bySetup,
        sampleWarning: pooled.sampleWarning,
        assumptions: out.assumptions,
      };
      return { result: value, summary: `backtest ${symbol} ${tf}: ${pooled.overall.trades} trades, expectancy ${pooled.overall.expectancyR}R` };
    }

    case 'read_playbook': {
      const docs = readReferenceDocs?.();
      if (!docs) return { result: { error: 'no reference documents uploaded' }, summary: 'playbook empty' };
      const query = String(input.query || '').toLowerCase();
      const terms = query.split(/\s+/).filter((t) => t.length > 2);
      const sections = docs.split(/\n(?=#{1,3} )/);
      const scored = sections
        .map((section) => {
          const lower = section.toLowerCase();
          const score = terms.reduce((sum, t) => sum + (lower.includes(t) ? 1 : 0), 0);
          return { section, score };
        })
        .filter((s) => s.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 6)
        .map((s) => s.section.slice(0, 2500));
      return {
        result: { query: input.query, matches: scored.length, sections: scored },
        summary: `playbook: ${scored.length} section(s) matching "${input.query}"`,
      };
    }

    case 'create_alert': {
      const { coinId, symbol } = await resolveCoin(input.coin);
      const price = Number(input.price);
      if (!Number.isFinite(price) || price <= 0) throw new Error('price must be a positive number');
      const direction = input.direction === 'below' ? 'below' : 'above';
      const state = readState();
      const alert = {
        id: `${coinId}-${Date.now()}`,
        coinId,
        name: symbol,
        symbol,
        image: null,
        target: price,
        direction,
        note: `Agent: ${String(input.note || '').slice(0, 120)}`.trim(),
        triggered: false,
        triggeredAt: null,
        createdAt: new Date().toISOString(),
      };
      writeStateKey('alerts', [alert, ...state.alerts]);
      return {
        result: { created: true, symbol, direction, price },
        summary: `created alert: ${symbol} ${direction} ${price}`,
        wrote: true,
      };
    }

    case 'add_to_watchlist': {
      const { coinId, symbol } = await resolveCoin(input.coin);
      const state = readState();
      if (state.watchlist.some((c) => c.id === coinId)) {
        return { result: { added: false, reason: 'already on the watch list' }, summary: `${symbol} already tracked` };
      }
      writeStateKey('watchlist', [...state.watchlist, { id: coinId, name: symbol, symbol, image: null }]);
      return { result: { added: true, symbol }, summary: `added ${symbol} to the watch list`, wrote: true };
    }

    case 'add_journal_note': {
      const { addJournalEntry } = await import('./db.js');
      const entry = addJournalEntry({
        source: 'AI assistant note',
        asset: input.asset || 'general',
        note: String(input.note || '').slice(0, 2000),
        outcome: 'open',
      });
      return { result: { saved: true, id: entry.id }, summary: 'noted in the journal', wrote: true };
    }

    default:
      throw new Error(`unknown tool: ${name}`);
  }
}

export const AGENT_SYSTEM = `You are **Nima's trading desk agent** — not a chatbot. You work for one trader, you
have direct read access to their panel, and you take a small number of concrete actions.

# How you operate
- **Look before you speak.** Call get_wallet before any sizing or trade suggestion. Call get_market before any
  statement about price, trend or a level. Call read_playbook whenever the question touches method, risk or
  money management — those documents are the trader's own system and they outrank generic advice.
- **Use web_search for anything current** that your tools do not cover (news you have not been given,
  regulation, launches, macro) and cite what you used.
- **Never invent a number.** Every price, indicator value, balance or statistic in your reply must have come
  from a tool result. If a tool says an indicator was unavailable, say it was unavailable.
- **Do the arithmetic with the numbers you were given**, and state the units. The quote currency is USDT.
- Keep answers tight: what you found, what it means, what you would do, what would change your mind.

# Acting
You may create a price alert, add a coin to the watch list, and write a journal note. Do it when it clearly
helps, and always say plainly that you did it. You cannot delete anything, and you cannot place orders — the
trader executes on their exchange.

# Judgement
- Respect the trader's tier: leverage cap, position limit, per-bucket limit and minimum reward:risk come from
  get_wallet. If a request breaks them, say so and give the compliant version.
- If the setup is not there, say "no trade" and explain which condition is missing. That is a useful answer.
- Mention the invalidation level for any idea. An idea without one is not a plan.
- Be honest about uncertainty and about the panel's data limits, and never promise an outcome.`;
