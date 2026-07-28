// Dashboard card: what crypto you hold right now and what it is worth in USDT.
// Deliberately compact — the full picture lives on the My Wallet page.

import { useMemo } from 'react';
import Icon from './Icons.jsx';
import { EmptyState } from './Skeleton.jsx';
import { money, pct, pctClass } from '../lib/format.js';
import { holdingPnl } from '../lib/portfolio.js';
import useMoneyContext from '../lib/useMoneyContext.js';

export default function WalletSummary({ onOpenCoin, onNavigate }) {
  const { positions, prices, budget, usage } = useMoneyContext();

  const rows = useMemo(
    () =>
      positions
        .map((h) => {
          const price = prices?.[h.coinId]?.usd;
          const amount = Number(h.amount);
          const value = Number.isFinite(price) && Number.isFinite(amount) ? price * amount : null;
          const { pct: pnlPct } = holdingPnl(h, price);
          return { ...h, price, value, pnlPct };
        })
        .sort((a, b) => (b.value ?? -1) - (a.value ?? -1)),
    [positions, prices]
  );

  const unrealised = positions.reduce((a, h) => {
    const { usd } = holdingPnl(h, prices?.[h.coinId]?.usd);
    return a + (Number.isFinite(usd) ? usd : 0);
  }, 0);

  return (
    <section className="neu-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">My wallet</h2>
          <p className="text-[11px] text-muted-foreground">What you hold, valued in USDT</p>
        </div>
        <div className="text-right">
          <p className="stat-value text-xl text-accent">{money(usage.equity)}</p>
          <p className="text-[11px] text-muted-foreground">
            {money(budget)} USDT free
            {unrealised !== 0 ? (
              <>
                {' · '}
                <span className={pctClass(unrealised)}>
                  {unrealised >= 0 ? '+' : ''}
                  {money(unrealised)}
                </span>
              </>
            ) : null}
          </p>
        </div>
      </div>

      <div className="mt-3">
        {!rows.length && !budget ? (
          <EmptyState
            icon={<Icon name="wallet" className="h-5 w-5 text-muted-foreground" />}
            title="Your wallet is empty"
            hint="Add your coins and your USDT — every position size in the panel is calculated from that budget."
            action={
              <button
                type="button"
                onClick={() => onNavigate?.('wallet')}
                className="neu-btn-primary focus-ring px-3 py-1.5 text-xs"
              >
                Open My Wallet
              </button>
            }
          />
        ) : (
          <>
            <ul className="space-y-1.5">
              {rows.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => onOpenCoin?.({ id: r.coinId, name: r.name, symbol: r.symbol, image: r.image })}
                    className="neu-inset focus-ring flex w-full items-center gap-3 p-2.5 text-left transition hover:border-primary/30"
                  >
                    {r.image ? (
                      <img src={r.image} alt="" className="h-7 w-7 shrink-0 rounded-full" />
                    ) : (
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-surface text-[10px]">
                        {r.symbol?.slice(0, 2)}
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{r.symbol}</span>
                      <span className="stat-value block text-[11px] text-muted-foreground">
                        {r.amount ?? '—'} @ {money(r.price)}
                      </span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="stat-value block text-sm text-accent">
                        {Number.isFinite(r.value) ? money(r.value) : 'set amount'}
                      </span>
                      <span className={`stat-value block text-[11px] ${pctClass(r.pnlPct)}`}>
                        {pct(r.pnlPct)}
                      </span>
                    </span>
                  </button>
                </li>
              ))}

              {budget > 0 ? (
                <li className="neu-inset flex items-center gap-3 border-accent/25 p-2.5">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-surface text-[10px] text-accent">
                    US
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">USDT</span>
                    <span className="block text-[11px] text-muted-foreground">trading budget</span>
                  </span>
                  <span className="stat-value shrink-0 text-sm text-accent">{money(budget)}</span>
                </li>
              ) : null}
            </ul>

            <button
              type="button"
              onClick={() => onNavigate?.('wallet')}
              className="neu-btn focus-ring mt-3 w-full px-3 py-1.5 text-xs font-medium"
            >
              Open My Wallet
            </button>
          </>
        )}
      </div>
    </section>
  );
}
