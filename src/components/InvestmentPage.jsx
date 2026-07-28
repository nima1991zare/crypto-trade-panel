import { useState } from 'react';
import Icon, { Spinner } from './Icons.jsx';
import { CoinSearch } from './CryptoPage.jsx';
import { InvestPicksList, VERDICT_TAG } from './InvestPicks.jsx';
import { SkeletonRows } from './Skeleton.jsx';
import { api } from '../lib/api.js';
import { addAlertOnce } from '../lib/alerts.js';
import { addHolding } from '../lib/portfolio.js';
import { money } from '../lib/format.js';

export default function InvestmentPage({ onOpenCoin, onNavigate }) {
  return (
    <div className="grid gap-5 xl:grid-cols-3">
      <div className="space-y-5 xl:col-span-2">
        <CoinVerdictCard onOpenCoin={onOpenCoin} onNavigate={onNavigate} />
      </div>
      <div className="xl:col-span-1">
        <InvestPicksList onOpenCoin={onOpenCoin} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- single coin
function CoinVerdictCard({ onOpenCoin, onNavigate }) {
  const [coin, setCoin] = useState(null);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [added, setAdded] = useState(false);

  const analyse = async (picked, force = false) => {
    setCoin(picked);
    setData(null);
    setError(null);
    setAdded(false);
    setLoading(true);
    try {
      const out = await api.invest({ action: 'coin', coinId: picked.id, symbol: picked.symbol, force });
      setData(out);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const tag = VERDICT_TAG[data?.verdict];

  return (
    <section className="neu-card p-4">
      <h2 className="text-sm font-semibold">Is this worth investing in?</h2>
      <p className="text-xs text-muted-foreground">
        Long-term spot view — plain language, no leverage, horizon of a month or more.
      </p>

      <div className="mt-3">
        <CoinSearch onPick={analyse} placeholder="Search any coin…" />
      </div>

      {loading ? (
        <div className="mt-4 space-y-3">
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <Spinner className="h-3.5 w-3.5" /> Studying {coin?.name}…
          </p>
          <SkeletonRows rows={5} />
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="neu-inset mt-4 border-destructive/30 p-3 text-xs text-destructive">
          {error}
        </p>
      ) : null}

      {data ? (
        <div className="mt-4 space-y-3">
          <div
            className={`neu-inset flex flex-wrap items-center gap-2 p-3 ${
              data.worthInvesting ? 'border-gain/30' : 'border-secondary/30'
            }`}
          >
            <Icon
              name={data.worthInvesting ? 'check' : 'warning'}
              className={`h-4 w-4 ${data.worthInvesting ? 'text-gain' : 'text-secondary'}`}
            />
            <p className={`text-xs font-semibold ${data.worthInvesting ? 'text-gain' : 'text-secondary'}`}>
              {data.worthInvesting
                ? `Worth investing in ${data.coin?.symbol} at this level`
                : `Not worth a new position in ${data.coin?.symbol} right now`}
            </p>
            {tag ? (
              <span className={`neu-pill ml-auto border text-[11px] font-semibold ${tag.className}`}>
                {tag.label}
              </span>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="neu-pill text-[11px] text-accent">{data.categoryLabel}</span>
            {(data.categories || []).slice(0, 4).map((c) => (
              <span key={c} className="neu-pill text-[11px] text-muted-foreground">
                {c}
              </span>
            ))}
            <span className="text-[11px] text-muted-foreground">Horizon: {data.horizon}</span>
          </div>

          <p className="text-sm leading-relaxed text-muted-foreground">{data.reason}</p>

          <ul className="space-y-1.5">
            {(data.points || []).map((p) => (
              <li key={p} className="flex gap-2 text-xs text-muted-foreground">
                <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-primary" />
                {p}
              </li>
            ))}
          </ul>

          {data.suggestedAlert ? (
            <div className="neu-inset flex flex-wrap items-center gap-2 border-primary/25 p-2.5">
              <p className="flex-1 text-xs text-primary-soft">
                Suggested alert: price {data.suggestedAlert.direction} {money(data.suggestedAlert.price)} —{' '}
                {data.suggestedAlert.note}
              </p>
              <button
                type="button"
                onClick={() =>
                  addAlertOnce({
                    coinId: data.coin.id,
                    name: data.coin.name,
                    symbol: data.coin.symbol,
                    image: coin?.image,
                    target: data.suggestedAlert.price,
                    direction: data.suggestedAlert.direction,
                    note: data.suggestedAlert.note,
                  })
                }
                className="neu-btn-primary focus-ring px-2.5 py-1 text-[11px]"
              >
                Create alert
              </button>
            </div>
          ) : null}

          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                addHolding({ ...coin, image: coin?.image }, data.coin?.price, null);
                setAdded(true);
              }}
              disabled={added}
              className="neu-btn-primary focus-ring flex items-center gap-1.5 px-3 py-1.5 text-xs"
            >
              <Icon name={added ? 'check' : 'plus'} className="h-3.5 w-3.5" />
              {added ? 'Added to My Wallet' : 'Add to My Wallet'}
            </button>
            {added ? (
              <button
                type="button"
                onClick={() => onNavigate?.('wallet')}
                className="neu-btn focus-ring px-3 py-1.5 text-xs font-medium"
              >
                Open My Wallet
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => onOpenCoin?.({ ...coin })}
              className="neu-btn focus-ring px-3 py-1.5 text-xs font-medium"
            >
              Open chart
            </button>
            <button
              type="button"
              onClick={() => analyse(coin, true)}
              className="neu-btn focus-ring px-3 py-1.5 text-xs font-medium"
            >
              Re-run fresh
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
