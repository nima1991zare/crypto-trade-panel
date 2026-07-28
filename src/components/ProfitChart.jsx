import { useEffect, useMemo, useState } from 'react';
import Icon from './Icons.jsx';
import { EmptyState, Skeleton } from './Skeleton.jsx';
import { api } from '../lib/api.js';
import { money, pct, pctClass } from '../lib/format.js';
import { usePortfolio } from '../lib/portfolio.js';
import { CHART } from '../lib/theme.js';

const DAYS = 30;

/** Hand-drawn SVG area+line of portfolio profit over the last 30 days. */
export default function ProfitChart() {
  const [portfolio] = usePortfolio();
  const sized = portfolio.filter((h) => Number(h.amount) > 0 && Number(h.buyPrice) > 0);
  const [series, setSeries] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const idsKey = sized.map((h) => `${h.coinId}:${h.amount}:${h.buyPrice}`).join('|');

  useEffect(() => {
    if (!sized.length) {
      setSeries(null);
      return undefined;
    }
    let alive = true;
    setLoading(true);
    (async () => {
      try {
        const results = await Promise.allSettled(sized.map((h) => api.chart(h.coinId, DAYS)));
        if (!alive) return;

        const perCoin = [];
        results.forEach((r, i) => {
          if (r.status !== 'fulfilled' || !Array.isArray(r.value?.prices)) return;
          const h = sized[i];
          const byDay = new Map();
          for (const [ts, price] of r.value.prices) {
            byDay.set(new Date(ts).toISOString().slice(0, 10), price); // last sample of each day wins
          }
          perCoin.push({ holding: h, byDay });
        });

        if (!perCoin.length) {
          setError('Could not load price history right now.');
          setSeries(null);
          return;
        }

        const days = [...perCoin[0].byDay.keys()].sort();
        const cost = perCoin.reduce((a, c) => a + Number(c.holding.amount) * Number(c.holding.buyPrice), 0);
        const points = days
          .map((day) => {
            let value = 0;
            let complete = true;
            for (const c of perCoin) {
              const p = c.byDay.get(day);
              if (!Number.isFinite(p)) {
                complete = false;
                break;
              }
              value += Number(c.holding.amount) * p;
            }
            return complete ? { day, profit: value - cost, value } : null;
          })
          .filter(Boolean);

        setSeries({ points, cost });
        setError(null);
      } catch (err) {
        if (alive) setError(err.message);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey]);

  const geometry = useMemo(() => {
    if (!series?.points?.length) return null;
    const values = series.points.map((p) => p.profit);
    const min = Math.min(...values, 0);
    const max = Math.max(...values, 0);
    const range = max - min || 1;
    const W = 100;
    const H = 40;
    const coords = series.points.map((p, i) => {
      const x = (i / Math.max(1, series.points.length - 1)) * W;
      const y = H - ((p.profit - min) / range) * H;
      return [x, y];
    });
    const line = coords.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ');
    const area = `0,${H} ${line} ${W},${H}`;
    const zeroY = H - ((0 - min) / range) * H;
    const lastProfit = values[values.length - 1];
    return { line, area, zeroY, up: lastProfit >= 0, lastProfit };
  }, [series]);

  const lastProfit = geometry?.lastProfit ?? null;
  const profitPct = series?.cost ? (lastProfit / series.cost) * 100 : null;
  const stroke = geometry?.up ? CHART.up : CHART.down;

  return (
    <section className="neu-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">Portfolio profit</h2>
          <p className="text-[11px] text-muted-foreground">Last 30 days · holdings with an amount set</p>
        </div>
        {lastProfit !== null ? (
          <div className="text-right">
            <p className={`stat-value text-lg ${pctClass(lastProfit)}`}>
              {lastProfit >= 0 ? '+' : ''}
              {money(lastProfit)}
            </p>
            <p className={`stat-value text-[11px] ${pctClass(profitPct)}`}>{pct(profitPct)}</p>
          </div>
        ) : null}
      </div>

      <div className="mt-3">
        {loading && !series ? <Skeleton className="h-32 w-full" /> : null}

        {!sized.length ? (
          <EmptyState
            icon={<Icon name="chart" className="h-5 w-5 text-muted-foreground" />}
            title="No profit curve yet"
            hint="Add a holding with an amount on the Investment page and the curve appears here."
          />
        ) : null}

        {error && sized.length ? <p className="text-xs text-secondary">{error}</p> : null}

        {geometry ? (
          <div className="neu-inset p-2">
            <svg
              viewBox="0 0 100 40"
              preserveAspectRatio="none"
              className="h-32 w-full"
              role="img"
              aria-label="Portfolio profit over 30 days"
            >
              <defs>
                <linearGradient id="profitFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={stroke} stopOpacity="0.35" />
                  <stop offset="100%" stopColor={stroke} stopOpacity="0" />
                </linearGradient>
              </defs>
              <line
                x1="0"
                x2="100"
                y1={geometry.zeroY}
                y2={geometry.zeroY}
                stroke={CHART.grid}
                strokeWidth="0.5"
                strokeDasharray="2 2"
                vectorEffect="non-scaling-stroke"
              />
              <polygon points={geometry.area} fill="url(#profitFill)" />
              <polyline
                points={geometry.line}
                fill="none"
                stroke={stroke}
                strokeWidth="1.8"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
          </div>
        ) : null}
      </div>
    </section>
  );
}
