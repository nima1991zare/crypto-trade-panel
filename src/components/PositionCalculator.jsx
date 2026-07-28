import { useEffect, useMemo, useState } from 'react';
import Icon from './Icons.jsx';
import { firstNumber, money } from '../lib/format.js';
import { useSetting } from '../lib/settings.js';
import useMoneyContext from '../lib/useMoneyContext.js';
import { liquidationCheck } from '../lib/risk.js';



/**
 * The documentation's sizing formula:
 *   risk amount   = account x risk%
 *   stop distance = |entry - stop|
 *   position size = risk amount / stop distance
 */
export default function PositionCalculator({ result }) {
  const ls = result?.long_short || {};
  const bs = result?.buy_sell || {};
  const usingLeverage = Boolean(ls.signal && ls.signal !== 'no_trade');
  const source = usingLeverage ? ls : bs;

  // Default the account to your real USDT budget so this and the per-signal plan
  // above never disagree. Persisted in the database (see lib/settings.js).
  const ctx = useMoneyContext();
  const [account, setAccount] = useSetting('accountSize', '');
  const effectiveAccount = account || (ctx.budget ? String(ctx.budget) : '1000');
  const [risk, setRisk] = useSetting('riskPercent', '1');
  const [entry, setEntry] = useState('');
  const [stop, setStop] = useState('');
  const [leverage, setLeverage] = useSetting('leverage', '5');

  // Prefill leverage from the signal itself when it proposes one (e.g. "X5").
  useEffect(() => {
    const fromSignal = firstNumber(ls.leverage);
    if (usingLeverage && Number.isFinite(fromSignal) && fromSignal >= 1) {
      setLeverage(String(fromSignal));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ls.leverage, usingLeverage]);

  useEffect(() => {
    setEntry(String(firstNumber(source.entry) ?? ''));
    setStop(String(firstNumber(source.stop_loss) ?? ''));
  }, [source.entry, source.stop_loss]);



  const calc = useMemo(() => {
    const a = Number(effectiveAccount);
    const r = Number(risk);
    const e = Number(entry);
    const s = Number(stop);
    if (![a, r, e, s].every(Number.isFinite) || a <= 0 || r <= 0 || e <= 0 || s <= 0) return null;
    const distance = Math.abs(e - s);
    if (distance === 0) return null;
    const riskAmount = (a * r) / 100;
    const units = riskAmount / distance;
    return {
      riskAmount,
      distance,
      distancePct: (distance / e) * 100,
      units,
      notional: units * e,
    };
  }, [effectiveAccount, risk, entry, stop]);

  return (
    <section className="neu-card p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold">Position calculator</h3>
        <p className="text-[11px] text-muted-foreground">
          Prefilled from the {usingLeverage ? 'long/short' : 'buy/sell'} panel
        </p>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Field label="Account (USDT)" value={effectiveAccount} onChange={setAccount} />
        <Field label="Risk (%)" value={risk} onChange={setRisk} step="0.1" />
        <Field label="Entry" value={entry} onChange={setEntry} />
        <Field label="Stop" value={stop} onChange={setStop} />
        <Field label="Leverage (×)" value={leverage} onChange={setLeverage} step="1" />
      </div>

      {calc ? (
        <>
          <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Out label="Risk amount" value={money(calc.riskAmount)} />
            <Out
              label="Stop distance"
              value={`${money(calc.distance, { currency: false })} (${calc.distancePct.toFixed(2)}%)`}
            />
            <Out label="Position size" value={`${trimUnits(calc.units)} units`} accent />
            <Out label="Notional" value={money(calc.notional)} />
            <Out label="Margin at chosen ×" value={money(calc.notional / Math.max(1, Number(leverage) || 1))} />
          </div>
          <LiquidationPanel entry={entry} stop={stop} leverage={leverage} onFix={setLeverage} />
        </>
      ) : (
        <p className="mt-4 text-xs text-muted-foreground">
          Fill in account size, risk percent, entry and stop to size the position.
        </p>
      )}

      <p className="mt-3 text-[11px] text-muted-foreground">
        Position size = (account × risk%) ÷ stop distance. On leverage, notional above your margin is what
        the exchange controls — the loss at your stop is still the risk amount.
      </p>
    </section>
  );
}

/**
 * 05-risk §3: the stop must sit at least 3× closer to entry than liquidation.
 * A stop beyond liquidation means the position effectively has no stop.
 */
function LiquidationPanel({ entry, stop, leverage, onFix }) {
  const check = liquidationCheck({ entry, stop, leverage });
  if (!check) return null;

  const tone = check.safe
    ? 'border-gain/30 text-gain'
    : check.ratio >= 2
    ? 'border-secondary/30 text-secondary'
    : 'border-destructive/30 text-destructive';

  return (
    <div className={`neu-inset mt-3 p-3 ${tone}`}>
      <div className="flex flex-wrap items-center gap-2">
        <Icon name={check.safe ? 'check' : 'warning'} className="h-4 w-4 shrink-0" />
        <p className="text-xs font-semibold">
          {check.safe
            ? `Liquidation is ${check.ratio}× further than your stop — safe`
            : `Liquidation is only ${check.ratio}× your stop distance — too close`}
        </p>
        {!check.safe ? (
          <button
            type="button"
            onClick={() => onFix(String(check.maxSafeLeverage))}
            className="neu-btn focus-ring ml-auto px-2 py-0.5 text-[11px] font-medium"
          >
            Use ×{check.maxSafeLeverage} instead
          </button>
        ) : null}
      </div>
      <div className="mt-2 grid grid-cols-2 gap-2 text-[11px] lg:grid-cols-4">
        <span className="text-muted-foreground">
          Stop distance <span className="stat-value text-foreground">{check.stopPct}%</span>
        </span>
        <span className="text-muted-foreground">
          Liquidation at <span className="stat-value text-foreground">{money(check.liqPrice)}</span>
        </span>
        <span className="text-muted-foreground">
          Adverse move to liq <span className="stat-value text-foreground">{check.liqMovePct}%</span>
        </span>
        <span className="text-muted-foreground">
          Max safe leverage <span className="stat-value text-foreground">×{check.maxSafeLeverage}</span>
        </span>
      </div>
      <p className="mt-2 text-[10px] text-muted-foreground">
        Assumes isolated margin and a 0.5% maintenance margin. Liquidation triggers on the exchange's mark
        price, not the last traded price, so leave more room than the arithmetic suggests (06 §3).
      </p>
    </div>
  );
}

function Field({ label, value, onChange, step = 'any' }) {
  return (
    <label className="block text-xs">
      <span className="mb-1 block text-muted-foreground">{label}</span>
      <input
        type="number"
        inputMode="decimal"
        step={step}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="neu-input focus-ring stat-value text-sm"
      />
    </label>
  );
}

function Out({ label, value, accent = false }) {
  return (
    <div className="neu-inset p-2.5">
      <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={`stat-value text-sm ${accent ? 'text-primary-soft' : ''}`}>{value}</p>
    </div>
  );
}

function trimUnits(n) {
  if (!Number.isFinite(n)) return '—';
  if (n >= 1000) return n.toFixed(2);
  if (n >= 1) return n.toFixed(4);
  return n.toPrecision(6);
}
