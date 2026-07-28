import { useState } from 'react';
import Icon from './Icons.jsx';
import { SkeletonRows } from './Skeleton.jsx';
import { compact, money, pct, pctClass } from '../lib/format.js';
import { CHART } from '../lib/theme.js';

export function Sparkline({ points, className = 'h-8 w-24' }) {
  if (!Array.isArray(points) || points.length < 2) return <div className={className} />;
  const step = Math.max(1, Math.floor(points.length / 40));
  const sampled = points.filter((_, i) => i % step === 0);
  const min = Math.min(...sampled);
  const max = Math.max(...sampled);
  const range = max - min || 1;
  const up = sampled[sampled.length - 1] >= sampled[0];
  const coords = sampled
    .map((p, i) => `${(i / (sampled.length - 1)) * 100},${30 - ((p - min) / range) * 28 - 1}`)
    .join(' ');

  return (
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" className={className} aria-hidden="true">
      <polyline
        points={coords}
        fill="none"
        stroke={up ? CHART.up : CHART.down}
        strokeWidth="1.6"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

export default function CoinTable({
  coins,
  loading,
  error,
  onOpenChart,
  onRemove,
  onReorder,
  emptyMessage = 'Nothing here yet.',
}) {
  const [dragIndex, setDragIndex] = useState(null);
  const [overIndex, setOverIndex] = useState(null);

  if (loading && !coins?.length) return <SkeletonRows rows={5} className="h-10" />;

  if (error && !coins?.length) {
    return (
      <p role="alert" className="neu-inset p-3 text-xs text-destructive">
        {error}
      </p>
    );
  }

  if (!coins?.length) {
    return <p className="neu-well p-6 text-center text-xs text-muted-foreground">{emptyMessage}</p>;
  }

  return (
    <div className="neu-inset overflow-x-auto">
      <table className="w-full min-w-[560px] text-sm">
        <thead>
          <tr className="text-[11px] uppercase tracking-wide text-muted-foreground">
            {onReorder ? <th className="w-7" /> : null}
            <th className="px-3 py-2.5 text-left font-medium">Coin</th>
            <th className="px-3 py-2.5 text-right font-medium">Price</th>
            <th className="px-3 py-2.5 text-right font-medium">24h</th>
            <th className="hidden px-3 py-2.5 text-right font-medium sm:table-cell">Market cap</th>
            <th className="hidden px-3 py-2.5 text-center font-medium md:table-cell">7d</th>
            <th className="w-20 px-3 py-2.5 text-right font-medium">Chart</th>
            {onRemove ? <th className="w-9" /> : null}
          </tr>
        </thead>
        <tbody>
          {coins.map((c, index) => (
            <tr
              key={c.id}
              draggable={Boolean(onReorder)}
              onDragStart={() => setDragIndex(index)}
              onDragOver={(e) => {
                if (!onReorder) return;
                e.preventDefault();
                setOverIndex(index);
              }}
              onDrop={(e) => {
                if (!onReorder) return;
                e.preventDefault();
                if (dragIndex !== null && dragIndex !== index) onReorder(dragIndex, index);
                setDragIndex(null);
                setOverIndex(null);
              }}
              onDragEnd={() => {
                setDragIndex(null);
                setOverIndex(null);
              }}
              className={`border-t border-white/[0.04] transition-colors ${
                overIndex === index && dragIndex !== null ? 'bg-primary/10' : 'hover:bg-white/[0.03]'
              }`}
            >
              {onReorder ? (
                <td className="px-1 text-muted-foreground/60">
                  <span className="cursor-grab" title="Drag to reorder">
                    <Icon name="drag" className="h-4 w-4" />
                  </span>
                </td>
              ) : null}

              <td className="px-3 py-2.5">
                <div className="flex items-center gap-2.5">
                  {c.image ? (
                    <img src={c.image} alt="" className="h-7 w-7 rounded-full shadow-neu-xs" />
                  ) : (
                    <div className="flex h-7 w-7 items-center justify-center rounded-full bg-surface text-[10px] shadow-neu-xs">
                      {(c.symbol || '').slice(0, 2).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{c.name}</p>
                    <p className="stat-value text-[11px] uppercase text-muted-foreground">{c.symbol}</p>
                  </div>
                </div>
              </td>

              <td className="stat-value px-3 py-2.5 text-right">{money(c.current_price)}</td>
              <td className={`stat-value px-3 py-2.5 text-right ${pctClass(c.price_change_percentage_24h)}`}>
                {pct(c.price_change_percentage_24h)}
              </td>
              <td className="stat-value hidden px-3 py-2.5 text-right text-muted-foreground sm:table-cell">
                {compact(c.market_cap)}
              </td>
              <td className="hidden px-3 py-2.5 md:table-cell">
                <div className="flex justify-center">
                  <Sparkline points={c.sparkline_in_7d?.price} />
                </div>
              </td>
              <td className="px-3 py-2.5 text-right">
                <button
                  type="button"
                  onClick={() => onOpenChart?.(toCoin(c))}
                  className="neu-btn focus-ring px-2.5 py-1 text-[11px] font-medium"
                >
                  Open
                </button>
              </td>
              {onRemove ? (
                <td className="px-1 text-right">
                  <button
                    type="button"
                    onClick={() => onRemove(c.id)}
                    aria-label={`Remove ${c.name} from watch list`}
                    className="icon-btn-danger focus-ring"
                  >
                    <Icon name="close" className="h-3.5 w-3.5" />
                  </button>
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function toCoin(row) {
  return {
    id: row.id,
    name: row.name,
    symbol: (row.symbol || '').toUpperCase(),
    image: row.image || null,
  };
}
