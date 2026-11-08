import { useCallback, useEffect, useRef, useState } from 'react';
import Icon, { Spinner } from './Icons.jsx';
import CoinTable, { toCoin } from './CoinTable.jsx';
import CoinChart from './CoinChart.jsx';
import { api } from '../lib/api.js';
import { mergeCoinResults, searchLocalCoins } from '../lib/coinlist.js';
import { useActiveInterval } from '../lib/pageActive.js';
import {
  addToWatchlist,
  removeFromWatchlist,
  reorderWatchlist,
  useWatchlist,
} from '../lib/portfolio.js';

const REFRESH_MS = 60000;

export default function CryptoPage({ initialCoin, onInitialConsumed }) {
  const [chartCoin, setChartCoin] = useState(initialCoin || null);

  useEffect(() => {
    if (initialCoin) {
      setChartCoin(initialCoin);
      onInitialConsumed?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialCoin?.id]);

  if (chartCoin) return <CoinChart coin={chartCoin} onBack={() => setChartCoin(null)} />;

  return (
    <div className="space-y-5">
      <WatchlistSection onOpenChart={setChartCoin} />
      <UniversalSection onOpenChart={setChartCoin} />
    </div>
  );
}

function Section({ title, subtitle, children, right, defaultOpen = true }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="neu-card">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="focus-ring flex min-h-[24px] min-w-0 items-center gap-2 rounded-xl text-left"
        >
          <Icon
            name="chevronDown"
            className={`h-4 w-4 text-muted-foreground transition-transform ${open ? '' : '-rotate-90'}`}
          />
          <span className="min-w-0">
            <span className="block text-sm font-semibold">{title}</span>
            <span className="block text-[11px] text-muted-foreground">{subtitle}</span>
          </span>
        </button>
        {right}
      </div>
      {open ? <div className="px-4 pb-4">{children}</div> : null}
    </section>
  );
}

function useMarkets(ids, { sparkline = true, perPage = 20 } = {}) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const idsKey = ids ? ids.join(',') : 'top';

  const load = useCallback(async () => {
    if (ids && ids.length === 0) {
      setRows([]);
      setLoading(false);
      return;
    }
    try {
      const data = await api.markets({ ids: ids || undefined, perPage, sparkline });
      setRows(Array.isArray(data) ? data : []);
      setError(null);
    } catch (err) {
      // keep whatever we already have — CoinGecko rate limits come and go
      setError(err.message);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey, perPage, sparkline]);

  useActiveInterval(load, REFRESH_MS);

  return { rows, loading, error, reload: load };
}

function RefreshButton({ loading, onClick }) {
  return (
    <button type="button" onClick={onClick} className="neu-btn focus-ring flex items-center gap-1.5 px-2.5 py-1.5 text-xs">
      {loading ? <Spinner className="h-3.5 w-3.5" /> : <Icon name="refresh" className="h-3.5 w-3.5" />}
      Refresh
    </button>
  );
}

function UniversalSection({ onOpenChart }) {
  const { rows, loading, error, reload } = useMarkets(null, { sparkline: true, perPage: 20 });

  return (
    <Section
      title="Universal"
      subtitle="Top 20 by market cap · refreshes every minute"
      right={<RefreshButton loading={loading} onClick={reload} />}
    >
      {error && rows.length ? (
        <p className="mb-2 text-[11px] text-secondary">Live update delayed ({error}) — showing last data.</p>
      ) : null}
      <CoinTable coins={rows} loading={loading} error={error} onOpenChart={onOpenChart} />
    </Section>
  );
}

function WatchlistSection({ onOpenChart }) {
  const [watchlist] = useWatchlist();
  const ids = watchlist.map((c) => c.id);
  const { rows, loading, error, reload } = useMarkets(ids, {
    sparkline: true,
    perPage: Math.max(1, ids.length),
  });

  // keep the user's manual order, not market-cap order
  const ordered = watchlist
    .map(
      (c) => rows.find((r) => r.id === c.id) || { id: c.id, name: c.name, symbol: c.symbol, image: c.image }
    )
    .filter(Boolean);

  return (
    <Section
      title="Watch list"
      subtitle="Your coins, in your order · drag to rearrange"
      right={<RefreshButton loading={loading} onClick={reload} />}
    >
      <div className="mb-4">
        <CoinSearch onPick={(coin) => addToWatchlist(coin)} placeholder="Add a coin to your watch list…" />
      </div>
      <CoinTable
        coins={ordered}
        loading={loading && !ordered.length}
        error={error}
        onOpenChart={onOpenChart}
        onRemove={removeFromWatchlist}
        onReorder={reorderWatchlist}
        emptyMessage="No coins on your watch list yet — search above to add your first one."
      />
    </Section>
  );
}

/** Debounced CoinGecko search (proxied through our cache). */
export function CoinSearch({ onPick, placeholder = 'Search a coin…', autoFocus = false }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  // The search proxy shares CoinGecko's free rate limit with the price and
  // market polls, so it does fail. It must never fail silently: without a
  // dropdown and without a message there is no way to add a holding at all.
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const timer = useRef(null);
  const boxRef = useRef(null);

  useEffect(() => {
    clearTimeout(timer.current);
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      setFailed(false);
      setLoading(false);
      return undefined;
    }
    // Majors resolve instantly from the bundled list, so USDT and the top coins
    // can always be added even with the upstream down.
    const local = searchLocalCoins(q);
    setResults(local);
    if (local.length) setOpen(true);
    setLoading(true);
    timer.current = setTimeout(async () => {
      try {
        const data = await api.search(q);
        setResults(mergeCoinResults(local, Array.isArray(data) ? data : []));
        setFailed(false);
        setOpen(true);
      } catch {
        // Keep whatever the local list found and tell the user the rest of the
        // universe is unreachable.
        setResults(local);
        setFailed(true);
        setOpen(true);
      } finally {
        setLoading(false);
      }
    }, 350);
    return () => clearTimeout(timer.current);
  }, [query, attempt]);

  useEffect(() => {
    const onClick = (e) => {
      if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  return (
    <div ref={boxRef} className="relative">
      <div className="neu-inset flex items-center gap-2 px-3 py-2">
        <Icon name="search" className="h-4 w-4 shrink-0 text-muted-foreground" />
        <input
          value={query}
          autoFocus={autoFocus}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => results.length && setOpen(true)}
          placeholder={placeholder}
          className="w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground/70"
        />
        {loading ? <Spinner className="h-3.5 w-3.5 text-muted-foreground" /> : null}
      </div>

      {open && (results.length || (!loading && query.trim().length >= 2)) ? (
        <div className="neu-card absolute z-30 mt-2 max-h-72 w-full overflow-y-auto p-1">
          {results.length ? (
            <ul>
              {results.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => {
                      onPick(c);
                      setQuery('');
                      setResults([]);
                      setOpen(false);
                      setFailed(false);
                    }}
                    className="focus-ring flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm hover:bg-white/[0.04]"
                  >
                    {c.image ? (
                      <img src={c.image} alt="" className="h-5 w-5 rounded-full" />
                    ) : (
                      <span className="stat-value grid h-5 w-5 shrink-0 place-items-center rounded-full bg-white/[0.06] text-[9px] text-muted-foreground">
                        {c.symbol.slice(0, 2)}
                      </span>
                    )}
                    <span className="min-w-0 flex-1 truncate">{c.name}</span>
                    <span className="stat-value text-[11px] text-muted-foreground">{c.symbol}</span>
                    {c.rank ? <span className="text-[11px] text-muted-foreground/60">#{c.rank}</span> : null}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}

          {failed ? (
            // Secondary colour: this is a warning, not a loss.
            <div className="border-t border-white/[0.06] px-2.5 py-2 first:border-0">
              <p className="text-[11px] text-secondary">
                Coin search is rate-limited right now, so only the built-in majors are
                listed{results.length ? '' : ' (no match there)'}.
              </p>
              <button
                type="button"
                onClick={() => setAttempt((n) => n + 1)}
                className="neu-btn focus-ring mt-1.5 px-2 py-1 text-[11px]"
              >
                Try the full list again
              </button>
            </div>
          ) : null}

          {!failed && !results.length && !loading ? (
            <p className="px-2.5 py-2 text-[11px] text-muted-foreground">
              No coin matches “{query.trim()}”.
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export { toCoin };
