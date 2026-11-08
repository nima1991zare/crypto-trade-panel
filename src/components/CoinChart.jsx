import { useEffect, useRef, useState } from 'react';
import Icon, { Spinner } from './Icons.jsx';
import TradingViewChart from './TradingViewChart.jsx';
import NimaChart from './NimaChart.jsx';
import { useSetting } from '../lib/settings.js';
import SignalResults from './SignalResults.jsx';
import AnalysisChart from './AnalysisChart.jsx';
import AlertModal from './AlertModal.jsx';
import { AnalysisSkeleton } from './Skeleton.jsx';
import StreamingProgress from './StreamingProgress.jsx';
import { api } from '../lib/api.js';
import useStreamingAnalysis from '../lib/useStreamingAnalysis.js';
import { useActiveInterval } from '../lib/pageActive.js';
import { compact, money, pct, pctClass, timeAgo } from '../lib/format.js';

export const ANALYSIS_TIMEFRAMES = [
  { id: '15m', label: '15M', hint: '+ 1H & 4H context' },
  { id: '1h', label: '1H', hint: '+ 4H & 1D context' },
  { id: '4h', label: '4H', hint: '+ 1D & 1W context' },
  { id: '1w', label: '1 week', hint: '+ 1M context' },
  { id: '2w', label: '2 weeks', hint: '+ 1M context' },
  { id: '1mo', label: '1 month', hint: 'standalone' },
];

const STUDY_KEYS = ['EMA', 'RSI', 'MACD'];

export default function CoinChart({ coin, onBack }) {
  const symbol = (coin.symbol || '').toUpperCase();
  const [studies, setStudies] = useState([]);
  const [fullscreen, setFullscreen] = useState(false);
  const [sentiment, setSentiment] = useState(null);
  const [market, setMarket] = useState(null);
  const [timeframe, setTimeframe] = useState('4h');
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState(null);
  const {
    run: runStream,
    cancel,
    stages,
    partial,
    result,
    error: streamError,
    loading,
    setResult,
  } = useStreamingAnalysis();
  const [alertOpen, setAlertOpen] = useState(false);
  const [logged, setLogged] = useState(false);
  const [tv, setTv] = useState(undefined); // undefined = resolving, null = no pair
  // Which chart engine to use. Nima's own chart is the default because its
  // drawings are stored in the database and survive a refresh.
  const [engine, setEngine] = useSetting('chartEngine', 'nima');
  const timerRef = useRef(null);

  // Resolve a TradingView symbol that actually exists. ~20% of top-20 coins have
  // no BINANCE:<SYM>USDT pair, and the widget renders blank for those.
  useEffect(() => {
    let alive = true;
    setTv(undefined);
    api
      .tvSymbol(symbol, coin.id)
      .then((r) => alive && setTv(r?.tvSymbol || null))
      .catch(() => alive && setTv(null));
    return () => {
      alive = false;
    };
  }, [symbol, coin.id]);

  // Live numbers refresh on their own schedule — this never touches the chart,
  // so drawings are unaffected by data refreshes.
  useActiveInterval(() => {
    api
      .sentiment(symbol)
      .then(setSentiment)
      .catch(() => {});
    api
      .markets({ ids: [coin.id] })
      .then((rows) => setMarket(rows?.[0] || null))
      .catch(() => {});
  }, 60000);

  useEffect(() => {
    if (!loading) {
      clearInterval(timerRef.current);
      return undefined;
    }
    setElapsed(0);
    timerRef.current = setInterval(() => setElapsed((e) => e + 1), 1000);
    return () => clearInterval(timerRef.current);
  }, [loading]);

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && setFullscreen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const toggleStudy = (name) =>
    setStudies((list) => (list.includes(name) ? list.filter((s) => s !== name) : [...list, name]));

  const analyse = async (force = false) => {
    setError(null);
    setLogged(false);
    const out = await runStream({ coinId: coin.id, name: coin.name, symbol, timeframe, force });
    // If streaming is unavailable for any reason, fall back to the plain route.
    if (!out && !loading) {
      try {
        setResult(await api.analyzeCoin({ coinId: coin.id, name: coin.name, symbol, timeframe, force }));
      } catch (err) {
        setError(err.message);
      }
    }
  };

  const logToJournal = async () => {
    if (!result) return;
    try {
      await api.journalAdd({
        source: 'Crypto chart',
        asset: result.asset || `${symbol}/USDT`,
        coinId: coin.id,
        symbol,
        timeframe: result.timeframe || timeframe,
        warning: result.warning || null,
        buy_sell: result.buy_sell,
        long_short: result.long_short,
        outcome: 'open',
        note: '',
      });
      setLogged(true);
    } catch (err) {
      setError(err.message);
    }
  };

  const fng = sentiment?.fearGreed;
  const deriv = sentiment?.derivatives;

  return (
    <div className="space-y-5">
      {/* ------------------------------------------------------------ header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <button type="button" onClick={onBack} className="neu-btn focus-ring p-2" aria-label="Back to coin list">
            <Icon name="arrowLeft" className="h-4 w-4" />
          </button>
          {coin.image ? (
            <img src={coin.image} alt="" className="h-9 w-9 rounded-full shadow-neu-xs" />
          ) : (
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-surface text-xs shadow-neu-xs">
              {symbol.slice(0, 2)}
            </div>
          )}
          <div className="min-w-0">
            <p className="truncate text-base font-semibold">{coin.name}</p>
            <p className="stat-value text-xs text-muted-foreground">{symbol}/USDT</p>
          </div>
          {market ? (
            <div className="ml-2 hidden sm:block">
              <p className="stat-value text-base">{money(market.current_price)}</p>
              <p className={`stat-value text-xs ${pctClass(market.price_change_percentage_24h)}`}>
                {pct(market.price_change_percentage_24h)} 24h
              </p>
            </div>
          ) : null}
        </div>

        <button
          type="button"
          onClick={() => setAlertOpen(true)}
          className="neu-btn focus-ring flex items-center gap-2 px-3 py-2 text-xs font-medium"
        >
          <Icon name="alerts" className="h-4 w-4" />
          Set alert
        </button>
      </div>

      {/* --------------------------------------------------------- sentiment */}
      <div className="grid gap-3 sm:grid-cols-3">
        <SentimentCard
          label="Fear & Greed"
          value={fng ? String(fng.value) : '—'}
          sub={fng?.label || 'loading…'}
          valueClass={fngColor(fng?.value)}
        />
        <SentimentCard
          label="Funding rate"
          value={
            deriv?.fundingRatePercent === null || deriv?.fundingRatePercent === undefined
              ? '—'
              : `${deriv.fundingRatePercent}%`
          }
          sub={deriv ? `${deriv.fundingBias}${deriv.market ? ` · ${deriv.market}` : ''}` : 'no perp data'}
          valueClass={
            deriv?.fundingRatePercent > 0 ? 'text-gain' : deriv?.fundingRatePercent < 0 ? 'text-loss' : ''
          }
        />
        <SentimentCard
          label="Open interest"
          value={deriv?.openInterestUsd ? compact(deriv.openInterestUsd) : '—'}
          sub={deriv?.symbol || 'perpetual'}
        />
      </div>

      {/* ------------------------------------------------------------- chart */}
      <div className={fullscreen ? 'fixed inset-0 z-40 flex flex-col bg-background p-4' : 'neu-card p-3'}>
        {/* Chart engine switch. Nima's chart keeps your drawings in the database;
            the TradingView embed cannot, because they live inside its iframe. */}
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setEngine('nima')}
              aria-pressed={engine === 'nima'}
              className={`${engine === 'nima' ? 'neu-toggle-on' : 'neu-toggle'} focus-ring px-2.5 py-1 text-xs font-medium`}
            >
              Nima chart
            </button>
            <button
              type="button"
              onClick={() => setEngine('tradingview')}
              aria-pressed={engine === 'tradingview'}
              disabled={!tv}
              title={tv ? 'TradingView embed' : 'No TradingView pair exists for this coin'}
              className={`${engine === 'tradingview' ? 'neu-toggle-on' : 'neu-toggle'} focus-ring px-2.5 py-1 text-xs font-medium disabled:opacity-40`}
            >
              TradingView
            </button>
          </div>
          <span className="text-[11px] text-muted-foreground">
            {engine === 'nima'
              ? 'Live candles · your drawings are saved to the database'
              : 'Drawings live inside the TradingView iframe and are lost on reload'}
          </span>
        </div>

        <div className={`mb-2 flex flex-wrap items-center justify-between gap-2 ${engine === 'nima' ? 'hidden' : ''}`}>
          <div className="flex flex-wrap items-center gap-1.5">
            {/* Study toggles only apply to the TradingView widget. */}
            {(tv ? STUDY_KEYS : []).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => toggleStudy(s)}
                aria-pressed={studies.includes(s)}
                className={`${
                  studies.includes(s) ? 'neu-toggle-on' : 'neu-toggle'
                } focus-ring px-2.5 py-1 text-xs font-medium`}
              >
                {s}
              </button>
            ))}
            {tv ? (
              <span className="ml-1 hidden items-center gap-1 text-[11px] text-muted-foreground lg:flex">
                <Icon name="info" className="h-3 w-3" />
                Change the interval and draw inside the chart — your lines are kept.
              </span>
            ) : null}
          </div>
          <button
            type="button"
            onClick={() => setFullscreen((v) => !v)}
            className="neu-btn focus-ring flex items-center gap-1.5 px-2.5 py-1 text-xs"
          >
            <Icon name="expand" className="h-3.5 w-3.5" />
            {fullscreen ? 'Exit fullscreen' : 'Fullscreen'}
          </button>
        </div>

        {engine === 'nima' || !tv ? (
          <NimaChart
            coin={coin}
            initialTimeframe="4h"
            className={fullscreen ? 'flex-1' : ''}
            fullscreen={fullscreen}
          />
        ) : tv === undefined ? (
          <div className={`neu-inset flex items-center justify-center ${fullscreen ? 'flex-1' : 'h-[520px]'}`}>
            <Spinner className="h-5 w-5 text-muted-foreground" />
          </div>
        ) : (
          <TradingViewChart
            symbol={tv}
            poolKey={`main-${symbol}`}
            interval="240"
            studies={studies}
            fullscreen={fullscreen}
            className={fullscreen ? 'flex-1' : 'h-[520px]'}
          />
        )}
      </div>

      {/* ---------------------------------------------------------- analysis */}
      <div className="neu-card p-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold">Signal Analysis</h2>
            <p className="text-xs text-muted-foreground">
              Reads your reference playbook against live candles, indicators, funding and news.
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs">
              <span className="mb-1 block text-muted-foreground">Timeframe</span>
              <select
                value={timeframe}
                onChange={(e) => setTimeframe(e.target.value)}
                className="neu-input focus-ring text-xs"
              >
                {ANALYSIS_TIMEFRAMES.map((t) => (
                  <option key={t.id} value={t.id} className="bg-surface">
                    {t.label} {t.hint}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={() => analyse(false)}
              disabled={loading}
              className="neu-btn-primary focus-ring flex items-center gap-2 px-4 py-2 text-xs"
            >
              {loading ? <Spinner /> : <Icon name="chart" className="h-4 w-4" />}
              {loading ? 'Analysing…' : 'Analyze'}
            </button>
          </div>
        </div>

        {error || streamError ? (
          <p role="alert" className="neu-inset mt-3 border-destructive/30 p-3 text-xs text-destructive">
            {error || streamError}
          </p>
        ) : null}

        <div className="mt-4">
          {loading ? (
            <div className="space-y-4">
              <StreamingProgress stages={stages} partial={partial} elapsed={elapsed} onCancel={cancel} />
              <AnalysisSkeleton elapsed={elapsed} />
            </div>
          ) : null}

          {!loading && result ? (
            <div className="space-y-4">
              {result.cached ? (
                <p className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                  <Icon name="info" className="h-3.5 w-3.5" />
                  Cached result from {timeAgo(new Date(result.cachedAt).toISOString())} — free and instant.
                  <button
                    type="button"
                    onClick={() => analyse(true)}
                    className="neu-btn focus-ring px-2 py-0.5 font-medium"
                  >
                    Re-run fresh
                  </button>
                </p>
              ) : null}

              {/* The analysis drawn on the chart: mapped supports/resistances,
                  channel, trendlines and the expected forward path. */}
              <AnalysisChart coin={coin} result={result} />

              <SignalResults result={result} />

              <button
                type="button"
                onClick={logToJournal}
                disabled={logged}
                className="neu-btn focus-ring flex items-center gap-2 px-3 py-2 text-xs font-medium"
              >
                <Icon name={logged ? 'check' : 'journal'} className="h-4 w-4" />
                {logged ? 'Logged to Journal' : 'Log this signal to Journal'}
              </button>
            </div>
          ) : null}

          {!loading && !result && !error ? (
            <p className="text-xs text-muted-foreground">
              Pick a timeframe and press Analyze. Higher timeframes are pulled in automatically for
              top-down context.
            </p>
          ) : null}
        </div>
      </div>

      {alertOpen ? <AlertModal coin={coin} onClose={() => setAlertOpen(false)} /> : null}
    </div>
  );
}

function SentimentCard({ label, value, sub, valueClass = '' }) {
  return (
    <div className="neu-card p-3.5">
      <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={`stat-value mt-0.5 text-lg ${valueClass}`}>{value}</p>
      <p className="truncate text-[11px] text-muted-foreground">{sub}</p>
    </div>
  );
}

function fngColor(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '';
  if (n <= 25) return 'text-loss';
  if (n <= 45) return 'text-secondary';
  if (n <= 55) return 'text-muted-foreground';
  if (n <= 75) return 'text-gain';
  return 'text-primary-soft';
}
