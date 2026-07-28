import { useEffect, useState } from 'react';
import Icon, { Spinner } from './Icons.jsx';
import ConfirmDialog from './ConfirmDialog.jsx';
import { EmptyState, SkeletonRows } from './Skeleton.jsx';
import { api } from '../lib/api.js';
import { timeAgo } from '../lib/format.js';

const OUTCOMES = [
  { id: 'open', label: 'Open', className: 'text-primary-soft border-primary/35' },
  { id: 'win', label: 'Win', className: 'text-gain border-gain/35' },
  { id: 'loss', label: 'Loss', className: 'text-loss border-loss/35' },
  { id: 'breakeven', label: 'Break-even', className: 'text-muted-foreground border-border' },
];

export default function JournalPage() {
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [pending, setPending] = useState(null);
  const [resolving, setResolving] = useState(false);
  const [resolveInfo, setResolveInfo] = useState(null);

  const load = async () => {
    try {
      const data = await api.journal();
      setEntries(Array.isArray(data) ? data : []);
      setError(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const patch = async (id, patchBody) => {
    setEntries((list) => list.map((e) => (e.id === id ? { ...e, ...patchBody } : e)));
    try {
      await api.journalPatch(id, patchBody);
    } catch (err) {
      setError(err.message);
      load();
    }
  };

  const stats = entries.reduce(
    (acc, e) => {
      acc.total += 1;
      if (e.outcome === 'open' || !e.outcome) acc.open += 1;
      if (e.outcome === 'win') acc.wins += 1;
      if (e.outcome === 'loss') acc.losses += 1;
      return acc;
    },
    { total: 0, open: 0, wins: 0, losses: 0 }
  );
  const decided = stats.wins + stats.losses;
  const winRate = decided ? (stats.wins / decided) * 100 : null;

  const resolve = async () => {
    setResolving(true);
    setError(null);
    try {
      const out = await api.journalResolve();
      setResolveInfo(out);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setResolving(false);
    }
  };

  // Expectancy counts CLOSED trades only — an open position's running R is not a result.
  const rMultiples = entries
    .filter((e) => ['win', 'loss', 'breakeven'].includes(e.outcome))
    .map((e) => Number(e.resultR))
    .filter(Number.isFinite);
  const expectancy = rMultiples.length
    ? rMultiples.reduce((a, b) => a + b, 0) / rMultiples.length
    : null;

  return (
    <div className="space-y-5">
      {/* --------------------------------------------------- auto-resolution bar */}
      <div className="neu-card flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">Resolve outcomes from price history</h2>
          <p className="text-[11px] text-muted-foreground">
            Walks real candles forward from each signal: waits for the entry to fill, then checks whether the
            stop or each target came first. Fills in R, MAE and MFE automatically. Outcomes you set by hand
            are never overwritten.
          </p>
          {resolveInfo ? (
            <p className="mt-1 text-[11px] text-gain">
              {resolveInfo.updated} entr{resolveInfo.updated === 1 ? 'y' : 'ies'} resolved
              {resolveInfo.stats
                ? ` · ${resolveInfo.stats.closed} closed · win ${resolveInfo.stats.winRate}% · expectancy ${
                    resolveInfo.stats.expectancyR > 0 ? '+' : ''
                  }${resolveInfo.stats.expectancyR}R`
                : ''}
            </p>
          ) : null}
        </div>
        <button
          type="button"
          onClick={resolve}
          disabled={resolving || !entries.length}
          className="neu-btn-primary focus-ring flex items-center gap-2 px-3 py-2 text-xs"
        >
          {resolving ? <Spinner className="h-3.5 w-3.5" /> : <Icon name="refresh" className="h-3.5 w-3.5" />}
          {resolving ? 'Walking price history…' : 'Resolve now'}
        </button>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Total logged" value={stats.total} />
        <Stat label="Open" value={stats.open} valueClass="text-primary-soft" />
        <Stat label="Closed W–L" value={`${stats.wins}–${stats.losses}`} />
        <Stat
          label="Win rate"
          value={winRate === null ? '—' : `${winRate.toFixed(0)}%`}
          valueClass={winRate === null ? '' : winRate >= 50 ? 'text-gain' : 'text-loss'}
        />
        <Stat
          label="Expectancy"
          value={expectancy === null ? '—' : `${expectancy > 0 ? '+' : ''}${expectancy.toFixed(2)}R`}
          valueClass={expectancy === null ? '' : expectancy > 0 ? 'text-gain' : 'text-loss'}
        />
      </div>

      {error ? (
        <p role="alert" className="neu-inset border-destructive/30 p-3 text-xs text-destructive">
          {error}
        </p>
      ) : null}

      {loading ? <SkeletonRows rows={4} className="h-24" /> : null}

      {!loading && !entries.length ? (
        <EmptyState
          icon={<Icon name="journal" className="h-6 w-6 text-muted-foreground" />}
          title="No journal entries yet"
          hint="Run an analysis on the Crypto or Analysis-by-Image page and press “Log this signal to Journal”. Outcomes you record here are how you learn whether the system works."
        />
      ) : null}

      <ul className="space-y-3">
        {entries.map((e) => (
          <li key={e.id} className="neu-card p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="text-sm font-semibold">{e.asset || 'unknown asset'}</p>
                <p className="text-[11px] text-muted-foreground">
                  {e.source || 'manual'} · {e.timeframe || 'unknown'} · {timeAgo(e.createdAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPending(e)}
                aria-label="Delete entry"
                className="icon-btn-danger focus-ring"
              >
                <Icon name="trash" className="h-4 w-4" />
              </button>
            </div>

            {e.warning ? (
              <p className="neu-inset mt-2 border-secondary/30 p-2 text-[11px] text-secondary">{e.warning}</p>
            ) : null}

            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <Summary title="Buy / Sell" data={e.buy_sell} />
              <Summary title="Long / Short" data={e.long_short} leverage />
            </div>

            {e.resolution ? (
              <div className="neu-inset mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 p-2.5 text-[11px]">
                <span className="text-muted-foreground">
                  Result{' '}
                  <span className={`stat-value ${Number(e.resultR) > 0 ? 'text-gain' : 'text-loss'}`}>
                    {Number(e.resultR) > 0 ? '+' : ''}
                    {e.resultR}R
                  </span>
                </span>
                <span className="text-muted-foreground">
                  MAE <span className="stat-value text-foreground">{e.mae}R</span>
                </span>
                <span className="text-muted-foreground">
                  MFE <span className="stat-value text-foreground">{e.mfe}R</span>
                </span>
                <span className="text-muted-foreground">
                  TPs hit <span className="stat-value text-foreground">{e.resolution.tpHits}</span>
                </span>
                <span className="text-muted-foreground">
                  Exit <span className="text-foreground">{e.resolution.exitReason}</span>
                </span>
                <span className="ml-auto text-muted-foreground/70">
                  auto-resolved on {e.resolution.resolvedTf} bars · fees {e.resolution.feeR}R
                </span>
              </div>
            ) : null}

            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              {e.outcomeSource === 'auto' ? (
                <span className="neu-pill mr-1 text-[10px] text-accent">auto</span>
              ) : e.outcomeSource === 'manual' ? (
                <span className="neu-pill mr-1 text-[10px] text-muted-foreground">manual</span>
              ) : null}
              {OUTCOMES.map((o) => {
                const active = (e.outcome || 'open') === o.id;
                return (
                  <button
                    key={o.id}
                    type="button"
                    onClick={() => patch(e.id, { outcome: o.id, outcomeSource: 'manual' })}
                    aria-pressed={active}
                    className={`focus-ring rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition ${
                      active
                        ? `${o.className} bg-background/70 shadow-neu-inset-sm`
                        : 'border-transparent text-muted-foreground shadow-neu-xs hover:text-foreground'
                    }`}
                  >
                    {o.label}
                  </button>
                );
              })}
            </div>

            <textarea
              defaultValue={e.note || ''}
              onBlur={(ev) => {
                if (ev.target.value !== (e.note || '')) patch(e.id, { note: ev.target.value });
              }}
              rows={2}
              placeholder="What actually happened? What would you do differently?"
              className="neu-input focus-ring mt-3 text-xs"
            />
          </li>
        ))}
      </ul>

      <ConfirmDialog
        open={Boolean(pending)}
        title="Delete this journal entry?"
        body={pending ? `The ${pending.asset || 'entry'} log will be permanently removed.` : ''}
        confirmLabel="Delete"
        onCancel={() => setPending(null)}
        onConfirm={async () => {
          const id = pending.id;
          setPending(null);
          setEntries((list) => list.filter((x) => x.id !== id));
          try {
            await api.journalDelete(id);
          } catch (err) {
            setError(err.message);
            load();
          }
        }}
      />
    </div>
  );
}

function Stat({ label, value, valueClass = '' }) {
  return (
    <div className="neu-card p-3.5">
      <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={`stat-value mt-0.5 text-xl ${valueClass}`}>{value}</p>
    </div>
  );
}

function Summary({ title, data, leverage = false }) {
  if (!data) return null;
  const signal = String(data.signal || 'no_trade').replace('_', ' ').toUpperCase();
  const tone =
    data.signal === 'buy' || data.signal === 'long'
      ? 'text-gain'
      : data.signal === 'sell' || data.signal === 'short'
      ? 'text-loss'
      : 'text-muted-foreground';
  return (
    <div className="neu-inset p-2.5">
      <div className="flex items-center justify-between">
        <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{title}</p>
        <p className={`text-xs font-bold ${tone}`}>
          {signal}
          {leverage && data.leverage && data.leverage !== '-' ? ` · ${data.leverage}` : ''}
        </p>
      </div>
      <p className="stat-value mt-1 text-[11px] text-muted-foreground">
        entry {data.entry || '—'} · stop {data.stop_loss || '—'}
        {data.limit ? ` · limit ${data.limit}` : ''}
        {Array.isArray(data.targets) && data.targets.length
          ? ` · TP ${data.targets.map((t) => t.price).join(' / ')}`
          : ''}
      </p>
    </div>
  );
}
