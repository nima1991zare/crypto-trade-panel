// Portfolio analytics + the exposure guard from 05-risk-and-position-sizing.md.
// Allocation is grouped by correlation bucket rather than by coin, because three
// "different" large-cap longs are one trade with 3x the intended risk.

import { useEffect, useMemo, useState } from 'react';
import Icon from './Icons.jsx';
import { EmptyState } from './Skeleton.jsx';
import { api } from '../lib/api.js';
import { compact, money, pct, pctClass } from '../lib/format.js';
import { holdingPnl, usePortfolio } from '../lib/portfolio.js';
import { bucketLabel, bucketOf, cashBudget, checkExposure, isCash } from '../lib/risk.js';
import { useActiveInterval } from '../lib/pageActive.js';
import { CHART } from '../lib/theme.js';

const BUCKET_COLOURS = {
  majors: CHART.buckets.majors,
  l1: CHART.buckets.l1,
  infra: CHART.buckets.infra,
  memes: CHART.buckets.memes,
  exchange: CHART.buckets.exchange,
  defi: CHART.buckets.defi,
  stable: CHART.buckets.stable,
  other: CHART.buckets.other,
};

export default function PortfolioAnalytics() {
  const [portfolio] = usePortfolio();
  const [prices, setPrices] = useState({});
  const [journal, setJournal] = useState([]);
  const ids = [...new Set(portfolio.map((h) => h.coinId))];

  const idsKey = ids.join(',');
  useActiveInterval(
    () => {
      api
        .prices(idsKey.split(','))
        .then((d) => setPrices(d || {}))
        .catch(() => {});
    },
    60000,
    { enabled: Boolean(idsKey) }
  );

  useEffect(() => {
    let alive = true;
    api
      .journal()
      .then((d) => alive && setJournal(Array.isArray(d) ? d : []))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const rows = useMemo(() => {
    const mapped = portfolio.map((h) => {
      const cash = isCash(h.symbol);
      const price = cash ? 1 : prices?.[h.coinId]?.usd;
      const { pct: pnlPct, usd } = holdingPnl(h, price);
      const amount = Number(h.amount);
      const value = Number.isFinite(amount) && Number.isFinite(price) ? amount * price : null;
      return { ...h, cash, price, pnlPct, pnlUsd: usd, value, bucket: bucketOf(h.symbol) };
    });
    // Largest position first — that is the order that matters when reviewing risk.
    return mapped.sort((a, b) => (b.value ?? -1) - (a.value ?? -1));
  }, [portfolio, prices]);

  const sized = rows.filter((r) => Number.isFinite(r.value) && r.value > 0);
  const totalValue = sized.reduce((a, r) => a + r.value, 0);
  const totalPnl = rows.reduce((a, r) => a + (Number.isFinite(r.pnlUsd) ? r.pnlUsd : 0), 0);
  const budget = cashBudget(portfolio);
  const deployed = sized.filter((r) => !r.cash).reduce((a, r) => a + r.value, 0);

  const byBucket = useMemo(() => {
    const map = new Map();
    for (const r of sized) {
      const cur = map.get(r.bucket) || { bucket: r.bucket, value: 0, symbols: [] };
      cur.value += r.value;
      cur.symbols.push(r.symbol);
      map.set(r.bucket, cur);
    }
    return [...map.values()].sort((a, b) => b.value - a.value);
  }, [sized]);

  const ranked = [...rows].filter((r) => Number.isFinite(r.pnlPct)).sort((a, b) => b.pnlPct - a.pnlPct);
  const best = ranked[0];
  const worst = ranked[ranked.length - 1];
  const exposure = checkExposure(portfolio);

  // R distribution from auto-resolved journal entries (see the Journal page).
  const rMultiples = journal
    .map((e) => Number(e.resultR))
    .filter((n) => Number.isFinite(n));

  if (!portfolio.length) {
    return (
      <section className="neu-card p-4">
        <h2 className="text-sm font-semibold">Portfolio analytics</h2>
        <div className="mt-3">
          <EmptyState
            icon={<Icon name="chart" className="h-5 w-5 text-muted-foreground" />}
            title="Nothing to analyse yet"
            hint="Add holdings with an amount and this shows allocation by correlation bucket, best and worst performers, and your exposure against the playbook's limits."
          />
        </div>
      </section>
    );
  }

  return (
    <section className="neu-card p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">Portfolio analytics</h2>
          <p className="text-[11px] text-muted-foreground">
            Allocation grouped by correlation bucket · limits from 05-risk-and-position-sizing.md
          </p>
        </div>
        <div className="text-right">
          <p className={`stat-value text-sm ${pctClass(totalPnl)}`}>
            {totalPnl >= 0 ? '+' : ''}
            {money(totalPnl)}
          </p>
          <p className="text-[11px] text-muted-foreground">
            {totalValue ? `${money(totalValue)} total` : 'set amounts to see value'}
            {budget > 0 && totalValue > 0
              ? ` · ${money(deployed)} deployed / ${money(budget)} cash (${((deployed / totalValue) * 100).toFixed(0)}% invested)`
              : ''}
          </p>
        </div>
      </div>

      {/* ------------------------------------------------------ exposure guard */}
      {exposure.violations.length || exposure.warnings.length ? (
        <div
          role="alert"
          className={`neu-inset mt-3 p-3 ${
            exposure.violations.length ? 'border-destructive/30' : 'border-secondary/30'
          }`}
        >
          <div className="flex items-center gap-2">
            <Icon
              name="warning"
              className={`h-4 w-4 ${exposure.violations.length ? 'text-destructive' : 'text-secondary'}`}
            />
            <p
              className={`text-xs font-semibold ${
                exposure.violations.length ? 'text-destructive' : 'text-secondary'
              }`}
            >
              {exposure.violations.length ? 'Concentration limit breached' : 'At the concentration limit'}
            </p>
          </div>
          <ul className="mt-1.5 space-y-1">
            {[...exposure.violations, ...exposure.warnings].map((v) => (
              <li key={v} className="text-[11px] text-muted-foreground">
                • {v}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="mt-3 flex items-center gap-1.5 text-[11px] text-gain">
          <Icon name="check" className="h-3.5 w-3.5" />
          Exposure within limits: {portfolio.length} position(s), no bucket over its cap.
        </p>
      )}

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        {/* ---------------------------------------------------- allocation ring */}
        <div>
          <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Allocation by bucket</p>
          {totalValue > 0 ? (
            <div className="mt-2 flex items-center gap-4">
              <Donut slices={byBucket.map((b) => ({ value: b.value, colour: BUCKET_COLOURS[b.bucket] }))} total={totalValue} />
              <ul className="min-w-0 flex-1 space-y-1.5">
                {byBucket.map((b) => (
                  <li key={b.bucket} className="flex items-center gap-2 text-xs">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-sm"
                      style={{ background: BUCKET_COLOURS[b.bucket] }}
                    />
                    <span className="min-w-0 flex-1 truncate text-muted-foreground">
                      {bucketLabel(b.bucket)}{' '}
                      <span className="text-muted-foreground/60">({b.symbols.join(', ')})</span>
                    </span>
                    <span className="stat-value shrink-0">{((b.value / totalValue) * 100).toFixed(1)}%</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="neu-inset mt-2 p-3 text-[11px] text-muted-foreground">
              Add an <span className="text-foreground">amount</span> to your holdings to see allocation.
            </p>
          )}
        </div>

        {/* -------------------------------------------------- best / worst / R */}
        <div className="space-y-3">
          <div>
            <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Best and worst</p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Extreme row={best} label="Best" tone="gain" />
              <Extreme row={worst && worst !== best ? worst : null} label="Worst" tone="loss" />
            </div>
          </div>

          <div>
            <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
              Closed-trade R distribution
            </p>
            {rMultiples.length ? (
              <RHistogram values={rMultiples} />
            ) : (
              <p className="neu-inset mt-2 p-3 text-[11px] text-muted-foreground">
                No resolved trades yet. Log signals to the Journal and press “Resolve from price history” —
                the R distribution appears here.
              </p>
            )}
          </div>
        </div>
      </div>

      {/* ------------------------------------------------------ holdings table */}
      <div className="neu-inset mt-4 overflow-x-auto">
        <table className="w-full min-w-[520px] text-xs">
          <thead className="text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-left font-medium">Holding</th>
              <th className="px-3 py-2 text-left font-medium">Bucket</th>
              <th className="px-3 py-2 text-right font-medium">Price</th>
              <th className="px-3 py-2 text-right font-medium">P&amp;L %</th>
              <th className="px-3 py-2 text-right font-medium">P&amp;L $</th>
              <th className="px-3 py-2 text-right font-medium">Value</th>
              <th className="px-3 py-2 text-right font-medium">Weight</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-t border-white/[0.04]">
                <td className="px-3 py-2 font-medium">{r.symbol}</td>
                <td className="px-3 py-2">
                  <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                    <span className="h-2 w-2 rounded-sm" style={{ background: BUCKET_COLOURS[r.bucket] }} />
                    {bucketLabel(r.bucket)}
                  </span>
                </td>
                <td className="stat-value px-3 py-2 text-right">{money(r.price)}</td>
                <td className={`stat-value px-3 py-2 text-right ${pctClass(r.pnlPct)}`}>
                  {r.cash ? <span className="text-muted-foreground/60">cash</span> : pct(r.pnlPct)}
                </td>
                <td className={`stat-value px-3 py-2 text-right ${pctClass(r.pnlUsd)}`}>
                  {r.cash ? '—' : Number.isFinite(r.pnlUsd) ? `${r.pnlUsd >= 0 ? '+' : ''}${money(r.pnlUsd)}` : '—'}
                </td>
                <td className="stat-value px-3 py-2 text-right text-muted-foreground">
                  {Number.isFinite(r.value) ? compact(r.value) : '—'}
                </td>
                <td className="stat-value px-3 py-2 text-right text-muted-foreground">
                  {totalValue && Number.isFinite(r.value) ? `${((r.value / totalValue) * 100).toFixed(1)}%` : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Extreme({ row, label, tone }) {
  if (!row) return <div className="neu-inset p-2.5 text-[11px] text-muted-foreground">{label}: —</div>;
  return (
    <div className="neu-inset p-2.5">
      <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="text-sm font-semibold">{row.symbol}</p>
      <p className={`stat-value text-xs ${tone === 'gain' ? 'text-gain' : 'text-loss'}`}>{pct(row.pnlPct)}</p>
    </div>
  );
}

/** Donut built from stroke-dasharray arcs — no chart library. */
function Donut({ slices, total, size = 104 }) {
  const r = 38;
  const c = 2 * Math.PI * r;
  let offset = 0;
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" className="shrink-0" role="img" aria-label="Allocation by bucket">
      <circle cx="50" cy="50" r={r} fill="none" stroke={CHART.grid} strokeWidth="16" />
      {slices.map((s, i) => {
        const frac = total > 0 ? s.value / total : 0;
        const len = frac * c;
        const el = (
          <circle
            key={i}
            cx="50"
            cy="50"
            r={r}
            fill="none"
            stroke={s.colour}
            strokeWidth="16"
            strokeDasharray={`${len} ${c - len}`}
            strokeDashoffset={-offset}
            transform="rotate(-90 50 50)"
          />
        );
        offset += len;
        return el;
      })}
      <text x="50" y="54" textAnchor="middle" fill={CHART.axis} fontSize="11" fontFamily="monospace">
        {slices.length} grp
      </text>
    </svg>
  );
}

/** R-multiple histogram — the shape that matters more than win rate (10-review). */
function RHistogram({ values }) {
  const bins = [
    { label: '≤-2R', test: (r) => r <= -2 },
    { label: '-2..-1', test: (r) => r > -2 && r <= -1 },
    { label: '-1..0', test: (r) => r > -1 && r < 0 },
    { label: '0..1', test: (r) => r >= 0 && r < 1 },
    { label: '1..2', test: (r) => r >= 1 && r < 2 },
    { label: '2..3', test: (r) => r >= 2 && r < 3 },
    { label: '≥3R', test: (r) => r >= 3 },
  ].map((b) => ({ ...b, count: values.filter(b.test).length }));
  const max = Math.max(...bins.map((b) => b.count), 1);
  const expectancy = values.reduce((a, b) => a + b, 0) / values.length;

  return (
    <div className="neu-inset mt-2 p-2.5">
      <div className="flex items-end gap-1.5" style={{ height: 84 }}>
        {bins.map((b) => (
          <div key={b.label} className="flex flex-1 flex-col items-center justify-end gap-1">
            <span className="stat-value text-[10px] text-muted-foreground">{b.count || ''}</span>
            <div
              className={`w-full rounded-t ${b.label.startsWith('-') || b.label.startsWith('≤') ? 'bg-loss/70' : 'bg-gain/70'}`}
              style={{ height: `${(b.count / max) * 58}px`, minHeight: b.count ? 3 : 0 }}
            />
            <span className="text-[9px] text-muted-foreground">{b.label}</span>
          </div>
        ))}
      </div>
      <p className="mt-1.5 text-[11px] text-muted-foreground">
        n={values.length} · expectancy{' '}
        <span className={`stat-value ${expectancy > 0 ? 'text-gain' : 'text-loss'}`}>
          {expectancy > 0 ? '+' : ''}
          {expectancy.toFixed(2)}R
        </span>
        {values.length < 20 ? ' · under 20 trades this is noise, not a result' : ''}
      </p>
    </div>
  );
}
