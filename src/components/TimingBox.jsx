import { useEffect, useState } from 'react';
import { ACTIVITY_STYLE, SESSION_CLOCK, getTimingContext } from '../lib/timing.js';
import Icon from './Icons.jsx';

export default function TimingBox({ collapsed = false }) {
  const [ctx, setCtx] = useState(() => getTimingContext());
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const t = setInterval(() => setCtx(getTimingContext()), 60000);
    return () => clearInterval(t);
  }, []);

  const style = ACTIVITY_STYLE[ctx.activity];

  return (
    <>
      {collapsed ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          title={`${ctx.session} — ${style.label} activity`}
          className={`neu-btn focus-ring mx-auto flex h-9 w-9 items-center justify-center ${style.text}`}
        >
          <Icon name="clock" className="h-4 w-4" />
          <span className="sr-only">Trading timing</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="neu-panel focus-ring w-full p-3 text-left transition hover:shadow-neu"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] uppercase tracking-wide text-muted-foreground">Trading timing</span>
            <Icon name="clock" className="h-3.5 w-3.5 text-muted-foreground" />
          </div>
          <p className="stat-value mt-1 text-sm">{ctx.utcLabel}</p>
          <p className="text-[11px] text-muted-foreground">
            {ctx.dayName}
            {ctx.weekend ? ' · weekend' : ''}
          </p>
          <div className="mt-2 flex items-center gap-1.5">
            <span className={`h-1.5 w-1.5 rounded-full ${style.dot}`} />
            <span className={`text-[11px] font-medium ${style.text}`}>{style.label} activity</span>
          </div>
          <p className="mt-1 truncate text-[11px] text-muted-foreground">{ctx.session}</p>
        </button>
      )}

      {open ? <TimingModal ctx={ctx} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function TimingModal({ ctx, onClose }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const style = ACTIVITY_STYLE[ctx.activity];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-scrim/80 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Trading timing report"
        onClick={(e) => e.stopPropagation()}
        className="neu-card max-h-[85vh] w-full max-w-lg overflow-y-auto p-5"
      >
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-base font-semibold">Trading timing</h2>
            <p className="text-xs text-muted-foreground">
              All times UTC — the AI engine uses this same read when it sizes conviction.
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="neu-btn focus-ring p-1.5">
            <Icon name="close" className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3">
          <Stat label="Now" value={ctx.utcLabel} sub={ctx.dayName} />
          <Stat label="Session" value={ctx.session} sub={ctx.peak ? 'Peak liquidity' : ''} />
          <Stat label="Activity" value={style.label} valueClass={style.text} sub={ctx.recommendation} />
          <Stat
            label="Next funding"
            value={`~${ctx.minutesToFunding} min`}
            sub={ctx.nearFunding ? 'Flush risk right now' : '00:00 / 08:00 / 16:00 UTC'}
          />
        </div>

        <div className="neu-inset mt-4 p-3">
          <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Session clock</p>
          <ul className="mt-2 space-y-1">
            {SESSION_CLOCK.map((c) => {
              const active = ctx.session.startsWith(c.label) || (c.label === 'London / NY overlap' && ctx.peak);
              return (
                <li key={c.label} className="flex items-center justify-between text-xs">
                  <span className={active ? `font-semibold ${c.tone}` : 'text-muted-foreground'}>
                    {c.label}
                    {active ? ' ←' : ''}
                  </span>
                  <span className="stat-value text-muted-foreground">{c.range}</span>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="mt-4">
          <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Live flags</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Flag on={ctx.weekend} label="Weekend" />
            <Flag on={ctx.deadZone} label="Dead zone" />
            <Flag on={ctx.peak} label="Peak overlap" good />
            <Flag on={ctx.nearFunding} label="Funding window" />
            <Flag on={ctx.nearDailyClose} label="Near daily close" />
            <Flag on={ctx.daysToWeeklyClose === 0} label="Weekly close today" />
          </div>
        </div>

        <div className="neu-inset mt-4 p-3">
          <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Notes</p>
          <ul className="mt-2 space-y-1.5">
            {(ctx.notes.length ? ctx.notes : ['Nothing unusual about the current session.']).map((n) => (
              <li key={n} className="text-xs text-muted-foreground">
                • {n}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value, sub, valueClass = '' }) {
  return (
    <div className="neu-inset p-3">
      <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={`mt-0.5 text-sm font-semibold ${valueClass}`}>{value}</p>
      {sub ? <p className="mt-0.5 text-[11px] text-muted-foreground">{sub}</p> : null}
    </div>
  );
}

function Flag({ on, label, good = false }) {
  return (
    <span
      className={
        on
          ? `neu-pill text-[11px] ${good ? 'text-gain' : 'text-primary-soft'}`
          : 'inline-flex items-center rounded-full border border-border px-2.5 py-0.5 text-[11px] text-muted-foreground/60'
      }
    >
      {label}
      {on ? ' · on' : ''}
    </span>
  );
}
