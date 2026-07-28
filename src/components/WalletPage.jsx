// My Wallet — everything about what you actually own, in one place.
//
// Balance in USDT, an equity curve built from the snapshots the panel records,
// 30-day profit, holdings management (including USDT as budget), allocation by
// correlation bucket, the exposure guard, and a CSV export.

import { useEffect, useMemo, useState } from 'react';
import Icon, { Spinner } from './Icons.jsx';
import HoldingsCard from './HoldingsCard.jsx';
import PortfolioAnalytics from './PortfolioAnalytics.jsx';
import ProfitChart from './ProfitChart.jsx';
import { EmptyState } from './Skeleton.jsx';
import { getJson } from '../lib/api.js';
import { compact, money, pct, pctClass } from '../lib/format.js';
import { holdingPnl } from '../lib/portfolio.js';
import { isCash } from '../lib/risk.js';
import useMoneyContext from '../lib/useMoneyContext.js';
import { CHART } from '../lib/theme.js';

export default function WalletPage({ onOpenCoin, onNavigate }) {
  const ctx = useMoneyContext();
  const { portfolio, positions, prices, budget, usage, tier } = ctx;

  const rows = useMemo(
    () =>
      positions
        .map((h) => {
          const price = prices?.[h.coinId]?.usd;
          const amount = Number(h.amount);
          const value = Number.isFinite(price) && Number.isFinite(amount) ? price * amount : null;
          const { pct: pnlPct, usd: pnlUsd } = holdingPnl(h, price);
          return { ...h, price, value, pnlPct, pnlUsd };
        })
        .sort((a, b) => (b.value ?? -1) - (a.value ?? -1)),
    [positions, prices]
  );

  const unrealised = rows.reduce((a, r) => a + (Number.isFinite(r.pnlUsd) ? r.pnlUsd : 0), 0);
  const cost = rows.reduce((a, r) => {
    const amount = Number(r.amount);
    const buy = Number(r.buyPrice);
    return a + (Number.isFinite(amount) && Number.isFinite(buy) ? amount * buy : 0);
  }, 0);
  const unrealisedPct = cost > 0 ? (unrealised / cost) * 100 : null;

  const exportCsv = () => {
    const header = ['symbol', 'name', 'sleeve', 'amount', 'buy_price_usdt', 'price_usdt', 'value_usdt', 'pnl_usdt', 'pnl_percent'];
    const lines = [header.join(',')];
    for (const h of portfolio) {
      const price = isCash(h.symbol) ? 1 : prices?.[h.coinId]?.usd;
      const amount = Number(h.amount) || 0;
      const value = Number.isFinite(price) ? price * amount : '';
      const { pct: p, usd } = holdingPnl(h, price);
      lines.push(
        [
          h.symbol,
          `"${(h.name || '').replace(/"/g, '')}"`,
          h.sleeve || (isCash(h.symbol) ? 'cash' : 'investment'),
          amount,
          h.buyPrice ?? '',
          price ?? '',
          value === '' ? '' : value.toFixed(2),
          Number.isFinite(usd) ? usd.toFixed(2) : '',
          Number.isFinite(p) ? p.toFixed(2) : '',
        ].join(',')
      );
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nima-wallet-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* ------------------------------------------------------- balance card */}
      <section className="neu-card p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Estimated total value</p>
            <p className="stat-value mt-0.5 text-3xl text-accent">{money(usage.equity)}</p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              {rows.length} coin{rows.length === 1 ? '' : 's'} + {money(budget)} USDT
              {unrealisedPct !== null ? (
                <>
                  {' · unrealised '}
                  <span className={pctClass(unrealised)}>
                    {unrealised >= 0 ? '+' : ''}
                    {money(unrealised)} ({pct(unrealisedPct)})
                  </span>
                </>
              ) : null}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={exportCsv}
              disabled={!portfolio.length}
              className="neu-btn focus-ring flex items-center gap-1.5 px-3 py-1.5 text-xs"
            >
              <Icon name="upload" className="h-3.5 w-3.5" />
              Export CSV
            </button>
            <button
              type="button"
              onClick={() => onNavigate?.('money')}
              className="neu-btn focus-ring px-3 py-1.5 text-xs"
            >
              Money management
            </button>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
          <Metric label="USDT available" value={money(budget)} accent sub="funds new positions" />
          <Metric label="In coins" value={money(usage.deployed)} sub={`${rows.length} position(s)`} />
          <Metric
            label="Unrealised P&L"
            value={`${unrealised >= 0 ? '+' : ''}${money(unrealised)}`}
            tone={unrealised >= 0 ? 'gain' : 'loss'}
          />
          <Metric
            label="Invested share"
            value={usage.equity > 0 ? `${((usage.deployed / usage.equity) * 100).toFixed(0)}%` : '0%'}
            sub={`cash buffer ${money(usage.alloc.buffer)}`}
          />
          <Metric
            label="Positions"
            value={`${rows.length} / ${tier.maxPositions}`}
            tone={rows.length >= tier.maxPositions ? 'loss' : ''}
            sub={`${tier.label.toLowerCase()} tier`}
          />
        </div>
      </section>

      {/* --------------------------------------------------- what you hold now */}
      <section className="neu-card p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">Your crypto</h2>
            <p className="text-[11px] text-muted-foreground">Estimated USDT value at live prices</p>
          </div>
        </div>

        {rows.length ? (
          <div className="neu-inset mt-3 overflow-x-auto">
            <table className="w-full min-w-[620px] text-xs">
              <thead className="text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Coin</th>
                  <th className="px-3 py-2 text-right font-medium">Amount</th>
                  <th className="px-3 py-2 text-right font-medium">Price</th>
                  <th className="px-3 py-2 text-right font-medium">Est. USDT value</th>
                  <th className="px-3 py-2 text-right font-medium">P&amp;L</th>
                  <th className="px-3 py-2 text-right font-medium">Share</th>
                  <th className="w-16 px-3 py-2" />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-t border-white/[0.04]">
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-2">
                        {r.image ? (
                          <img src={r.image} alt="" className="h-5 w-5 rounded-full" />
                        ) : (
                          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-surface text-[9px]">
                            {r.symbol?.slice(0, 2)}
                          </span>
                        )}
                        <span className="font-semibold">{r.symbol}</span>
                        <span className="neu-pill text-[9px] text-muted-foreground">
                          {r.sleeve || 'investment'}
                        </span>
                      </div>
                    </td>
                    <td className="stat-value px-3 py-2 text-right">{r.amount ?? '—'}</td>
                    <td className="stat-value px-3 py-2 text-right">{money(r.price)}</td>
                    <td className="stat-value px-3 py-2 text-right text-accent">
                      {Number.isFinite(r.value) ? money(r.value) : 'set an amount'}
                    </td>
                    <td className={`stat-value px-3 py-2 text-right ${pctClass(r.pnlPct)}`}>
                      {pct(r.pnlPct)}
                    </td>
                    <td className="stat-value px-3 py-2 text-right text-muted-foreground">
                      {usage.equity > 0 && Number.isFinite(r.value)
                        ? `${((r.value / usage.equity) * 100).toFixed(1)}%`
                        : '—'}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <button
                        type="button"
                        onClick={() =>
                          onOpenCoin?.({ id: r.coinId, name: r.name, symbol: r.symbol, image: r.image })
                        }
                        className="neu-btn focus-ring px-2 py-0.5 text-[10px]"
                      >
                        Chart
                      </button>
                    </td>
                  </tr>
                ))}
                <tr className="border-t border-white/[0.04] bg-accent/5">
                  <td className="px-3 py-2 font-semibold">USDT</td>
                  <td className="stat-value px-3 py-2 text-right">{budget}</td>
                  <td className="stat-value px-3 py-2 text-right">{money(1)}</td>
                  <td className="stat-value px-3 py-2 text-right text-accent">{money(budget)}</td>
                  <td className="px-3 py-2 text-right text-muted-foreground">cash</td>
                  <td className="stat-value px-3 py-2 text-right text-muted-foreground">
                    {usage.equity > 0 ? `${((budget / usage.equity) * 100).toFixed(1)}%` : '—'}
                  </td>
                  <td />
                </tr>
              </tbody>
            </table>
          </div>
        ) : (
          <div className="mt-3">
            <EmptyState
              icon={<Icon name="wallet" className="h-5 w-5 text-muted-foreground" />}
              title="No coins tracked yet"
              hint="Add what you hold below — including your USDT, which becomes the budget every position size is calculated from."
            />
          </div>
        )}
      </section>

      <EquityCurve />

      <ProfitChart />

      {/* holdings management: add, edit, remove, sleeve, KEEP/SELL reads */}
      <HoldingsCard onOpenCoin={onOpenCoin} />

      <PortfolioAnalytics />
    </div>
  );
}

/** Equity over time, from the snapshots the panel records each hour. */
function EquityCurve() {
  const [stats, setStats] = useState(null);

  useEffect(() => {
    let alive = true;
    getJson('/api/equity')
      .then((s) => alive && setStats(s))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const geo = useMemo(() => {
    const history = stats?.history || [];
    if (history.length < 2) return null;
    const values = history.map((h) => h.equity);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const range = max - min || 1;
    const pts = history.map((h, i) => {
      const x = (i / (history.length - 1)) * 100;
      const y = 40 - ((h.equity - min) / range) * 38 - 1;
      return `${x.toFixed(2)},${y.toFixed(2)}`;
    });
    const up = values[values.length - 1] >= values[0];
    return { pts: pts.join(' '), min, max, up, first: history[0], last: history[history.length - 1] };
  }, [stats]);

  return (
    <section className="neu-card p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">Equity curve</h2>
          <p className="text-[11px] text-muted-foreground">
            Recorded automatically while the panel is open · drives the drawdown ladder
          </p>
        </div>
        {stats?.peak ? (
          <p className="text-[11px] text-muted-foreground">
            peak <span className="stat-value text-foreground">{money(stats.peak)}</span>
            {stats.drawdownPercent > 0 ? (
              <>
                {' · '}
                <span className="stat-value text-loss">−{stats.drawdownPercent}%</span> from peak
              </>
            ) : (
              <span className="text-gain"> · at the peak</span>
            )}
          </p>
        ) : null}
      </div>

      {!stats ? (
        <div className="mt-3 flex h-24 items-center justify-center">
          <Spinner className="h-4 w-4 text-muted-foreground" />
        </div>
      ) : geo ? (
        <div className="neu-inset mt-3 p-2">
          <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="h-28 w-full" role="img" aria-label="Equity over time">
            <defs>
              <linearGradient id="eqFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={geo.up ? CHART.up : CHART.down} stopOpacity="0.3" />
                <stop offset="100%" stopColor={geo.up ? CHART.up : CHART.down} stopOpacity="0" />
              </linearGradient>
            </defs>
            <polygon points={`0,40 ${geo.pts} 100,40`} fill="url(#eqFill)" />
            <polyline
              points={geo.pts}
              fill="none"
              stroke={geo.up ? CHART.up : CHART.down}
              strokeWidth="1.6"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          <div className="mt-1 flex justify-between text-[10px] text-muted-foreground">
            <span>{geo.first.at.replace('T', ' ')}h</span>
            <span className="stat-value">
              {compact(geo.min)} … {compact(geo.max)}
            </span>
            <span>{geo.last.at.replace('T', ' ')}h</span>
          </div>
        </div>
      ) : (
        <p className="neu-inset mt-3 p-3 text-[11px] text-muted-foreground">
          Only {stats.samples || 0} snapshot so far — the curve appears once the panel has been open at a
          couple of different times. Nothing to do; it records itself.
        </p>
      )}
    </section>
  );
}

function Metric({ label, value, sub, tone = '', accent = false }) {
  const toneClass = tone === 'gain' ? 'text-gain' : tone === 'loss' ? 'text-loss' : accent ? 'text-accent' : '';
  return (
    <div className="neu-inset p-2.5">
      <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={`stat-value text-base ${toneClass}`}>{value}</p>
      {sub ? <p className="text-[10px] text-muted-foreground">{sub}</p> : null}
    </div>
  );
}
