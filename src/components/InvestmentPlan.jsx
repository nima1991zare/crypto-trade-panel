// "How should I invest my money on this signal?" — answered in USDT, from your
// real budget, for whichever panel the signal came from.
//
// The levels come from the analysis; every number below is computed locally from
// 12-money-management-and-budget.md so the arithmetic is never left to the model.

import Icon from './Icons.jsx';
import { money } from '../lib/format.js';
import { planFromSignal } from '../lib/money.js';
import useMoneyContext from '../lib/useMoneyContext.js';

export default function InvestmentPlan({ panel, signal, symbol, onNavigate }) {
  const ctx = useMoneyContext();
  const isLeverage = panel === 'leverage';
  const sleeve = isLeverage ? 'leverage' : 'swing';

  if (!signal || signal.signal === 'no_trade') return null;

  if (!ctx.hasBudget) {
    return (
      <div className="neu-inset mt-3 border-accent/25 p-3">
        <p className="flex items-center gap-2 text-xs font-semibold text-accent">
          <Icon name="dollar" className="h-4 w-4" />
          Add your USDT to size this trade
        </p>
        <p className="mt-1 text-[11px] text-muted-foreground">
          Money management works from your USDT holding. Add it on the Investment page (no buy price asked)
          and this box will show exactly how much to commit, in USDT.
        </p>
        {onNavigate ? (
          <button
            type="button"
            onClick={() => onNavigate('investment')}
            className="neu-btn focus-ring mt-2 px-2.5 py-1 text-[11px] font-medium"
          >
            Add USDT
          </button>
        ) : null}
      </div>
    );
  }

  const plan = planFromSignal({
    panel,
    signal,
    budget: ctx.budget,
    tierId: ctx.tierId,
    sleeveFree: ctx.usage.free[sleeve],
    riskPercentOverride: ctx.effectiveRisk,
  });

  if (!plan.tradable) {
    return (
      <div className="neu-inset mt-3 p-3">
        <p className="text-[11px] text-muted-foreground">
          <Icon name="info" className="mr-1 inline h-3 w-3" />
          {plan.reason}
        </p>
      </div>
    );
  }

  const sleeveExhausted = ctx.usage.free[sleeve] <= 0;

  return (
    <div className="neu-inset mt-3 border-accent/25 p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="flex items-center gap-1.5 text-xs font-semibold text-accent">
          <Icon name="dollar" className="h-3.5 w-3.5" />
          How to invest this — {ctx.tier.label.toLowerCase()}, {ctx.effectiveRisk}% of {money(ctx.budget)}
        </p>
        <p className="text-[10px] text-muted-foreground">
          {isLeverage ? 'leverage sleeve' : 'spot swing sleeve'} · {money(ctx.usage.free[sleeve])} free
        </p>
      </div>

      {/* the numbers you actually type into the exchange */}
      <div className="mt-2 grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Cell
          label={isLeverage ? 'Margin to post' : 'USDT to spend'}
          value={money(plan.marginUsdt)}
          accent
        />
        <Cell label="Position size" value={`${trim(plan.units)} ${symbol || ''}`.trim()} />
        <Cell label="Risk if stopped" value={money(plan.riskUsdt)} tone="loss" />
        <Cell
          label={isLeverage ? `Leverage ×${plan.leverage}` : 'Notional'}
          value={isLeverage ? money(plan.notionalUsdt) : money(plan.notionalUsdt)}
          sub={isLeverage ? `stop ${plan.stopPercent}% away` : `stop ${plan.stopPercent}% away`}
        />
      </div>

      {/* what each target is worth in money */}
      {plan.targets.length ? (
        <div className="mt-2.5 overflow-x-auto">
          <table className="w-full min-w-[380px] text-[11px]">
            <thead className="text-muted-foreground">
              <tr>
                <th className="py-1 text-left font-medium">Target</th>
                <th className="py-1 text-right font-medium">Price</th>
                <th className="py-1 text-right font-medium">Move</th>
                <th className="py-1 text-right font-medium">R</th>
                <th className="py-1 text-right font-medium">Profit</th>
              </tr>
            </thead>
            <tbody>
              {plan.targets.map((t) => (
                <tr key={t.label} className="border-t border-white/[0.04]">
                  <td className="py-1 font-medium">{t.label}</td>
                  <td className="stat-value py-1 text-right">{t.price}</td>
                  <td className="stat-value py-1 text-right text-muted-foreground">
                    {t.movePercent > 0 ? '+' : ''}
                    {t.movePercent}%
                  </td>
                  <td className={`stat-value py-1 text-right ${t.r >= 2 ? 'text-gain' : 'text-secondary'}`}>
                    {t.r}R
                  </td>
                  <td className="stat-value py-1 text-right text-gain">+{money(t.profit)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {plan.ladderProfit !== null ? (
            <p className="mt-1 text-[10px] text-muted-foreground">
              Closing a quarter at each target as the playbook prescribes yields{' '}
              <span className="stat-value text-gain">+{money(plan.ladderProfit)}</span> if all four are hit.
            </p>
          ) : null}
        </div>
      ) : null}

      {/* honest flags */}
      <ul className="mt-2 space-y-1">
        {!plan.meetsRR ? (
          <Flag tone="loss">
            First target is only {plan.rr1}R — your tier requires {plan.minRR}R. The playbook says skip it.
          </Flag>
        ) : null}
        {plan.cappedBy ? (
          <Flag tone="secondary">
            Size reduced by the {plan.cappedBy}: risk is {money(plan.riskUsdt)} instead of the full{' '}
            {money((ctx.budget * ctx.effectiveRisk) / 100)}.
          </Flag>
        ) : null}
        {sleeveExhausted ? (
          <Flag tone="loss">
            The {isLeverage ? 'leverage' : 'spot swing'} sleeve is fully used. Close something or wait.
          </Flag>
        ) : null}
        {plan.leverageCappedBy ? (
          <Flag tone="secondary">
            Signal suggested ×{plan.leverageSuggested}; reduced to ×{plan.leverage} by the{' '}
            {plan.leverageCappedBy}
            {plan.liqPrice ? ` (liquidation ${money(plan.liqPrice)})` : ''}.
          </Flag>
        ) : null}
        {isLeverage && plan.liqPrice && !plan.leverageCappedBy ? (
          <Flag tone="muted">
            Liquidation at {money(plan.liqPrice)} — {(100 / plan.leverage - 0.5).toFixed(1)}% away versus a{' '}
            {plan.stopPercent}% stop.
          </Flag>
        ) : null}
        {ctx.ladder.step > 0 ? (
          <Flag tone="secondary">
            Drawdown {ctx.drawdownPercent}% puts you on ladder step {ctx.ladder.step}: {ctx.ladder.action}.
          </Flag>
        ) : null}
        {ctx.positions.length >= ctx.tier.maxPositions ? (
          <Flag tone="loss">
            You already hold {ctx.positions.length} positions and your tier allows {ctx.tier.maxPositions}.
          </Flag>
        ) : null}
      </ul>
    </div>
  );
}

function Cell({ label, value, sub, tone, accent }) {
  const toneClass = tone === 'loss' ? 'text-loss' : accent ? 'text-accent' : '';
  return (
    <div className="rounded-lg bg-background/40 p-2">
      <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={`stat-value text-sm ${toneClass}`}>{value}</p>
      {sub ? <p className="text-[10px] text-muted-foreground">{sub}</p> : null}
    </div>
  );
}

function Flag({ tone, children }) {
  const cls =
    tone === 'loss' ? 'text-loss' : tone === 'secondary' ? 'text-secondary' : 'text-muted-foreground';
  return (
    <li className={`flex items-start gap-1.5 text-[11px] ${cls}`}>
      <Icon name={tone === 'muted' ? 'info' : 'warning'} className="mt-0.5 h-3 w-3 shrink-0" />
      <span>{children}</span>
    </li>
  );
}

function trim(n) {
  if (!Number.isFinite(n)) return '—';
  if (n >= 1000) return n.toFixed(2);
  if (n >= 1) return n.toFixed(4);
  return n.toPrecision(6);
}
