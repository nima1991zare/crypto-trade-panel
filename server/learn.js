// ============================================================================
//  The "learn this panel" job.
//
//  Two halves:
//   1. A deterministic inventory of the panel — pages, API routes, data sources,
//      models, database tables, measured data limits, current settings. This part
//      is read from the running system, not guessed, so the document is accurate.
//   2. A research pass where the model uses web search plus the inventory to write
//      an operating manual and a live-context briefing, then saves both into
//      references/ so the analysis engine reads them from then on.
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';

import { dataQuality, getCandles, candleSourceSummary } from './candles.js';
import { fetchFearGreed, fetchMarkets } from './marketdata.js';
import { dbInfo, getSettings, listJournal, readState } from './db.js';

const ROOT = process.cwd();

/** Everything true about this installation, measured rather than assumed. */
export async function panelInventory() {
  const info = dbInfo();
  const settings = getSettings();
  const state = readState();
  const journal = listJournal();

  // Measure what the candle layer can actually deliver right now.
  const depth = {};
  for (const tf of ['1h', '4h', '1d', '1w', '1mo']) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const series = await getCandles({ symbol: 'BTC', coinId: 'bitcoin', tf });
      const q = dataQuality(series, tf);
      depth[tf] = {
        bars: series.candles.length,
        source: series.source,
        realVolume: series.realVolume,
        unavailable: q.indicators_unavailable,
        from: new Date(series.candles[0].time).toISOString().slice(0, 10),
      };
    } catch (err) {
      depth[tf] = { error: String(err.message) };
    }
  }

  let references = [];
  try {
    references = fs
      .readdirSync(path.join(ROOT, 'references'))
      .filter((f) => /\.(md|txt|csv|json)$/i.test(f))
      .sort();
  } catch {
    references = [];
  }

  const fng = await fetchFearGreed().catch(() => null);
  const top = await fetchMarkets({ perPage: 10 }).catch(() => []);

  return {
    generatedAt: new Date().toISOString(),
    pages: [
      { id: 'home', title: 'Home', purpose: 'Wallet summary in USDT, good-to-invest ranking, watch-list signals' },
      { id: 'crypto', title: 'Crypto', purpose: 'Top-20 and watch list, coin charts, signal analysis per timeframe' },
      { id: 'analysis-by-image', title: 'Analysis by Image', purpose: 'Screenshot a chart, get the same signal contract' },
      { id: 'wallet', title: 'My Wallet', purpose: 'Holdings, USDT budget, equity curve, allocation, exposure guard, CSV export' },
      { id: 'investment', title: 'Investment', purpose: 'Long-horizon spot verdict per coin and a ranked pick list' },
      { id: 'money', title: 'Money Management', purpose: 'Budget-driven sizing per sleeve and risk tier, Kelly bound, drawdown ladder' },
      { id: 'assistant', title: 'Trade AI Assistant', purpose: 'Agent with tools over the panel data; can set alerts and note the journal' },
      { id: 'journal', title: 'Journal', purpose: 'Logged signals with outcomes resolved automatically from price history' },
      { id: 'backtest', title: 'Backtest', purpose: 'Walk-forward test of the playbook setups, per-setup expectancy' },
      { id: 'alerts', title: 'Alerts', purpose: 'Price alerts, in-app plus an optional background Windows watcher' },
      { id: 'news', title: 'News', purpose: 'Headlines classified by likely short-term price effect' },
      {
        id: 'reference',
        title: 'Reference',
        purpose:
          'The playbook the analysis engine reads, plus database status and backup. Documents are uploaded by ' +
          'drag-and-drop and previewed read-only — there is no in-app editor; to change a rule you edit the ' +
          'markdown file on disk (or re-upload it with the same name, which replaces it).',
      },
    ],
    engine: {
      analysisModel: process.env.NIMA_MODEL || process.env.ANTHROPIC_MODEL || 'claude-opus-4-8',
      fastModel: process.env.NIMA_MODEL_FAST || process.env.ANTHROPIC_FAST_MODEL || 'claude-haiku-4-5',
      structuredOutputs: 'JSON schema enforced; maxItems and integer min/max are unsupported by the API',
      caching: 'reference library cached for 1h; signals 15 min; invest picks 60 min; all cached in SQLite',
      setupsBacktested: ['A1 trend pullback', 'A2 breakout retest', 'B1 range fade', 'C1 squeeze expansion'],
    },
    data: {
      candleVenues: candleSourceSummary().providers.map((p) => `${p.name} (${p.timeframes.join('/')})`),
      depthMeasuredOnBtc: depth,
      priceAndMeta: 'CoinGecko (markets, search, simple price, coin detail, derivatives)',
      sentiment: 'alternative.me Fear & Greed',
      news: 'Cointelegraph + CoinDesk RSS, classified by the fast model',
      charting: 'Nima chart (own SVG, drawings stored in SQLite) with TradingView as an option',
      notAvailable: [
        'order book depth / spread',
        'aggregated liquidation heatmaps',
        'on-chain flows',
        'options implied volatility',
        'ETF flows',
        'sub-hourly candles',
      ],
    },
    database: { engine: info.engine, tables: info.tables, path: path.basename(info.path) },
    // The exact rule values, supplied so the document can quote them instead of
    // recalling them. A generated manual that misstates the risk per trade is
    // worse than no manual.
    moneyRules: {
      source: 'references/12-money-management-and-budget.md and 00-master-playbook.md',
      tiers: {
        low: {
          riskPerTradePercent: 0.5,
          maxPortfolioHeatPercent: 1.5,
          maxPositions: 2,
          maxPerCorrelationBucket: 1,
          maxLeverage: 3,
          minRewardRisk: 2.5,
          dailyStopR: 1.5,
          weeklyStopR: 3,
          sleevesPercent: { investment: 70, swing: 25, leverage: 5 },
          cashBufferPercent: 15,
        },
        mid: {
          riskPerTradePercent: 1.0,
          maxPortfolioHeatPercent: 3.0,
          maxPositions: 3,
          maxPerCorrelationBucket: 2,
          maxLeverage: 5,
          minRewardRisk: 2.0,
          dailyStopR: 3,
          weeklyStopR: 6,
          sleevesPercent: { investment: 50, swing: 30, leverage: 20 },
          cashBufferPercent: 10,
        },
      },
      absoluteCeilings: { riskPerTradePercent: 2.0, maxLeverage: 10 },
      drawdownLadder: [
        '0-5%: normal tier settings',
        '5-10%: risk x0.75, A1/A2 setups only',
        '10-15%: risk x0.5, no leverage sleeve',
        '15-20%: risk x0.25, spot only, one position',
        'over 20%: stop and review',
      ],
      sizingFormula: 'position notional = (budget x risk%) / stop distance%; risk stays constant',
      kellyPolicy: 'quarter-Kelly is treated as an upper bound, never a target',
    },
    traderContext: {
      quoteCurrency: 'USDT',
      riskTier: settings.riskTier || 'low',
      usdtBudgetRecorded: state.portfolio.some((h) => ['USDT', 'USDC', 'DAI'].includes(String(h.symbol).toUpperCase())),
      holdings: state.portfolio.map((h) => ({ symbol: h.symbol, sleeve: h.sleeve, amount: h.amount })),
      watchlist: state.watchlist.map((c) => c.symbol),
      alerts: state.alerts.length,
      journalEntries: journal.length,
      journalClosed: journal.filter((e) => ['win', 'loss', 'breakeven'].includes(e.outcome)).length,
    },
    referenceLibrary: references,
    market: {
      fearGreed: fng,
      topTen: (top || []).map((r) => ({
        symbol: String(r.symbol || '').toUpperCase(),
        price: r.current_price,
        change24h: r.price_change_percentage_24h,
        fromAth: r.ath_change_percentage,
      })),
    },
  };
}

export const LEARN_SYSTEM = `You are documenting a live crypto trading panel called Nima for the trader who
owns it, and your output is saved into that panel's own reference library — which its analysis engine reads
on every signal. Accuracy therefore matters more than completeness, and a confident wrong statement is worse
than an admitted gap.

You are given a machine-generated inventory of the running system: its pages, models, data sources, measured
data depth, database tables and the trader's current context. Treat that inventory as ground truth. Use web
search for anything about the wider market or current best practice, and cite sources inline as plain URLs.

Write in the same voice as the existing library: direct, operational, tables where they help, no filler, no
marketing language. British spelling.

# Hard rules about numbers
- Every rule value (risk per trade, leverage cap, position limits, reward:risk minimum, sleeve split, drawdown
  ladder steps) MUST be quoted from the \`moneyRules\` block in the inventory. Do not recall them from memory
  and do not round them. If a value is not in the inventory, do not state one.
- Every fact about data depth, sources, models or database contents MUST come from the inventory.
- The manual documents the software and how to operate it. Do **not** put the trader's balances or holdings in
  it — those change daily and would make the document wrong within a week. Refer to "your USDT budget" in the
  abstract instead.
- The briefing may reference the holdings and watch list, because it is explicitly a dated snapshot.`;

export const LEARN_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['manual', 'briefing', 'summary'],
  properties: {
    manual: {
      type: 'string',
      description:
        'A complete markdown operating manual for the panel: what each page is for, how a signal is produced ' +
        'end to end, which data source feeds what, the measured data limits and what they mean for trading ' +
        'decisions, how money management and the sleeves work, what the panel cannot see, and the workflow to ' +
        'follow for a trade from idea to journal review. Use ## sections and tables. 1200-2500 words.',
    },
    briefing: {
      type: 'string',
      description:
        'A markdown briefing on the current market and the trader\'s actual position: regime read, what the ' +
        'Fear & Greed level and the top-coin drawdowns imply, anything researched from the web that matters ' +
        'this week, and the concrete implications for the holdings and watch list listed in the inventory. ' +
        'Cite sources as URLs. 500-1200 words.',
    },
    summary: {
      type: 'string',
      description: 'Two or three sentences on what was written and what the trader should read first.',
    },
  },
};
