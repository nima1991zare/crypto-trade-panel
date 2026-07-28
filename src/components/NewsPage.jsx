import { useEffect, useMemo, useState } from 'react';
import Icon, { Spinner } from './Icons.jsx';
import { SkeletonRows } from './Skeleton.jsx';
import { api } from '../lib/api.js';
import { timeAgo } from '../lib/format.js';

const SENTIMENT = {
  bullish: { label: 'Bullish', className: 'text-gain border-gain/35', bar: 'bg-gain' },
  neutral: { label: 'Neutral', className: 'text-secondary border-secondary/35', bar: 'bg-secondary' },
  bearish: { label: 'Bearish', className: 'text-loss border-loss/35', bar: 'bg-loss' },
};

export default function NewsPage() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [filter, setFilter] = useState('');
  const [coinFilter, setCoinFilter] = useState(null);

  const load = async () => {
    setLoading(true);
    try {
      const out = await api.newsRated();
      setData(out);
      setError(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const items = useMemo(() => {
    const list = data?.items || [];
    const q = filter.trim().toLowerCase();
    return list.filter((i) => {
      if (coinFilter && i.rating?.coin !== coinFilter) return false;
      if (!q) return true;
      return `${i.title} ${i.source} ${i.rating?.coin || ''}`.toLowerCase().includes(q);
    });
  }, [data, filter, coinFilter]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <div className="neu-inset flex min-w-[220px] flex-1 items-center gap-2 px-3 py-2">
          <Icon name="search" className="h-4 w-4 text-muted-foreground" />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter headlines…"
            className="w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground/70"
          />
        </div>
        {coinFilter ? (
          <button
            type="button"
            onClick={() => setCoinFilter(null)}
            className="neu-toggle-on focus-ring flex items-center gap-1.5 px-2.5 py-2 text-xs"
          >
            {coinFilter}
            <Icon name="close" className="h-3 w-3" />
          </button>
        ) : null}
        <button type="button" onClick={load} className="neu-btn focus-ring flex items-center gap-1.5 px-3 py-2 text-xs">
          {loading ? <Spinner className="h-3.5 w-3.5" /> : <Icon name="refresh" className="h-3.5 w-3.5" />}
          Refresh
        </button>
      </div>

      {error ? (
        <p role="alert" className="neu-inset border-destructive/30 p-3 text-xs text-destructive">
          {error}
        </p>
      ) : null}

      <SentimentBoard summary={data?.summary} active={coinFilter} onPick={setCoinFilter} loading={loading && !data} />

      <section className="neu-card">
        <div className="p-4">
          <h2 className="text-sm font-semibold">Headlines</h2>
          <p className="text-[11px] text-muted-foreground">
            Classified by likely short-term price effect · Cointelegraph + CoinDesk
          </p>
        </div>
        <div className="px-4 pb-4">
          {loading && !data ? <SkeletonRows rows={8} className="h-10" /> : null}

          {!loading && !items.length ? (
            <p className="neu-well p-6 text-center text-xs text-muted-foreground">
              No headlines match that filter.
            </p>
          ) : null}

          <ul className="space-y-2">
            {items.map((item) => {
              const s = SENTIMENT[item.rating?.sentiment];
              return (
                <li key={item.title} className="neu-inset p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="neu-pill text-[10px] uppercase tracking-wide text-muted-foreground">
                      {item.source}
                    </span>
                    {item.rating ? (
                      <>
                        <button
                          type="button"
                          onClick={() => setCoinFilter(item.rating.coin)}
                          className="neu-btn focus-ring stat-value px-2 py-0.5 text-[10px]"
                        >
                          {item.rating.coin}
                        </button>
                        <span className={`neu-pill border text-[10px] font-semibold ${s?.className}`}>
                          {s?.label}
                        </span>
                      </>
                    ) : (
                      <span className="text-[10px] text-muted-foreground/70">unrated</span>
                    )}
                    <span className="stat-value ml-auto text-[10px] text-muted-foreground">
                      {timeAgo(item.date)}
                    </span>
                  </div>

                  <a
                    href={item.link}
                    target="_blank"
                    rel="noreferrer"
                    className="focus-ring mt-1.5 flex items-start gap-1.5 rounded text-sm hover:text-primary-soft hover:underline"
                  >
                    <span className="min-w-0 flex-1">{item.title}</span>
                    <Icon name="external" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  </a>

                  {item.rating?.reason ? (
                    <p className="mt-1 text-[11px] text-muted-foreground">{item.rating.reason}</p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      </section>
    </div>
  );
}

function SentimentBoard({ summary, active, onPick, loading }) {
  if (loading) {
    return (
      <section className="neu-card p-4">
        <SkeletonRows rows={4} className="h-8" />
      </section>
    );
  }
  if (!summary?.length) return null;

  return (
    <section className="neu-card p-4">
      <h2 className="text-sm font-semibold">Sentiment board</h2>
      <p className="text-[11px] text-muted-foreground">
        Headline balance per coin — click one to filter the list below
      </p>

      <ul className="mt-3 space-y-1.5">
        {summary.slice(0, 12).map((row) => {
          const total = row.total || 1;
          const isActive = active === row.coin;
          return (
            <li key={row.coin}>
              <button
                type="button"
                onClick={() => onPick(isActive ? null : row.coin)}
                className={`focus-ring flex w-full items-center gap-3 rounded-xl p-2 text-left transition ${
                  isActive
                    ? 'bg-background/70 shadow-neu-inset-sm border border-primary/25'
                    : 'border border-transparent shadow-neu-xs hover:border-primary/20'
                }`}
              >
                <span className="stat-value w-14 shrink-0 text-xs font-semibold">{row.coin}</span>
                <span className="flex h-2 flex-1 overflow-hidden rounded-full bg-background/80 shadow-neu-inset-sm">
                  <span className="bg-gain" style={{ width: `${(row.bullish / total) * 100}%` }} />
                  <span className="bg-secondary" style={{ width: `${(row.neutral / total) * 100}%` }} />
                  <span className="bg-loss" style={{ width: `${(row.bearish / total) * 100}%` }} />
                </span>
                <span className="stat-value w-24 shrink-0 text-right text-[11px] text-muted-foreground">
                  {row.bullish}/{row.neutral}/{row.bearish}
                </span>
                <span
                  className={`stat-value w-10 shrink-0 text-right text-xs ${
                    row.net > 0 ? 'text-gain' : row.net < 0 ? 'text-loss' : 'text-muted-foreground'
                  }`}
                >
                  {row.net > 0 ? '+' : ''}
                  {row.net}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
