import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import Icon from './Icons.jsx';

/** Small header widget: how much the AI calls have cost today. */
export default function SpendCounter() {
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    const load = () =>
      api
        .spend()
        .then((d) => alive && setData(d))
        .catch(() => {});
    load();
    const t = setInterval(load, 30000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  if (!data) return null;

  const usd = data.today?.usd ?? 0;
  const tone = usd >= 5 ? 'text-loss' : usd >= 1 ? 'text-secondary' : 'text-muted-foreground';

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="Estimated Anthropic spend today"
        className="neu-btn focus-ring flex items-center gap-1.5 px-2.5 py-1.5 text-xs"
      >
        <Icon name="dollar" className={`h-3.5 w-3.5 ${tone}`} />
        <span className={`stat-value ${tone}`}>{usd.toFixed(2)}</span>
        <span className="hidden text-muted-foreground sm:inline">today</span>
      </button>

      {open ? (
        <div className="neu-card absolute right-0 z-40 mt-2 w-72 p-4">
          <div className="flex items-center justify-between">
            <p className="text-sm font-semibold">AI usage</p>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="neu-btn focus-ring p-1">
              <Icon name="close" className="h-3.5 w-3.5" />
            </button>
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">
            Estimated from token counts — treat it as a guide, not a bill.
          </p>

          <div className="mt-3 grid grid-cols-2 gap-2">
            <Cell label="Today" value={`$${(data.today?.usd ?? 0).toFixed(2)}`} sub={`${data.today?.calls ?? 0} calls`} />
            <Cell
              label="This month"
              value={`$${(data.month?.usd ?? 0).toFixed(2)}`}
              sub={`${data.month?.calls ?? 0} calls`}
            />
          </div>

          {Object.keys(data.today?.byLabel || {}).length ? (
            <div className="mt-3">
              <p className="text-[11px] uppercase tracking-wide text-muted-foreground">By job (today)</p>
              <ul className="mt-1.5 space-y-1">
                {Object.entries(data.today.byLabel)
                  .sort((a, b) => b[1].usd - a[1].usd)
                  .map(([label, v]) => (
                    <li key={label} className="flex justify-between text-xs">
                      <span className="text-muted-foreground">
                        {label} <span className="text-muted-foreground/60">×{v.calls}</span>
                      </span>
                      <span className="stat-value">${v.usd.toFixed(3)}</span>
                    </li>
                  ))}
              </ul>
            </div>
          ) : null}

          <p className="mt-3 border-t border-border pt-2 text-[11px] text-muted-foreground">
            Models: <span className="font-mono">{data.model}</span> for analysis,{' '}
            <span className="font-mono">{data.fastModel}</span> for news and quick signals. Results are
            cached for 15 min so repeats are free.
          </p>
          {!data.hasKey ? (
            <p className="neu-inset mt-2 p-2 text-[11px] text-secondary">
              No API key set yet — add ANTHROPIC_API_KEY to the .env file.
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function Cell({ label, value, sub }) {
  return (
    <div className="neu-inset p-2.5">
      <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="stat-value text-sm">{value}</p>
      <p className="text-[11px] text-muted-foreground">{sub}</p>
    </div>
  );
}
