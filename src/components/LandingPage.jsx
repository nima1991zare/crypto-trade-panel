import { useState } from 'react';
import Icon, { Spinner } from './Icons.jsx';
import WalletSummary from './WalletSummary.jsx';
import { QuickBadge } from './InvestPicks.jsx';
import { EmptyState } from './Skeleton.jsx';
import { api } from '../lib/api.js';
import { useWatchlist } from '../lib/portfolio.js';

export default function LandingPage({ onOpenCoin, onNavigate }) {
  return (
    <div className="grid gap-5 xl:grid-cols-3">
      <div className="space-y-5 xl:col-span-2">
        <WalletSummary onOpenCoin={onOpenCoin} onNavigate={onNavigate} />
      </div>
      <div className="xl:col-span-1">
        <WatchlistSignals onOpenCoin={onOpenCoin} onNavigate={onNavigate} />
      </div>
    </div>
  );
}

function WatchlistSignals({ onOpenCoin, onNavigate }) {
  const [watchlist] = useWatchlist();
  // The whole watch list, not a top-3 slice. Requests still run sequentially,
  // so a long list costs time, not parallel rate-limit failures.
  const top = watchlist;
  const [signals, setSignals] = useState({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const run = async () => {
    setLoading(true);
    setError(null);
    // Sequential on purpose: gentler on both the API budget and CoinGecko limits.
    for (const coin of top) {
      try {
        const out = await api.quickSignals({ coinId: coin.id, name: coin.name, symbol: coin.symbol });
        setSignals((s) => ({ ...s, [coin.id]: out }));
      } catch (err) {
        setError(err.message);
        setSignals((s) => ({ ...s, [coin.id]: { error: err.message } }));
      }
    }
    setLoading(false);
  };

  return (
    <section className="neu-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">Watch-list signals</h2>
          <p className="text-[11px] text-muted-foreground">
            {top.length ? `All ${top.length} coins on your watch list` : 'Your watch list'} · 1H / 4H / 1W / 1M
          </p>
        </div>
        <button
          type="button"
          onClick={run}
          disabled={loading || !top.length}
          className="neu-btn-primary focus-ring flex items-center gap-1.5 px-2.5 py-1.5 text-xs"
        >
          {loading ? <Spinner className="h-3.5 w-3.5" /> : <Icon name="chart" className="h-3.5 w-3.5" />}
          Get signals
        </button>
      </div>

      <div className="mt-3 space-y-3">
        {!top.length ? (
          <EmptyState
            icon={<Icon name="crypto" className="h-5 w-5 text-muted-foreground" />}
            title="Your watch list is empty"
            hint="Add the coins you actually follow and get a three-timeframe read on demand."
            action={
              <button
                type="button"
                onClick={() => onNavigate?.('crypto')}
                className="neu-btn focus-ring px-3 py-1.5 text-xs font-medium"
              >
                Add coins on the Crypto page
              </button>
            }
          />
        ) : null}

        {top.map((coin) => {
          const out = signals[coin.id];
          return (
            <div key={coin.id} className="neu-inset p-2.5">
              <div className="flex items-center gap-2">
                {coin.image ? (
                  <img src={coin.image} alt="" className="h-6 w-6 rounded-full" />
                ) : (
                  <div className="flex h-6 w-6 items-center justify-center rounded-full bg-surface text-[10px]">
                    {coin.symbol?.slice(0, 2)}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => onOpenCoin?.(coin)}
                  className="focus-ring flex min-h-[24px] min-w-0 flex-1 flex-col justify-center rounded text-left"
                >
                  <p className="truncate text-xs font-semibold">
                    {coin.symbol} <span className="text-muted-foreground">{coin.name}</span>
                  </p>
                </button>
              </div>

              {out?.timeframes ? (
                <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                  {/* Older cached payloads have no 1h key — the badge just skips it. */}
                  {['1h', '4h', '1w', '1M']
                    .filter((tf) => out.timeframes[tf])
                    .map((tf) => (
                      <QuickBadge key={tf} tf={tf} data={out.timeframes[tf]} />
                    ))}
                </div>
              ) : out?.error ? (
                <p className="mt-2 text-[11px] text-destructive">{out.error}</p>
              ) : loading ? (
                <p className="mt-2 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <Spinner className="h-3 w-3" /> waiting…
                </p>
              ) : (
                <p className="mt-2 text-[11px] text-muted-foreground">Press “Get signals” for a read.</p>
              )}
            </div>
          );
        })}

        {error ? (
          <p role="alert" className="text-[11px] text-destructive">
            {error}
          </p>
        ) : null}
      </div>
    </section>
  );
}
