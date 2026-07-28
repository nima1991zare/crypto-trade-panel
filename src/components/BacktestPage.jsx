import { useEffect, useRef, useState } from 'react';
import Icon, { Spinner } from './Icons.jsx';
import { EmptyState, Skeleton } from './Skeleton.jsx';
import { api } from '../lib/api.js';
import { CHART } from '../lib/theme.js';

const TIMEFRAMES = [
  { id: '1h', label: '1H', note: '~2 months of history' },
  { id: '4h', label: '4H', note: '~8 months' },
  { id: '1d', label: '1D', note: '~4 years' },
  { id: '1w', label: '1W', note: 'full listing history' },
];

const SETUP_NAMES = {
  A1: 'Trend pullback',
  A2: 'Breakout retest',
  B1: 'Range fade',
  C1: 'Squeeze expansion',
};

export default function BacktestPage() {
  const [tf, setTf] = useState('4h');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [elapsed, setElapsed] = useState(0);
  const timer = useRef(null);

  useEffect(() => {
    if (!loading) {
      clearInterval(timer.current);
      return undefined;
    }
    setElapsed(0);
    timer.current = setInterval(() => setElapsed((e) => e + 1), 1000);
    return () => clearInterval(timer.current);
  }, [loading]);

  const run = async () => {
    setLoading(true);
    setError(null);
    try {
      const out = await api.backtest({ tf });
      setData(out);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const pooled = data?.pooled;

  return (
    <div className="space-y-5">
      {/* ------------------------------------------------------------ header */}
      <div className="neu-card p-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold">Backtest the playbook's rules</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Runs the deterministic setups from <span className="text-accent">04-strategy-playbook.md</span>{' '}
              (A1 trend pullback, A2 breakout retest, B1 range fade, C1 squeeze expansion) over real exchange
              candles, across your watch list plus the top 10 by market cap. No AI calls, so this costs
              nothing to run.
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs">
              <span className="mb-1 block text-muted-foreground">Timeframe</span>
              <select value={tf} onChange={(e) => setTf(e.target.value)} className="neu-input focus-ring text-xs">
                {TIMEFRAMES.map((t) => (
                  <option key={t.id} value={t.id} className="bg-surface">
                    {t.label} · {t.note}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={run}
              disabled={loading}
              className="neu-btn-primary focus-ring flex items-center gap-2 px-4 py-2 text-xs"
            >
              {loading ? <Spinner /> : <Icon name="chart" className="h-4 w-4" />}
              {loading ? `Running… ${elapsed}s` : 'Run backtest'}
            </button>
          </div>
        </div>
      </div>

      {error ? (
        <p role="alert" className="neu-inset border-destructive/30 p-3 text-xs text-destructive">
          {error}
        </p>
      ) : null}

      {loading ? (
        <div className="space-y-3">
          <div className="neu-inset p-4">
            <p className="text-xs text-muted-foreground">
              Fetching up to 1,400 candles per asset through the shared request queue, then simulating every
              setup bar by bar. Typically 30–110 seconds.
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-20 w-full" />
            ))}
          </div>
          <Skeleton className="h-40 w-full" />
        </div>
      ) : null}

      {!loading && !data && !error ? (
        <EmptyState
          icon={<Icon name="chart" className="h-6 w-6 text-muted-foreground" />}
          title="No backtest run yet"
          hint="This is the number that decides whether the signals are worth acting on. Pick a timeframe and run it — it is free."
        />
      ) : null}

      {!loading && pooled ? (
        <>
          {/* ------------------------------------------------------- headline */}
          <div className="grid gap-3 grid-cols-2 lg:grid-cols-6">
            <Stat label="Trades" value={pooled.overall.trades} />
            <Stat label="Win rate" value={`${pooled.overall.winRate}%`} />
            <Stat
              label="Expectancy"
              value={`${pooled.overall.expectancyR > 0 ? '+' : ''}${pooled.overall.expectancyR}R`}
              tone={pooled.overall.expectancyR > 0 ? 'gain' : 'loss'}
              hint="per trade, after fees"
            />
            <Stat
              label="Total"
              value={`${pooled.overall.totalR > 0 ? '+' : ''}${pooled.overall.totalR}R`}
              tone={pooled.overall.totalR > 0 ? 'gain' : 'loss'}
            />
            <Stat label="Profit factor" value={pooled.overall.profitFactor ?? '—'} tone={pooled.overall.profitFactor >= 1.5 ? 'gain' : pooled.overall.profitFactor >= 1 ? '' : 'loss'} />
            <Stat label="Max drawdown" value={`${pooled.overall.maxDrawdownR}R`} tone="loss" hint={`${pooled.overall.maxConsecutiveLosses} losses in a row`} />
          </div>

          {pooled.sampleWarning ? (
            <div role="alert" className="neu-panel flex items-start gap-2 border-secondary/30 p-3 text-xs text-secondary">
              <Icon name="warning" className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{pooled.sampleWarning}</span>
            </div>
          ) : null}

          {/* --------------------------------------------------- equity curve */}
          <section className="neu-card p-4">
            <div className="flex items-baseline justify-between">
              <h3 className="text-sm font-semibold">Equity curve (R)</h3>
              <p className="text-[11px] text-muted-foreground">
                {data.timeframe} · sequential, one position at a time
              </p>
            </div>
            <EquityCurve curve={pooled.curve} />
          </section>

          {/* ------------------------------------------------------ by setup */}
          <section className="neu-card p-4">
            <h3 className="text-sm font-semibold">Per setup</h3>
            <p className="text-[11px] text-muted-foreground">
              This is the table that tells you which rules to keep and which to demote.
            </p>
            <div className="neu-inset mt-3 overflow-x-auto">
              <table className="w-full min-w-[640px] text-xs">
                <thead className="text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">Setup</th>
                    <th className="px-3 py-2 text-right font-medium">n</th>
                    <th className="px-3 py-2 text-right font-medium">Win%</th>
                    <th className="px-3 py-2 text-right font-medium">Expectancy</th>
                    <th className="px-3 py-2 text-right font-medium">PF</th>
                    <th className="px-3 py-2 text-right font-medium">Avg win</th>
                    <th className="px-3 py-2 text-right font-medium">Avg loss</th>
                    <th className="px-3 py-2 text-right font-medium">MAE</th>
                    <th className="px-3 py-2 text-right font-medium">MFE</th>
                    <th className="px-3 py-2 text-left font-medium">Verdict</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(pooled.bySetup).map(([code, s]) => {
                    const good = s.expectancyR > 0.2;
                    const bad = s.expectancyR < 0;
                    const thin = s.trades < 30;
                    return (
                      <tr key={code} className="border-t border-white/[0.04]">
                        <td className="px-3 py-2">
                          <span className="font-semibold">{code}</span>{' '}
                          <span className="text-muted-foreground">{SETUP_NAMES[code]}</span>
                        </td>
                        <td className="stat-value px-3 py-2 text-right">{s.trades}</td>
                        <td className="stat-value px-3 py-2 text-right">{s.winRate}%</td>
                        <td className={`stat-value px-3 py-2 text-right ${good ? 'text-gain' : bad ? 'text-loss' : ''}`}>
                          {s.expectancyR > 0 ? '+' : ''}
                          {s.expectancyR}R
                        </td>
                        <td className="stat-value px-3 py-2 text-right">{s.profitFactor ?? '—'}</td>
                        <td className="stat-value px-3 py-2 text-right text-gain">+{s.avgWinR}R</td>
                        <td className="stat-value px-3 py-2 text-right text-loss">{s.avgLossR}R</td>
                        <td className="stat-value px-3 py-2 text-right text-muted-foreground">{s.avgMae}R</td>
                        <td className="stat-value px-3 py-2 text-right text-muted-foreground">{s.avgMfe}R</td>
                        <td className="px-3 py-2">
                          <span
                            className={`neu-pill border text-[10px] font-semibold ${
                              thin
                                ? 'border-border text-muted-foreground'
                                : good
                                ? 'border-gain/35 text-gain'
                                : 'border-loss/35 text-loss'
                            }`}
                          >
                            {thin ? 'needs data' : good ? 'keep' : 'demote'}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* ------------------------------------------------- per asset + gate */}
          <div className="grid gap-5 lg:grid-cols-2">
            <section className="neu-card p-4">
              <h3 className="text-sm font-semibold">Per asset</h3>
              <p className="text-[11px] text-muted-foreground">Gated = the playbook's 2R minimum enforced</p>
              <ul className="mt-3 space-y-1.5">
                {data.assets.map((a) => (
                  <li key={a.coinId} className="neu-inset flex flex-wrap items-center gap-2 p-2.5 text-xs">
                    <span className="stat-value w-16 font-semibold">{a.symbol}</span>
                    {a.error ? (
                      <span className="text-muted-foreground">{a.error}</span>
                    ) : a.skipped ? (
                      <span className="text-secondary">{a.skipped}</span>
                    ) : (
                      <>
                        <span className="text-muted-foreground">n={a.overall.trades}</span>
                        <span className={a.overall.expectancyR > 0 ? 'text-gain' : 'text-loss'}>
                          {a.overall.expectancyR > 0 ? '+' : ''}
                          {a.overall.expectancyR}R
                        </span>
                        <span className="ml-auto text-[11px] text-muted-foreground">
                          ungated {a.ungated.overall.expectancyR > 0 ? '+' : ''}
                          {a.ungated.overall.expectancyR}R
                        </span>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </section>

            <section className="neu-card p-4">
              <h3 className="text-sm font-semibold">Does the 2R gate earn its keep?</h3>
              <p className="text-[11px] text-muted-foreground">
                Same rules, run with and without the playbook's minimum reward:risk filter
              </p>
              <div className="mt-3 grid grid-cols-2 gap-3">
                <GateCard title="With 2R gate" stats={pooled.overall} />
                <GateCard title="Without gate" stats={data.assets.find((a) => a.ungated)?.ungated?.overall} note="single-asset view" />
              </div>
              <p className="mt-3 text-[11px] text-muted-foreground">
                A higher expectancy with the gate means the filter is doing real work. If the ungated set is
                better, the 2R rule is costing you trades that were worth taking — that is a finding worth
                acting on in 00-master-playbook.md.
              </p>
            </section>
          </div>

          {/* ----------------------------------------------------- assumptions */}
          <section className="neu-card p-4">
            <h3 className="text-sm font-semibold">What this simulation does and does not model</h3>
            <ul className="mt-2 space-y-1 text-[11px] text-muted-foreground">
              {Object.entries(data.assets.find((a) => a.assumptions)?.assumptions || {}).map(([k, v]) => (
                <li key={k}>
                  <span className="text-foreground">{k}:</span> {v}
                </li>
              ))}
            </ul>
          </section>
        </>
      ) : null}
    </div>
  );
}

function Stat({ label, value, tone = '', hint }) {
  const toneClass = tone === 'gain' ? 'text-gain' : tone === 'loss' ? 'text-loss' : '';
  return (
    <div className="neu-card p-3.5">
      <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={`stat-value mt-0.5 text-lg ${toneClass}`}>{value}</p>
      {hint ? <p className="text-[10px] text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function GateCard({ title, stats, note }) {
  if (!stats) return null;
  return (
    <div className="neu-inset p-3">
      <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{title}</p>
      <p className={`stat-value text-base ${stats.expectancyR > 0 ? 'text-gain' : 'text-loss'}`}>
        {stats.expectancyR > 0 ? '+' : ''}
        {stats.expectancyR}R
      </p>
      <p className="text-[11px] text-muted-foreground">
        n={stats.trades} · win {stats.winRate}% · PF {stats.profitFactor ?? '—'}
      </p>
      {note ? <p className="mt-0.5 text-[10px] text-muted-foreground/70">{note}</p> : null}
    </div>
  );
}

function EquityCurve({ curve }) {
  if (!curve?.length) return <p className="mt-3 text-xs text-muted-foreground">No trades to plot.</p>;
  const values = curve.map((p) => p.r);
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  const range = max - min || 1;
  const W = 100;
  const H = 40;
  const pts = curve.map((p, i) => {
    const x = (i / Math.max(1, curve.length - 1)) * W;
    const y = H - ((p.r - min) / range) * H;
    return `${x.toFixed(2)},${y.toFixed(2)}`;
  });
  const zeroY = H - ((0 - min) / range) * H;
  const up = values[values.length - 1] >= 0;
  const stroke = up ? CHART.up : CHART.down;

  return (
    <div className="neu-inset mt-3 p-2">
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="h-40 w-full" role="img" aria-label="Equity curve in R">
        <defs>
          <linearGradient id="btFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={stroke} stopOpacity="0.3" />
            <stop offset="100%" stopColor={stroke} stopOpacity="0" />
          </linearGradient>
        </defs>
        <line x1="0" x2="100" y1={zeroY} y2={zeroY} stroke={CHART.grid} strokeWidth="0.5" strokeDasharray="2 2" vectorEffect="non-scaling-stroke" />
        <polygon points={`0,${zeroY} ${pts.join(' ')} 100,${zeroY}`} fill="url(#btFill)" />
        <polyline points={pts.join(' ')} fill="none" stroke={stroke} strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="mt-1 flex justify-between text-[10px] text-muted-foreground">
        <span>{curve[0]?.at?.slice(0, 10)}</span>
        <span className="stat-value">
          {min.toFixed(1)}R … {max.toFixed(1)}R
        </span>
        <span>{curve[curve.length - 1]?.at?.slice(0, 10)}</span>
      </div>
    </div>
  );
}
