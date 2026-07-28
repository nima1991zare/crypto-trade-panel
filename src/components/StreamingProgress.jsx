// Live view of a streaming analysis: real stage events from the server, then the
// fields the model has finished writing. Replaces staring at a spinner.

import Icon, { Spinner } from './Icons.jsx';

const SIGNAL_TONE = {
  buy: 'text-gain',
  long: 'text-gain',
  sell: 'text-loss',
  short: 'text-loss',
  no_trade: 'text-muted-foreground',
};

export default function StreamingProgress({ stages = [], partial, elapsed = 0, onCancel }) {
  const latest = stages[stages.length - 1];
  const provenance = stages.find((s) => s.stage === 'indicators')?.data;

  return (
    <div className="neu-card p-4" aria-live="polite">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-medium">
          <Spinner className="h-4 w-4 text-primary-soft" />
          {latest?.message || 'Starting…'}
        </p>
        <div className="flex items-center gap-2">
          <span className="stat-value text-xs text-muted-foreground">{elapsed}s</span>
          {onCancel ? (
            <button type="button" onClick={onCancel} className="neu-btn focus-ring px-2 py-0.5 text-[11px]">
              Cancel
            </button>
          ) : null}
        </div>
      </div>

      {/* completed stages */}
      <ul className="mt-3 space-y-1">
        {stages.map((s, i) => (
          <li key={`${s.stage}-${i}`} className="flex items-center gap-2 text-[11px] text-muted-foreground">
            <Icon name="check" className="h-3 w-3 text-gain" />
            {s.message}
          </li>
        ))}
      </ul>

      {/* data provenance as soon as the candles are in */}
      {provenance?.length ? (
        <div className="neu-inset mt-3 p-2.5">
          <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Data being analysed</p>
          <ul className="mt-1 space-y-0.5">
            {provenance.map((d) => (
              <li key={`${d.role}-${d.tf}`} className="text-[11px] text-muted-foreground">
                <span className="stat-value text-foreground">{d.tf}</span> · {d.bars} bars · {d.source}
                {d.realVolume ? ' · real volume' : ' · approximated volume'}
                {d.unavailable?.length ? (
                  // Not a warning: an indicator needing more history than the asset
                  // has is a permanent fact, and the engine is told to treat it as absent.
                  <span className="text-muted-foreground/70">
                    {' '}
                    · {d.unavailable.join(', ')} n/a at this depth
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* fields the model has already committed to */}
      {partial ? (
        <div className="mt-3 space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {partial.asset ? <span className="neu-pill text-foreground">{partial.asset}</span> : null}
            {partial.timeframe ? (
              <span className="neu-pill text-muted-foreground">{partial.timeframe}</span>
            ) : null}
            {partial.signals?.map((s, i) => (
              <span key={`${s}-${i}`} className={`neu-pill font-semibold ${SIGNAL_TONE[s] || ''}`}>
                {s.replace('_', ' ').toUpperCase()}
              </span>
            ))}
            <span className="stat-value ml-auto text-[10px] text-muted-foreground">
              {partial.chars} chars written
            </span>
          </div>

          {partial.warning ? (
            <p className="neu-inset border-secondary/30 p-2 text-[11px] text-secondary">{partial.warning}</p>
          ) : null}

          {partial.reasons?.length ? (
            <div className="neu-inset p-2.5">
              <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Reasoning so far</p>
              {partial.reasons.map((r, i) => (
                <p key={i} className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  {r}
                </p>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
