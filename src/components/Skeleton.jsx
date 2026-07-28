export function Skeleton({ className = 'h-4 w-full' }) {
  return <div className={`animate-pulse rounded-lg bg-muted/70 shadow-neu-inset-sm ${className}`} />;
}

export function SkeletonRows({ rows = 4, className = 'h-4' }) {
  return (
    <div className="space-y-2">
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className={`${className} ${i % 3 === 2 ? 'w-2/3' : 'w-full'}`} />
      ))}
    </div>
  );
}

/**
 * Long AI analyses take 30-60s, so show a panel-shaped skeleton plus an honest
 * elapsed timer and a stage hint instead of a bare "Analyzing..." string.
 */
export function AnalysisSkeleton({ elapsed = 0, stages }) {
  const steps =
    stages || [
      'Loading candles & indicators',
      'Reading higher-timeframe bias',
      'Scoring confluence against your playbook',
      'Building entries, stops and targets',
    ];
  const activeStep = Math.min(steps.length - 1, Math.floor(elapsed / 12));

  return (
    <div className="space-y-4" aria-busy="true" aria-live="polite">
      <div className="neu-inset p-4">
        <div className="flex items-center justify-between">
          <p className="text-sm font-medium">Analysing…</p>
          <p className="stat-value text-xs text-muted-foreground">{elapsed}s</p>
        </div>
        <ul className="mt-3 space-y-1.5">
          {steps.map((s, i) => (
            <li
              key={s}
              className={`flex items-center gap-2 text-xs ${
                i < activeStep
                  ? 'text-muted-foreground'
                  : i === activeStep
                  ? 'text-primary-soft'
                  : 'text-muted-foreground/45'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  i < activeStep ? 'bg-gain' : i === activeStep ? 'animate-pulse bg-primary' : 'bg-border'
                }`}
              />
              {s}
            </li>
          ))}
        </ul>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {[0, 1].map((i) => (
          <div key={i} className="neu-card space-y-3 p-4">
            <Skeleton className="h-6 w-24" />
            <Skeleton className="h-10 w-full" />
            <SkeletonRows rows={3} />
            <Skeleton className="h-16 w-full" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Consistent empty state with an optional call to action. */
export function EmptyState({ icon, title, hint, action }) {
  return (
    <div className="neu-well flex flex-col items-center px-6 py-8 text-center">
      {icon}
      <p className="mt-2 text-sm font-medium">{title}</p>
      {hint ? <p className="mt-1 max-w-sm text-xs text-muted-foreground">{hint}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}
