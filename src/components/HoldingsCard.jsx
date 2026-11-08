// Holdings management, moved out of the Investment page so it can live on the
// My Wallet page: the cash (USDT) row, each position with its live value and
// KEEP/SELL read, the sleeve it belongs to, and the exposure guard.

import { useCallback, useEffect, useState } from 'react';
import Icon, { Spinner } from './Icons.jsx';
import { CoinSearch } from './CryptoPage.jsx';
import { VERDICT_TAG } from './InvestPicks.jsx';
import ConfirmDialog from './ConfirmDialog.jsx';
import AlertModal from './AlertModal.jsx';
import { EmptyState } from './Skeleton.jsx';
import { api } from '../lib/api.js';
import { addAlertOnce } from '../lib/alerts.js';
import {
  addHolding,
  dedupePortfolio,
  holdingPnl,
  patchHolding,
  removeHolding,
  sortByValue,
  usePortfolio,
} from '../lib/portfolio.js';
import { cashBudget, checkExposure, isCash, limitGroupOf } from '../lib/risk.js';
import { LOCAL_COINS } from '../lib/coinlist.js';
import { money, pct, pctClass } from '../lib/format.js';
import { useActiveInterval } from '../lib/pageActive.js';

// Offline one-tap picks: the budget currency first, then the majors.
const QUICK_ADD = ['tether', 'bitcoin', 'ethereum', 'solana'].map((id) =>
  LOCAL_COINS.find((c) => c.id === id)
);
// ------------------------------------------------------------------ portfolio
export default function HoldingsCard({ onOpenCoin }) {
  const [portfolio] = usePortfolio();
  const [prices, setPrices] = useState({});
  const [pending, setPending] = useState(null);
  const [draft, setDraft] = useState({ coin: null, buyPrice: '', amount: '', sleeve: 'investment' });

  const ids = [...new Set(portfolio.map((h) => h.coinId))];

  // Portfolios saved before same-coin buys were averaged can hold duplicate
  // rows for one coin — fold them into a single averaged position. Runs again
  // after server hydration in case the durable copy still has duplicates.
  useEffect(() => {
    if (ids.length !== portfolio.length) dedupePortfolio();
  }, [portfolio, ids.length]);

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

  const totals = portfolio.reduce(
    (acc, h) => {
      const price = isCash(h.symbol) ? 1 : prices?.[h.coinId]?.usd;
      const { usd } = holdingPnl(h, price);
      const amount = Number(h.amount);
      if (Number.isFinite(usd)) acc.pnl += usd;
      if (Number.isFinite(amount) && Number.isFinite(price)) acc.value += amount * price;
      return acc;
    },
    { pnl: 0, value: 0 }
  );
  const budget = cashBudget(portfolio);
  const ordered = sortByValue(portfolio, prices);
  const draftIsCash = draft.coin ? isCash(draft.coin.symbol) : false;

  const submit = () => {
    if (!draft.coin) return;
    addHolding({ ...draft.coin, sleeve: draft.sleeve || 'investment' }, draft.buyPrice, draft.amount);
    setDraft({ coin: null, buyPrice: '', amount: '', sleeve: 'investment' });
  };

  return (
    <section className="neu-card p-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">Holdings</h2>
          <p className="text-xs text-muted-foreground">
            What you own, largest first. USDT is tracked as budget; every coin gets a KEEP vs SELL read.
          </p>
        </div>
        {portfolio.length ? (
          <div className="text-right">
            <p className={`stat-value text-sm ${pctClass(totals.pnl)}`}>
              {totals.pnl >= 0 ? '+' : ''}
              {money(totals.pnl)}
            </p>
            <p className="text-[11px] text-muted-foreground">
              {totals.value ? `${money(totals.value)} total` : 'set amounts to see value'}
              {budget > 0 ? ` · ${money(budget)} budget` : ''}
            </p>
          </div>
        ) : null}
      </div>

      {/* ------------------------------------------------------- add holding */}
      <div className="neu-inset mt-3 p-3">
        {draft.coin ? (
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              {draft.coin.image ? <img src={draft.coin.image} alt="" className="h-6 w-6 rounded-full" /> : null}
              <p className="flex-1 text-sm font-medium">
                {draft.coin.name}{' '}
                <span className="stat-value text-xs text-muted-foreground">{draft.coin.symbol}</span>
              </p>
              <button
                type="button"
                onClick={() => setDraft({ coin: null, buyPrice: '', amount: '', sleeve: 'investment' })}
                aria-label="Cancel"
                className="icon-btn focus-ring"
              >
                <Icon name="close" className="h-3.5 w-3.5" />
              </button>
            </div>
            {draftIsCash ? (
              // USDT and friends are the trading budget, not a trade: no entry
              // price to ask for, and no P&L to track.
              <>
                <label className="block text-xs">
                  <span className="mb-1 block text-muted-foreground">
                    Amount of {draft.coin.symbol} you hold
                  </span>
                  <input
                    type="number"
                    inputMode="decimal"
                    autoFocus
                    value={draft.amount}
                    onChange={(e) => setDraft((d) => ({ ...d, amount: e.target.value }))}
                    className="neu-input focus-ring stat-value text-sm"
                  />
                </label>
                <p className="text-[11px] text-muted-foreground">
                  {draft.coin.symbol} is your quote currency, so it is tracked as{' '}
                  <span className="text-accent">trading budget</span> — no buy price, no P&amp;L. Every
                  position size on the Money page is calculated from it.
                </p>
              </>
            ) : (
              <div className="space-y-2">
                <div className="text-xs">
                  <span className="mb-1 block text-muted-foreground">
                    Which pot of money is this? (drives the sleeve limits on the Money page)
                  </span>
                  <div className="flex gap-1.5">
                    {[
                      ['investment', 'Investment'],
                      ['swing', 'Spot swing'],
                      ['leverage', 'Leverage'],
                    ].map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setDraft((d) => ({ ...d, sleeve: id }))}
                        aria-pressed={(draft.sleeve || 'investment') === id}
                        className={`${
                          (draft.sleeve || 'investment') === id ? 'neu-toggle-on' : 'neu-toggle'
                        } focus-ring flex-1 px-2 py-1.5 text-[11px]`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                <label className="text-xs">
                  <span className="mb-1 block text-muted-foreground">Buy price ($)</span>
                  <input
                    type="number"
                    inputMode="decimal"
                    value={draft.buyPrice}
                    onChange={(e) => setDraft((d) => ({ ...d, buyPrice: e.target.value }))}
                    className="neu-input focus-ring stat-value text-sm"
                  />
                </label>
                <label className="text-xs">
                  <span className="mb-1 block text-muted-foreground">Amount (optional)</span>
                  <input
                    type="number"
                    inputMode="decimal"
                    value={draft.amount}
                    onChange={(e) => setDraft((d) => ({ ...d, amount: e.target.value }))}
                    className="neu-input focus-ring stat-value text-sm"
                  />
                </label>
                </div>
              </div>
            )}
            {draftIsCash ? null : <ExposurePreview portfolio={portfolio} candidate={draft.coin.symbol} />}
            <button
              type="button"
              onClick={submit}
              disabled={draftIsCash ? !Number(draft.amount) : !Number(draft.buyPrice)}
              className="neu-btn-primary focus-ring w-full px-3 py-2 text-xs"
            >
              {draftIsCash ? `Add ${draft.coin.symbol} budget` : 'Add holding'}
            </button>
          </div>
        ) : (
          <>
            <CoinSearch
              onPick={(c) => setDraft({ coin: c, buyPrice: '', amount: '', sleeve: 'investment' })}
              placeholder="Add a holding…"
            />
            {/* Zero-network path. Topping up the USDT budget is the most common
                action here and must never depend on the coin search upstream. */}
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-muted-foreground">Quick add</span>
              {QUICK_ADD.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setDraft({ coin: c, buyPrice: '', amount: '', sleeve: 'investment' })}
                  className="neu-pill focus-ring px-2 py-1 text-[11px]"
                >
                  {isCash(c.symbol) ? `${c.symbol} budget` : c.symbol}
                </button>
              ))}
            </div>
          </>
        )}
      </div>

      {/* ---------------------------------------------------------- holdings */}
      {portfolio.length ? (
        <ul className="mt-3 space-y-2">
          {ordered.map((h) =>
            isCash(h.symbol) ? (
              <CashRow key={h.id} holding={h} onRemove={() => setPending(h)} onEdit={patchHolding} />
            ) : (
              <HoldingCard
                key={h.id}
                holding={h}
                price={prices?.[h.coinId]?.usd}
                onRemove={() => setPending(h)}
                onOpenCoin={onOpenCoin}
              />
            )
          )}
        </ul>
      ) : (
        <div className="mt-3">
          <EmptyState
            icon={<Icon name="wallet" className="h-5 w-5 text-muted-foreground" />}
            title="Your portfolio is empty"
            hint="Search a coin above to add your first holding — then Nima watches it for you and tells you when to keep or sell."
          />
        </div>
      )}

      <ConfirmDialog
        open={Boolean(pending)}
        title="Remove this holding?"
        body={pending ? `${pending.symbol} will be removed from your portfolio. This cannot be undone.` : ''}
        onCancel={() => setPending(null)}
        onConfirm={() => {
          removeHolding(pending.id);
          setPending(null);
        }}
      />
    </section>
  );
}

// Each holding's KEEP/SELL read is a paid call, so refresh well inside the
// server's 30-minute cache window and only while the window is visible.
// Without this, a five-holding portfolio would buy the same answer ~700 times a day.
/** The budget row: editable amount, no entry price, no verdict. */
function CashRow({ holding, onRemove, onEdit }) {
  const [editing, setEditing] = useState(false);
  const [amount, setAmount] = useState(String(holding.amount ?? ''));

  return (
    <li className="neu-inset border-accent/25 p-3">
      <div className="flex flex-wrap items-center gap-3">
        {holding.image ? (
          <img src={holding.image} alt="" className="h-8 w-8 rounded-full shadow-neu-xs" />
        ) : (
          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-surface text-[10px] shadow-neu-xs">
            {holding.symbol?.slice(0, 2)}
          </div>
        )}
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">
            {holding.symbol} <span className="neu-pill ml-1 text-[10px] text-accent">trading budget</span>
          </p>
          <p className="text-[11px] text-muted-foreground">
            Quote currency — funds every position size on the Money page
          </p>
        </div>
        <div className="text-right">
          <p className="stat-value text-sm text-accent">{money(Number(holding.amount) || 0)}</p>
          <p className="text-[11px] text-muted-foreground">available</p>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setEditing((v) => !v)}
            className="neu-btn focus-ring px-2 py-0.5 text-[11px]"
          >
            {editing ? 'Cancel' : 'Edit'}
          </button>
          <button
            type="button"
            onClick={onRemove}
            aria-label={`Remove ${holding.symbol}`}
            className="icon-btn-danger focus-ring"
          >
            <Icon name="trash" className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {editing ? (
        <div className="mt-2.5 flex items-end gap-2">
          <label className="flex-1 text-[11px]">
            <span className="mb-1 block text-muted-foreground">Amount</span>
            <input
              type="number"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="neu-input focus-ring stat-value px-2 py-1.5 text-xs"
            />
          </label>
          <button
            type="button"
            onClick={() => {
              onEdit(holding.id, { amount: Number(amount) || null, buyPrice: 1, cash: true });
              setEditing(false);
            }}
            className="neu-btn-primary focus-ring px-3 py-1.5 text-[11px]"
          >
            Save
          </button>
        </div>
      ) : null}
    </li>
  );
}

/** Warns *before* you add a position that would breach 05-risk's limits. */
function ExposurePreview({ portfolio, candidate }) {
  const before = checkExposure(portfolio);
  const after = checkExposure(portfolio, candidate);
  const newViolations = after.violations.filter((v) => !before.violations.includes(v));
  if (!newViolations.length) return null;
  return (
    <div className="neu-inset border-destructive/30 p-2.5">
      <p className="flex items-center gap-1.5 text-[11px] font-semibold text-destructive">
        <Icon name="warning" className="h-3.5 w-3.5" />
        Adding {candidate} breaches your own risk rules
      </p>
      <ul className="mt-1 space-y-0.5">
        {newViolations.map((v) => (
          <li key={v} className="text-[11px] text-muted-foreground">
            • {v}
          </li>
        ))}
      </ul>
      <p className="mt-1 text-[10px] text-muted-foreground/80">
        {candidate} sits in the “{limitGroupOf(candidate) === 'beta' ? 'majors + large-cap L1' : limitGroupOf(candidate)}”
        group. You can still add it — this is a warning, not a lock.
      </p>
    </div>
  );
}

const VERDICT_REFRESH_MS = 30 * 60 * 1000;

function HoldingCard({ holding, price, onRemove, onOpenCoin }) {
  const [verdict, setVerdict] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [editing, setEditing] = useState(false);
  const [buyPrice, setBuyPrice] = useState(String(holding.buyPrice ?? ''));
  const [amount, setAmount] = useState(String(holding.amount ?? ''));
  const [alerted, setAlerted] = useState(false);
  const [alertOpen, setAlertOpen] = useState(false);

  const load = useCallback(
    async (force = false) => {
      if (!Number(holding.buyPrice)) return;
      setLoading(true);
      try {
        const out = await api.invest({
          action: 'coin',
          coinId: holding.coinId,
          symbol: holding.symbol,
          buyPrice: Number(holding.buyPrice),
          amount: Number(holding.amount) || undefined,
          force,
        });
        setVerdict(out);
        setError(null);
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    },
    [holding.coinId, holding.symbol, holding.buyPrice, holding.amount]
  );

  // Paid call: only while this page is on screen (see lib/pageActive.js).
  useActiveInterval(load, VERDICT_REFRESH_MS);

  // One protective alert per sell/reduce call — never spammed.
  useEffect(() => {
    if (alerted || !verdict?.suggestedAlert) return;
    if (!['sell', 'reduce'].includes(verdict.verdict)) return;
    addAlertOnce({
      coinId: holding.coinId,
      name: holding.name,
      symbol: holding.symbol,
      image: holding.image,
      target: verdict.suggestedAlert.price,
      direction: verdict.suggestedAlert.direction,
      note: `Auto: ${verdict.suggestedAlert.note}`,
    });
    setAlerted(true);
  }, [verdict, alerted, holding]);

  const { pct: pnlPct, usd: pnlUsd } = holdingPnl(holding, price);
  const tag = VERDICT_TAG[verdict?.verdict];
  const keep = verdict ? !['sell', 'reduce', 'avoid'].includes(verdict.verdict) : null;

  const saveEdits = () => {
    patchHolding(holding.id, { buyPrice: Number(buyPrice) || null, amount: Number(amount) || null });
    setEditing(false);
  };

  return (
    <li className="neu-inset p-3">
      <div className="flex flex-wrap items-center gap-3">
        {holding.image ? (
          <img src={holding.image} alt="" className="h-8 w-8 rounded-full shadow-neu-xs" />
        ) : (
          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-surface text-[10px]">
            {holding.symbol?.slice(0, 2)}
          </div>
        )}
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">
            {holding.name} <span className="stat-value text-xs text-muted-foreground">{holding.symbol}</span>
          </p>
          <p className="stat-value text-[11px] text-muted-foreground">
            bought {money(holding.buyPrice)}
            {holding.amount ? ` · ${holding.amount} units` : ''} · now {money(price)}
          </p>
        </div>
        <div className="text-right">
          <p className={`stat-value text-sm ${pctClass(pnlPct)}`}>{pct(pnlPct)}</p>
          {Number.isFinite(pnlUsd) ? (
            <p className={`stat-value text-[11px] ${pctClass(pnlUsd)}`}>
              {pnlUsd >= 0 ? '+' : ''}
              {money(pnlUsd)}
            </p>
          ) : null}
        </div>
      </div>

      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        {loading && !verdict ? (
          <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <Spinner className="h-3 w-3" /> checking…
          </span>
        ) : null}

        {verdict ? (
          <>
            <span
              className={`neu-pill border text-[11px] font-semibold ${
                keep ? 'text-gain border-gain/35' : 'text-loss border-loss/35'
              }`}
            >
              {keep ? 'KEEP' : 'SELL'}
            </span>
            {tag ? <span className={`neu-pill border text-[11px] ${tag.className}`}>{tag.label}</span> : null}
            <span className="neu-pill text-[11px] text-accent">{verdict.categoryLabel}</span>
          </>
        ) : null}

        <div className="ml-auto flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setEditing((v) => !v)}
            className="neu-btn focus-ring px-2 py-0.5 text-[11px]"
          >
            {editing ? 'Cancel' : 'Edit'}
          </button>
          <button
            type="button"
            onClick={() => setAlertOpen(true)}
            title={`Set a price alert on ${holding.symbol}`}
            className="neu-btn focus-ring px-2 py-0.5 text-[11px]"
          >
            <Icon name="alerts" className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() =>
              onOpenCoin?.({ id: holding.coinId, name: holding.name, symbol: holding.symbol, image: holding.image })
            }
            className="neu-btn focus-ring px-2 py-0.5 text-[11px]"
          >
            Chart
          </button>
          <button
            type="button"
            onClick={onRemove}
            aria-label={`Remove ${holding.symbol}`}
            className="icon-btn-danger focus-ring"
          >
            <Icon name="trash" className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {editing ? (
        <div className="mt-2.5 grid grid-cols-3 items-end gap-2">
          <label className="text-[11px]">
            <span className="mb-1 block text-muted-foreground">Buy price</span>
            <input
              type="number"
              value={buyPrice}
              onChange={(e) => setBuyPrice(e.target.value)}
              className="neu-input focus-ring stat-value px-2 py-1.5 text-xs"
            />
          </label>
          <label className="text-[11px]">
            <span className="mb-1 block text-muted-foreground">Amount</span>
            <input
              type="number"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="neu-input focus-ring stat-value px-2 py-1.5 text-xs"
            />
          </label>
          <button type="button" onClick={saveEdits} className="neu-btn-primary focus-ring px-2 py-1.5 text-[11px]">
            Save
          </button>
        </div>
      ) : null}

      {verdict?.reason ? (
        <details className="mt-2 text-[11px]">
          <summary className="focus-ring inline-flex min-h-[24px] min-w-[24px] cursor-pointer items-center text-muted-foreground">Why</summary>
          <p className="mt-1.5 leading-relaxed text-muted-foreground">{verdict.reason}</p>
          <ul className="mt-1.5 space-y-1">
            {(verdict.points || []).map((p) => (
              <li key={p} className="text-muted-foreground">
                • {p}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {error ? <p className="mt-2 text-[11px] text-destructive">{error}</p> : null}

      {alertOpen ? (
        <AlertModal
          coin={{ id: holding.coinId, name: holding.name, symbol: holding.symbol, image: holding.image }}
          onClose={() => setAlertOpen(false)}
        />
      ) : null}
    </li>
  );
}