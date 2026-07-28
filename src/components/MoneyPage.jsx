// Money management: turns your USDT budget into concrete position sizes per
// sleeve and risk tier, and checks those sizes against your measured edge.
// All maths lives in lib/money.js; all rules come from
// references/12-money-management-and-budget.md.

import { useEffect, useMemo, useState } from 'react';
import Icon, { Spinner } from './Icons.jsx';
import { EmptyState } from './Skeleton.jsx';
import { api } from '../lib/api.js';
import { money, pct } from '../lib/format.js';
import useMoneyContext from '../lib/useMoneyContext.js';
import { useSetting } from '../lib/settings.js';
import { liquidationCheck } from '../lib/risk.js';
import {
  SLEEVE_LABELS,
  STOP_LADDER,
  TIERS,
  drawdownRisk,
  kelly,
  losingStreak,
  sizeTrade,
} from '../lib/money.js';



export default function MoneyPage({ onNavigate }) {
  // Everything is derived from the portfolio in the database: USDT is the budget,
  // holdings are deployed capital, and equity history gives the drawdown.
  const ctx = useMoneyContext();
  const [override, setOverride] = useSetting('budgetOverride', '');
  const [, setTierId] = useSetting('riskTier', 'low');
  const [sleeve, setSleeve] = useState('swing');
  const [edge, setEdge] = useState(null);
  const [edgeSource, setEdgeSource] = useState(null);
  const [loadingEdge, setLoadingEdge] = useState(false);

  const { budget, tier, tierId, usage, ladder, effectiveRisk, drawdownPercent, positions, detectedBudget } = ctx;
  const alloc = usage.alloc;

  // Measured edge: journal first (your real trades), backtest as a fallback.
  useEffect(() => {
    let alive = true;
    (async () => {
      setLoadingEdge(true);
      try {
        const entries = await api.journal();
        const closed = (entries || []).filter((e) =>
          ['win', 'loss', 'breakeven'].includes(e.outcome) && Number.isFinite(Number(e.resultR))
        );
        if (closed.length >= 10) {
          const rs = closed.map((e) => Number(e.resultR));
          const wins = rs.filter((r) => r > 0);
          const losses = rs.filter((r) => r <= 0);
          if (alive && wins.length && losses.length) {
            setEdge({
              winRate: (wins.length / rs.length) * 100,
              avgWinR: wins.reduce((a, b) => a + b, 0) / wins.length,
              avgLossR: Math.abs(losses.reduce((a, b) => a + b, 0) / losses.length),
              n: rs.length,
            });
            setEdgeSource(`your journal (${rs.length} closed trades)`);
            return;
          }
        }
      } catch {
        /* fall through to the backtest */
      }
      if (alive) {
        setEdge(null);
        setEdgeSource(null);
        setLoadingEdge(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const loadBacktestEdge = async () => {
    setLoadingEdge(true);
    try {
      const out = await api.backtest({ tf: '4h' });
      const o = out?.pooled?.overall;
      if (o?.trades) {
        setEdge({
          winRate: o.winRate,
          avgWinR: o.avgWinR,
          avgLossR: Math.abs(o.avgLossR) || 1,
          n: o.trades,
        });
        setEdgeSource(`backtest of the playbook rules (${o.trades} trades, 4H)`);
      }
    } catch {
      /* ignore */
    } finally {
      setLoadingEdge(false);
    }
  };

  const k = edge ? kelly({ winRate: edge.winRate, avgWinR: edge.avgWinR, avgLossR: edge.avgLossR }) : null;
  const risk = useMemo(
    () =>
      edge
        ? drawdownRisk({
            winRate: edge.winRate,
            avgWinR: edge.avgWinR,
            avgLossR: edge.avgLossR,
            riskPercent: effectiveRisk,
            trades: 200,
          })
        : null,
    [edge, effectiveRisk]
  );

  const sleeveCap = alloc[sleeve] ?? null;
  const isLeverage = sleeve === 'leverage';

  if (budget <= 0) {
    return (
      <div className="space-y-5">
        <Intro />
        <EmptyState
          icon={<Icon name="dollar" className="h-6 w-6 text-muted-foreground" />}
          title="No trading budget detected"
          hint="Add your USDT holding on the Investment page — it is tracked as budget (no buy price asked) and every number on this page is calculated from it. You can also type a budget below to plan with."
          action={
            <div className="flex items-center gap-2">
              <input
                type="number"
                placeholder="e.g. 5000"
                value={override}
                onChange={(e) => setOverride(e.target.value)}
                className="neu-input stat-value w-32 px-3 py-2 text-sm"
              />
              <button
                type="button"
                onClick={() => onNavigate?.('investment')}
                className="neu-btn focus-ring px-3 py-2 text-xs font-medium"
              >
                Add USDT instead
              </button>
            </div>
          }
        />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <Intro />

      {/* --------------------------------------------------- budget + tier */}
      <section className="neu-card p-4">
        <div className="grid gap-4 lg:grid-cols-[1fr_2fr]">
          <div>
            <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Trading budget</p>
            <p className="stat-value mt-1 text-2xl text-accent">{money(budget)}</p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              {Number(override) > 0
                ? 'Manual override — clear the box to use your USDT holding'
                : detectedBudget > 0
                ? 'Your USDT holding, live from the portfolio'
                : 'No USDT tracked yet'}
            </p>
            <div className="mt-2 flex items-center gap-2">
              <input
                type="number"
                placeholder="override"
                value={override}
                onChange={(e) => setOverride(e.target.value)}
                className="neu-input stat-value w-28 px-2 py-1 text-xs"
              />
              {override ? (
                <button
                  type="button"
                  onClick={() => setOverride('')}
                  className="neu-btn focus-ring px-2 py-1 text-[11px]"
                >
                  Use USDT
                </button>
              ) : null}
            </div>
          </div>

          <div>
            <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Risk tier</p>
            <div className="mt-1 flex gap-2">
              {Object.values(TIERS).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTierId(t.id)}
                  aria-pressed={tierId === t.id}
                  className={`${
                    tierId === t.id ? 'neu-toggle-on' : 'neu-toggle'
                  } focus-ring flex-1 px-3 py-2 text-left`}
                >
                  <span className="block text-sm font-semibold">{t.label}</span>
                  <span className="block text-[11px] text-muted-foreground">
                    {t.riskPerTrade}% per trade · max ×{t.maxLeverage} · {t.maxPositions} positions
                  </span>
                </button>
              ))}
            </div>
            <p className="mt-2 text-[11px] text-muted-foreground">{tier.blurb}</p>
          </div>
        </div>

        {/* headline numbers */}
        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
          <Metric label="Risk per trade" value={money((budget * effectiveRisk) / 100)} sub={`${effectiveRisk}% of budget`} accent />
          <Metric label="Max heat" value={money((budget * tier.maxHeat) / 100)} sub={`${tier.maxHeat}% if all stops hit`} />
          <Metric label="Concurrent positions" value={tier.maxPositions} sub={`max ${tier.maxPerBucket} per bucket`} />
          <Metric label="Leverage cap" value={`×${tier.maxLeverage}`} sub={`min R:R ${tier.minRR}:1`} />
          <Metric label="Daily / weekly stop" value={`−${tier.dailyStopR}R / −${tier.weeklyStopR}R`} sub="then stop trading" />
        </div>
      </section>

      {/* ------------------------------------------------------- sleeves */}
      <section className="neu-card p-4">
        <h2 className="text-sm font-semibold">Where the budget lives</h2>
        <p className="text-[11px] text-muted-foreground">
          Splitting by horizon stops a leveraged mistake from eating the capital reserved for patient
          positions (12 §2)
        </p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {['investment', 'swing', 'leverage'].map((key) => {
            const used = usage.used[key];
            const free = usage.free[key];
            const pctUsed = alloc[key] > 0 ? Math.min(100, (used / alloc[key]) * 100) : 0;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setSleeve(key)}
                aria-pressed={sleeve === key}
                className={`${sleeve === key ? 'neu-toggle-on' : 'neu-toggle'} focus-ring p-3 text-left`}
              >
                <p className="text-[11px] text-muted-foreground">{SLEEVE_LABELS[key]}</p>
                <p className="stat-value mt-0.5 text-lg">{money(alloc[key])}</p>
                {/* Live utilisation from the holdings actually in the portfolio */}
                <span className="mt-1.5 flex h-1.5 overflow-hidden rounded-full bg-background/70">
                  <span
                    className={pctUsed >= 100 ? 'bg-loss' : pctUsed > 70 ? 'bg-secondary' : 'bg-accent'}
                    style={{ width: `${pctUsed}%` }}
                  />
                </span>
                <p className="mt-1 text-[10px] text-muted-foreground">
                  {money(used)} used · <span className="text-accent">{money(free)} free</span>
                </p>
              </button>
            );
          })}
          <div className="neu-inset p-3">
            <p className="text-[11px] text-muted-foreground">Cash buffer (never deployed)</p>
            <p className="stat-value mt-0.5 text-lg text-accent">{money(alloc.buffer)}</p>
            <p className="text-[10px] text-muted-foreground">{tier.cashBuffer}% minimum</p>
          </div>
        </div>

        {/* ------------------------------------------- live portfolio picture */}
        <div className="neu-inset mt-3 p-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
              From your portfolio right now
            </p>
            <button
              type="button"
              onClick={() => onNavigate?.('investment')}
              className="neu-btn focus-ring px-2 py-0.5 text-[10px]"
            >
              Manage holdings
            </button>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2 lg:grid-cols-5">
            <Metric label="Total equity" value={money(usage.equity)} accent />
            <Metric label="USDT free" value={money(budget)} sub="fuels every position" />
            <Metric label="Deployed" value={money(usage.deployed)} sub={`${positions.length} position(s)`} />
            <Metric
              label="Positions used"
              value={`${positions.length} / ${tier.maxPositions}`}
              tone={positions.length >= tier.maxPositions ? 'loss' : ''}
            />
            <Metric
              label="Invested share"
              value={
                usage.equity > 0 ? `${((usage.deployed / usage.equity) * 100).toFixed(0)}%` : '0%'
              }
              sub={`buffer ${money(alloc.buffer)}`}
            />
          </div>
          {positions.length ? (
            <ul className="mt-2 space-y-1">
              {positions.map((h) => {
                const price = ctx.prices?.[h.coinId]?.usd;
                const value = Number(h.amount) * (price || 0);
                return (
                  <li key={h.id} className="flex items-center gap-2 text-[11px] text-muted-foreground">
                    <span className="stat-value w-14 font-semibold text-foreground">{h.symbol}</span>
                    <span className="neu-pill text-[10px]">{SLEEVE_LABELS[h.sleeve || 'investment']?.split(' ')[0] || 'investment'}</span>
                    <span className="ml-auto stat-value">{value ? money(value) : 'set an amount'}</span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="mt-2 text-[11px] text-muted-foreground">
              No open positions — the whole budget is available.
            </p>
          )}
        </div>
      </section>

      {/* -------------------------------------------------- sizing table */}
      <section className="neu-card p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">Position size for {SLEEVE_LABELS[sleeve]}</h2>
            <p className="text-[11px] text-muted-foreground">
              Risk stays at {money((budget * effectiveRisk) / 100)} in every row — the stop distance decides
              the size, never the other way round (12 §4)
            </p>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Sleeve cap {money(sleeveCap)} {isLeverage ? '(margin)' : '(notional)'}
          </p>
        </div>

        <div className="neu-inset mt-3 overflow-x-auto">
          <table className="w-full min-w-[620px] text-xs">
            <thead className="text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-left font-medium">Stop distance</th>
                <th className="px-3 py-2 text-right font-medium">Risk</th>
                <th className="px-3 py-2 text-right font-medium">Position (notional)</th>
                {isLeverage ? <th className="px-3 py-2 text-right font-medium">Margin at ×{tier.maxLeverage}</th> : null}
                {isLeverage ? <th className="px-3 py-2 text-right font-medium">Liquidation check</th> : null}
                <th className="px-3 py-2 text-left font-medium">Note</th>
              </tr>
            </thead>
            <tbody>
              {STOP_LADDER.map((stopPct) => {
                const s = sizeTrade({
                  budget,
                  riskPercent: effectiveRisk,
                  stopPercent: stopPct,
                  leverage: isLeverage ? tier.maxLeverage : 1,
                  sleeveCap: isLeverage ? sleeveCap * tier.maxLeverage : sleeveCap,
                });
                if (!s) return null;
                const liq = isLeverage
                  ? liquidationCheck({ entry: 100, stop: 100 - stopPct, leverage: tier.maxLeverage })
                  : null;
                return (
                  <tr key={stopPct} className="border-t border-white/[0.04]">
                    <td className="px-3 py-2 font-medium">{stopPct}%</td>
                    <td className="stat-value px-3 py-2 text-right">{money(s.actualRisk)}</td>
                    <td className="stat-value px-3 py-2 text-right text-primary-soft">{money(s.notional)}</td>
                    {isLeverage ? (
                      <td className="stat-value px-3 py-2 text-right">{money(s.margin)}</td>
                    ) : null}
                    {isLeverage ? (
                      <td className={`stat-value px-3 py-2 text-right ${liq?.safe ? 'text-gain' : 'text-loss'}`}>
                        {liq ? `${liq.ratio}×` : '—'}
                      </td>
                    ) : null}
                    <td className="px-3 py-2 text-muted-foreground">
                      {s.cappedBy ? (
                        <span className="text-secondary">capped by {s.cappedBy}</span>
                      ) : liq && !liq.safe ? (
                        <span className="text-loss">liquidation too close — use ×{liq.maxSafeLeverage}</span>
                      ) : (
                        'within limits'
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* ------------------------------------------- measured edge + Kelly */}
      <section className="neu-card p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">Does your edge support this size?</h2>
            <p className="text-[11px] text-muted-foreground">
              {edgeSource ? `Measured from ${edgeSource}` : 'No measured edge yet'}
            </p>
          </div>
          {!edge ? (
            <button
              type="button"
              onClick={loadBacktestEdge}
              disabled={loadingEdge}
              className="neu-btn focus-ring flex items-center gap-1.5 px-3 py-1.5 text-xs"
            >
              {loadingEdge ? <Spinner className="h-3.5 w-3.5" /> : <Icon name="backtest" className="h-3.5 w-3.5" />}
              Use backtest numbers
            </button>
          ) : null}
        </div>

        {!edge ? (
          <p className="neu-inset mt-3 p-3 text-xs text-muted-foreground">
            Log at least 10 closed trades in the Journal (or press the button to borrow the backtest's
            measured win rate) and this section will tell you whether your risk per trade is inside the
            fractional-Kelly bound.
          </p>
        ) : (
          <>
            <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-5">
              <Metric label="Win rate" value={`${edge.winRate.toFixed(1)}%`} sub={`n=${edge.n}`} />
              <Metric label="Avg win" value={`+${edge.avgWinR.toFixed(2)}R`} />
              <Metric label="Avg loss" value={`−${edge.avgLossR.toFixed(2)}R`} />
              <Metric
                label="Full Kelly"
                value={k?.edge ? `${k.full.toFixed(1)}%` : 'no edge'}
                sub="do not use this"
              />
              <Metric
                label="Quarter Kelly"
                value={k?.edge ? `${k.quarter.toFixed(2)}%` : '—'}
                sub="upper bound"
                accent
              />
            </div>

            {k?.edge ? (
              <div
                className={`neu-inset mt-3 p-3 ${
                  effectiveRisk <= k.quarter ? 'border-gain/30' : 'border-destructive/30'
                }`}
              >
                <p
                  className={`flex items-center gap-2 text-xs font-semibold ${
                    effectiveRisk <= k.quarter ? 'text-gain' : 'text-destructive'
                  }`}
                >
                  <Icon name={effectiveRisk <= k.quarter ? 'check' : 'warning'} className="h-4 w-4" />
                  {effectiveRisk <= k.quarter
                    ? `Your ${effectiveRisk}% risk sits inside the quarter-Kelly bound of ${k.quarter.toFixed(2)}%`
                    : `Your ${effectiveRisk}% risk exceeds the quarter-Kelly bound of ${k.quarter.toFixed(2)}% — size down`}
                </p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Full Kelly maximises growth but assumes the win rate is known exactly and tolerates 50%+
                  drawdowns. Betting above Kelly raises the risk of ruin with no growth benefit, so this panel
                  treats quarter-Kelly as a ceiling, not a target (12 §5).
                </p>
              </div>
            ) : (
              <p className="neu-inset mt-3 border-destructive/30 p-3 text-xs text-destructive">
                These numbers show no positive edge (Kelly ≤ 0). Any position size is too big until the
                method or the sample changes.
              </p>
            )}

            {risk ? (
              <div className="mt-4">
                <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
                  Simulated over 200 trades at {effectiveRisk}% risk
                </p>
                <div className="mt-2 grid grid-cols-2 gap-3 lg:grid-cols-5">
                  <Metric label="Chance of −10%" value={`${risk.probDD10.toFixed(0)}%`} />
                  <Metric
                    label="Chance of −20%"
                    value={`${risk.probDD20.toFixed(0)}%`}
                    tone={risk.probDD20 > 5 ? 'loss' : 'gain'}
                    sub="keep under 5%"
                  />
                  <Metric label="Chance of −35%" value={`${risk.probDD35.toFixed(0)}%`} />
                  <Metric label="Losing half the budget" value={`${risk.ruin.toFixed(1)}%`} tone={risk.ruin > 1 ? 'loss' : 'gain'} />
                  <Metric
                    label="Median outcome"
                    value={`${risk.medianEnd > 0 ? '+' : ''}${risk.medianEnd.toFixed(0)}%`}
                    tone={risk.medianEnd > 0 ? 'gain' : 'loss'}
                    sub={`5th pct ${risk.p05End.toFixed(0)}%`}
                  />
                </div>
              </div>
            ) : null}
          </>
        )}
      </section>

      {/* --------------------------------------- streaks + drawdown ladder */}
      <div className="grid gap-5 lg:grid-cols-2">
        <section className="neu-card p-4">
          <h2 className="text-sm font-semibold">What a losing streak costs</h2>
          <p className="text-[11px] text-muted-foreground">
            With a 30–40% win rate, eight losses in a row is normal, not unlucky (12 §6)
          </p>
          <div className="neu-inset mt-3 overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Risk/trade</th>
                  <th className="px-3 py-2 text-right font-medium">8 losses</th>
                  <th className="px-3 py-2 text-right font-medium">15 losses</th>
                  <th className="px-3 py-2 text-right font-medium">Recovery after 8</th>
                </tr>
              </thead>
              <tbody>
                {[0.5, 1, 2, 5, 10].map((r) => {
                  const a = losingStreak(r, 8);
                  const b = losingStreak(r, 15);
                  const isMine = Math.abs(r - effectiveRisk) < 0.01;
                  return (
                    <tr
                      key={r}
                      className={`border-t border-white/[0.04] ${isMine ? 'bg-primary/10' : ''}`}
                    >
                      <td className="px-3 py-2 font-medium">
                        {r}%{isMine ? <span className="ml-1 text-[10px] text-primary-soft">you</span> : null}
                      </td>
                      <td className="stat-value px-3 py-2 text-right text-loss">−{a.drawdown.toFixed(1)}%</td>
                      <td className="stat-value px-3 py-2 text-right text-loss">−{b.drawdown.toFixed(1)}%</td>
                      <td className="stat-value px-3 py-2 text-right">+{a.recoveryNeeded.toFixed(1)}%</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section className="neu-card p-4">
          <h2 className="text-sm font-semibold">Drawdown de-risking ladder</h2>
          <p className="text-[11px] text-muted-foreground">
            Cut size mechanically as equity falls, restore it only after recovering half the way back (12 §8)
          </p>
          <p className="mt-3 text-[11px] text-muted-foreground">
            Measured from your equity history:{' '}
            <span className={`stat-value ${drawdownPercent > 5 ? 'text-loss' : 'text-foreground'}`}>
              {drawdownPercent.toFixed(2)}%
            </span>{' '}
            below the peak of {money(ctx.equity?.peak ?? 0)}
            {ctx.equity?.samples
              ? ` over ${ctx.equity.samples} snapshot${ctx.equity.samples === 1 ? '' : 's'}`
              : ' — building history'}
          </p>

          <div
            className={`neu-inset mt-3 p-3 ${
              ladder.step === 0 ? 'border-gain/30' : ladder.step >= 3 ? 'border-destructive/30' : 'border-secondary/30'
            }`}
          >
            <p
              className={`text-xs font-semibold ${
                ladder.step === 0 ? 'text-gain' : ladder.step >= 3 ? 'text-destructive' : 'text-secondary'
              }`}
            >
              Step {ladder.step}: {ladder.action}
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              Risk per trade becomes{' '}
              <span className="stat-value text-foreground">
                {effectiveRisk}% ({money((budget * effectiveRisk) / 100)})
              </span>
              {ladder.multiplier < 1 ? ` — reduced from ${tier.riskPerTrade}%` : ''}
            </p>
          </div>

          <ul className="mt-3 space-y-1 text-[11px] text-muted-foreground">
            <li>0–5% · normal tier settings</li>
            <li>5–10% · risk × 0.75, A1/A2 setups only</li>
            <li>10–15% · risk × 0.5, no leverage sleeve</li>
            <li>15–20% · risk × 0.25, spot only, one position</li>
            <li>&gt;20% · stop and review against 10-review-metrics.md</li>
          </ul>
        </section>
      </div>

      <p className="text-[11px] text-muted-foreground">
        Every rule here is written down in{' '}
        <span className="text-accent">references/12-money-management-and-budget.md</span>, which the analysis
        engine also reads — so the sizing it suggests and the sizing on this page come from the same document.
      </p>
    </div>
  );
}

function Intro() {
  return (
    <div className="neu-card p-4">
      <h2 className="text-sm font-semibold">Money management</h2>
      <p className="text-xs text-muted-foreground">
        Position sizing is the only part of trading fully under your control, and the part that decides
        whether an edge ever reaches your account. This page turns your USDT budget into concrete sizes for
        investing, spot swings and leveraged trades at a low or mid risk setting.
      </p>
    </div>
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
