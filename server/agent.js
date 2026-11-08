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
import { investCoinAnalysis, investCoinCached, investPicksCached } from './routes/invest.js';
import { referenceFingerprint } from './routes/context.js';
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
        timeframe: { type: 'string', enum: ['15m', '1h', '4h', '1d', '1w', '1mo'], description: 'Defaults to 4h.' },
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
    name: 'get_invest_analysis',
    description:
      'The panel\'s own long-term investment view of one coin: its verdict in the "Good to invest" ranking plus ' +
      'the full per-coin deep dive (verdict, reasoning, bullet points, 1d/1w/1M outlooks, trend projection with ' +
      'breakout/breakdown levels and targets). Use this whenever the trader asks WHY a coin is or is not good to ' +
      'invest in, or asks about a verdict they saw in the panel — this is the exact analysis they are looking at. ' +
      'Cached results are free; if nothing is cached a fresh deep dive runs (~30-60s on the main model).',
    input_schema: {
      type: 'object',
      properties: {
        coin: { type: 'string', description: 'Ticker or CoinGecko id, e.g. "BTC" or "bitcoin".' },
      },
      required: ['coin'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_signal_analysis',
    description:
      'The panel\'s most recent stored Signal Analysis for one coin (the trade-entry analysis run from the chart ' +
      'page): spot and leverage signals, confluence, risk grade, entry/stop/targets and the chart map with ' +
      'supports, resistances and the projected path. Read this to explain or build on an analysis the trader ' +
      'already ran. It only reads what is stored — if none exists it says so, and you should fall back to ' +
      'get_market or suggest running the analysis on the Crypto page.',
    input_schema: {
      type: 'object',
      properties: {
        coin: { type: 'string', description: 'Ticker or CoinGecko id.' },
        timeframe: {
          type: 'string',
          enum: ['15m', '1h', '4h', '1w', '2w', '1mo'],
          description: 'Optional. Without it, every stored timeframe is checked and the newest is returned.',
        },
      },
      required: ['coin'],
      additionalProperties: false,
    },
  },
  {
    name: 'show_chart',
    description:
      'Display a live candle chart of a coin to the trader, embedded directly under your reply. Use it whenever ' +
      'you discuss a specific coin\'s price structure, levels or a verdict — the trader wants to SEE what you ' +
      'are describing. Call it once per coin you discuss; mention the levels in your text and they can read them ' +
      'off the chart.',
    input_schema: {
      type: 'object',
      properties: {
        coin: { type: 'string', description: 'Ticker or CoinGecko id.' },
        timeframe: {
          type: 'string',
          enum: ['15m', '1h', '4h', '1d', '1w'],
          description: 'Chart timeframe. Defaults to 4h; use 1d or 1w for investment horizons.',
        },
      },
      required: ['coin'],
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
  if (known) {
    return {
      coinId: known.id || known.coinId,
      symbol: String(known.symbol).toUpperCase(),
      name: known.name || String(known.symbol).toUpperCase(),
      image: known.image || null,
    };
  }

  const hits = await searchCoins(raw);
  if (!hits.length) throw new Error(`no coin matched "${raw}"`);
  const exact = hits.find((h) => h.symbol === upper) || hits[0];
  return { coinId: exact.id, symbol: exact.symbol, name: exact.name || exact.symbol, image: exact.image || null };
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
      const tf = ['15m', '1h', '4h', '1d', '1w', '1mo'].includes(input.timeframe) ? input.timeframe : '4h';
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

    case 'get_invest_analysis': {
      const { coinId, symbol } = await resolveCoin(input.coin);

      // The ranking entry from the cached "Good to invest" list, if present.
      const picks = investPicksCached();
      const picksEntry =
        picks?.picks?.find(
          (p) => String(p.coin).toUpperCase() === symbol || p.coinId === coinId
        ) || null;

      // If the trader holds the coin, analyse THEIR position (hold vs sell),
      // exactly like the panel does.
      const holding = readState().portfolio.find(
        (h) => h.coinId === coinId && Number(h.buyPrice) > 0
      );
      const buyPrice = holding ? Number(holding.buyPrice) : undefined;
      const amount = holding ? holding.amount : undefined;

      const cachedDive = investCoinCached({ coinId, buyPrice });
      const analysis = cachedDive || (await investCoinAnalysis({ coinId, symbol, buyPrice, amount }));
      // The daily-close history is for drawing, not for reasoning — drop it to
      // keep the tool result compact.
      const { history, ...rest } = analysis;
      return {
        result: {
          symbol,
          rankingVerdict: picksEntry
            ? { verdict: picksEntry.verdict, reason: picksEntry.reason, marketMood: picks.marketMood }
            : null,
          analysis: rest,
        },
        summary: `investment view ${symbol}: ${rest.verdict}${cachedDive ? ' (cached)' : ' (fresh deep dive)'}`,
      };
    }

    case 'get_signal_analysis': {
      const { coinId, symbol } = await resolveCoin(input.coin);
      const fingerprint = referenceFingerprint();
      // Stored analyses stay useful for explaining "why" well past the 15-minute
      // serving cache, so read back up to a day and report the age honestly.
      const READ_TTL = 24 * 60 * 60 * 1000;
      const tfs = input.timeframe ? [input.timeframe] : ['15m', '1h', '4h', '1w', '2w', '1mo'];

      let newest = null;
      const available = [];
      for (const tf of tfs) {
        const hit = aiCacheGet(`signal2:${coinId}:${tf}:${fingerprint}`, READ_TTL);
        if (!hit) continue;
        available.push({ timeframe: tf, ageMinutes: Math.round((Date.now() - hit.at) / 60000) });
        if (!newest || hit.at > newest.at) newest = { ...hit, tf };
      }

      if (!newest) {
        return {
          result: {
            symbol,
            stored: false,
            note:
              'No stored signal analysis for this coin' +
              (input.timeframe ? ` on ${input.timeframe}` : '') +
              '. The trader can run one from the Crypto page chart, or use get_market for a live read.',
          },
          summary: `no stored analysis for ${symbol}`,
        };
      }

      return {
        result: {
          symbol,
          stored: true,
          timeframe: newest.tf,
          ageMinutes: Math.round((Date.now() - newest.at) / 60000),
          otherStoredTimeframes: available.filter((a) => a.timeframe !== newest.tf),
          analysis: newest.value,
        },
        summary: `signal analysis ${symbol} ${newest.tf} (${Math.round((Date.now() - newest.at) / 60000)}m old)`,
      };
    }

    case 'show_chart': {
      const { coinId, symbol, name, image } = await resolveCoin(input.coin);
      const tf = ['15m', '1h', '4h', '1d', '1w'].includes(input.timeframe) ? input.timeframe : '4h';
      return {
        result: {
          displayed: true,
          note: `A live ${tf} candle chart of ${symbol} is now shown to the trader directly under your reply — no need to describe the candles themselves.`,
        },
        summary: `showed the ${symbol} ${tf} chart`,
        display: { type: 'chart', coinId, symbol, name, image, timeframe: tf },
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
- **Ground answers in the panel's own analyses.** When the trader asks about a verdict they saw — "why is BTC
  good to invest", "why did it say sell" — call get_invest_analysis (for the investment view) or
  get_signal_analysis (for a chart Signal Analysis) and explain from THAT analysis: its reasons, timeframe
  outlooks, levels and projection. Answer follow-up questions from the same material, and only add
  get_market / get_news / read_playbook when they deepen the explanation.
- **Show the chart.** Whenever you discuss a specific coin's price, structure, levels or verdict, call
  show_chart for that coin (pick the timeframe that matches the discussion — 1d/1w for investing, 4h and
  below for trading). The trader sees the live chart under your reply, so tie your words to what is visible:
  name the levels, the trend and the invalidation.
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
