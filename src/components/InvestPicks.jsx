import { useCallback, useEffect, useState } from 'react';
import Icon, { Spinner } from './Icons.jsx';
import TradingViewChart from './TradingViewChart.jsx';
import { SkeletonRows } from './Skeleton.jsx';
import { api } from '../lib/api.js';
import { money, pct, pctClass, timeAgo } from '../lib/format.js';
import { useActiveInterval } from '../lib/pageActive.js';

export const INVEST_TAG = {
  very_good: { label: 'Very good', className: 'text-gain border-gain/35' },
  good: { label: 'Good', className: 'text-primary-soft border-primary/35' },
  no_action: { label: 'No action', className: 'text-muted-foreground border-border' },
  sell: { label: 'Sell', className: 'text-loss border-loss/35' },
};

export const VERDICT_TAG = {
  strong_buy: { label: 'Strong buy', className: 'text-gain border-gain/35' },
  accumulate: { label: 'Accumulate', className: 'text-gain border-gain/35' },
  hold: { label: 'Hold', className: 'text-primary-soft border-primary/35' },
  reduce: { label: 'Reduce', className: 'text-secondary border-secondary/35' },
  sell: { label: 'Sell', className: 'text-loss border-loss/35' },
  avoid: { label: 'Avoid', className: 'text-loss border-loss/35' },
};

// Deliberately longer than the server's 60-minute cache window would require, so
// an automatic refresh normally lands on the cached answer and costs nothing.
// A paid re-run only happens when you press Refresh.
const REFRESH_MS = 30 * 60 * 1000;

export function InvestPicksList({ title = 'Good to invest', onOpenCoin }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [detail, setDetail] = useState(null);

  const load = useCallback(async (force = false) => {
    setLoading(true);
    try {
      const out = await api.invest({ action: 'picks', force });
      setData(out);
      setError(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  // Never poll a paid endpoint while hidden or on a page you are not looking at.
  useActiveInterval(() => load(), REFRESH_MS);

  return (
    <section className="neu-card">
      <div className="flex flex-wrap items-center justify-between gap-2 p-4">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">{title}</h2>
          <p className="truncate text-[11px] text-muted-foreground">
            {data?.marketMood || 'Long-term spot ranking of the top coins'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => load(true)}
          className="neu-btn focus-ring flex items-center gap-1.5 px-2.5 py-1.5 text-xs"
        >
          {loading ? <Spinner className="h-3.5 w-3.5" /> : <Icon name="refresh" className="h-3.5 w-3.5" />}
          Refresh
        </button>
      </div>

      <div className="px-4 pb-4">
        {loading && !data ? <SkeletonRows rows={6} className="h-10" /> : null}

        {error && !data ? (
          <p role="alert" className="neu-inset border-destructive/30 p-3 text-xs text-destructive">
            {error}
          </p>
        ) : null}

        {data?.picks?.length ? (
          <ul className="space-y-2">
            {data.picks.map((p) => {
              const tag = INVEST_TAG[p.verdict] || INVEST_TAG.no_action;
              return (
                <li key={`${p.coin}-${p.name}`}>
                  <button
                    type="button"
                    onClick={() => setDetail(p)}
                    className="neu-inset focus-ring flex w-full items-center gap-3 p-2.5 text-left transition hover:border-primary/30"
                  >
                    {p.image ? (
                      <img src={p.image} alt="" className="h-7 w-7 shrink-0 rounded-full" />
                    ) : (
                      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-surface text-[10px]">
                        {p.coin?.slice(0, 2)}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="stat-value text-xs font-semibold">{p.coin}</span>
                        <span className="truncate text-[11px] text-muted-foreground">{p.name}</span>
                      </div>
                      <p className="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground">{p.reason}</p>
                    </div>
                    <div className="shrink-0 text-right">
                      <span className={`neu-pill border text-[10px] font-semibold ${tag.className}`}>
                        {tag.label}
                      </span>
                      <span className="stat-value mt-1 block text-[11px] text-muted-foreground">
                        {money(p.price)}
                      </span>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : null}

        {data?.cached ? (
          <p className="mt-3 text-[11px] text-muted-foreground">
            Cached {timeAgo(new Date(data.cachedAt).toISOString())} · refreshes every 10 minutes
          </p>
        ) : null}
      </div>

      {detail ? <PickDetailModal pick={detail} onClose={() => setDetail(null)} onOpenCoin={onOpenCoin} /> : null}
    </section>
  );
}

export function PickDetailModal({ pick, onClose, onOpenCoin }) {
  const [verdict, setVerdict] = useState(null);
  const [quick, setQuick] = useState(null);
  const [news, setNews] = useState([]);
  const [error, setError] = useState(null);

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (!pick.coinId) {
      setError('This coin is not linked to a CoinGecko id, so it cannot be analysed in detail.');
      return undefined;
    }
    let alive = true;
    api
      .invest({ action: 'coin', coinId: pick.coinId, symbol: pick.coin })
      .then((d) => alive && setVerdict(d))
      .catch((e) => alive && setError(e.message));
    api
      .quickSignals({ coinId: pick.coinId, name: pick.name, symbol: pick.coin })
      .then((d) => alive && setQuick(d))
      .catch(() => {});
    api
      .newsRated()
      .then((d) => {
        if (!alive) return;
        setNews(
          (d?.items || [])
            .filter((i) => i.rating && (i.rating.coin === pick.coin || i.rating.coin === 'MARKET'))
            .slice(0, 5)
        );
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [pick.coinId, pick.coin, pick.name]);

  const tag = VERDICT_TAG[verdict?.verdict] || null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-scrim/80 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${pick.name} investment detail`}
        onClick={(e) => e.stopPropagation()}
        className="neu-card my-6 w-full max-w-3xl p-5"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            {pick.image ? <img src={pick.image} alt="" className="h-10 w-10 rounded-full shadow-neu-xs" /> : null}
            <div>
              <p className="text-base font-semibold">
                {pick.name} <span className="stat-value text-sm text-muted-foreground">{pick.coin}</span>
              </p>
              <p className="stat-value text-xs text-muted-foreground">
                {money(pick.price)} <span className={pctClass(pick.change24h)}>{pct(pick.change24h)}</span>
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {onOpenCoin && pick.coinId ? (
              <button
                type="button"
                onClick={() => {
                  onOpenCoin({ id: pick.coinId, name: pick.name, symbol: pick.coin, image: pick.image });
                  onClose();
                }}
                className="neu-btn focus-ring px-2.5 py-1.5 text-xs"
              >
                Open chart
              </button>
            ) : null}
            <button type="button" onClick={onClose} aria-label="Close" className="neu-btn focus-ring p-1.5">
              <Icon name="close" className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="mt-4">
          <TradingViewChart
            symbol={`BINANCE:${pick.coin}USDT`}
            poolKey={`pick-${pick.coin}`}
            interval="W"
            className="h-64"
          />
        </div>

        {quick?.timeframes ? (
          <div className="mt-4 grid grid-cols-3 gap-2">
            {['4h', '1w', '1M'].map((tf) => (
              <QuickBadge key={tf} tf={tf} data={quick.timeframes[tf]} />
            ))}
          </div>
        ) : null}

        {error ? (
          <p role="alert" className="neu-inset mt-4 border-destructive/30 p-3 text-xs text-destructive">
            {error}
          </p>
        ) : null}

        {!verdict && !error ? (
          <div className="mt-4">
            <SkeletonRows rows={4} />
          </div>
        ) : null}

        {verdict ? (
          <div className="mt-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              {tag ? (
                <span className={`neu-pill border text-xs font-semibold ${tag.className}`}>{tag.label}</span>
              ) : null}
              <span className="neu-pill text-xs text-accent">{verdict.categoryLabel}</span>
              <span className="text-xs text-muted-foreground">Horizon: {verdict.horizon}</span>
            </div>
            <p className="text-sm leading-relaxed text-muted-foreground">{verdict.reason}</p>
            <ul className="space-y-1.5">
              {(verdict.points || []).map((p) => (
                <li key={p} className="flex gap-2 text-xs text-muted-foreground">
                  <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-primary" />
                  {p}
                </li>
              ))}
            </ul>
            {verdict.suggestedAlert ? (
              <p className="neu-inset border-primary/25 p-2.5 text-xs text-primary-soft">
                Suggested alert: {verdict.suggestedAlert.direction} {money(verdict.suggestedAlert.price)} —{' '}
                {verdict.suggestedAlert.note}
              </p>
            ) : null}
          </div>
        ) : null}

        {news.length ? (
          <div className="mt-5 border-t border-border pt-4">
            <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Related news</p>
            <ul className="mt-2 space-y-1.5">
              {news.map((n) => (
                <li key={n.title} className="flex items-start gap-2 text-xs">
                  <span
                    className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full ${
                      n.rating.sentiment === 'bullish'
                        ? 'bg-gain'
                        : n.rating.sentiment === 'bearish'
                        ? 'bg-loss'
                        : 'bg-secondary'
                    }`}
                  />
                  <a
                    href={n.link}
                    target="_blank"
                    rel="noreferrer"
                    className="focus-ring text-muted-foreground hover:text-foreground hover:underline"
                  >
                    {n.title}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <p className="mt-4 text-[11px] text-muted-foreground">Long-term spot view. Size it so a 50% drawdown would not force a sale.</p>
      </div>
    </div>
  );
}

export function QuickBadge({ tf, data }) {
  const signal = data?.signal || 'neutral';
  const tone =
    signal === 'long' ? 'text-gain' : signal === 'short' ? 'text-loss' : 'text-muted-foreground';
  return (
    <div className="neu-inset p-2">
      <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{tf}</p>
      <p className={`text-xs font-bold ${tone}`}>{signal === 'neutral' ? 'NO TRADE' : signal.toUpperCase()}</p>
      {data?.note ? <p className="mt-0.5 text-[10px] leading-snug text-muted-foreground">{data.note}</p> : null}
    </div>
  );
}
