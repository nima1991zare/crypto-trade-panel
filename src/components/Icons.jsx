// Hand-rolled stroke icon set — no icon library.
import { PALETTE } from '../lib/theme.js';

const PATHS = {
  home: <path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />,
  technical: <path d="M3 3v18h18M7 15l3-4 3 3 4-6" />,
  crypto: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9 8h4a2.5 2.5 0 0 1 0 5H9m0 0h4.5a2.5 2.5 0 0 1 0 5H9m0-10v10m2-12v2m0 10v2" />
    </>
  ),
  image: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <circle cx="8.5" cy="9.5" r="1.5" />
      <path d="m4 17 4.5-4.5L12 16l3-3 5 5" />
    </>
  ),
  investment: (
    <path d="M12 2v20M17 6.5A4.5 4.5 0 0 0 12.5 2h-1a4.5 4.5 0 0 0 0 9h1a4.5 4.5 0 0 1 0 9h-1A4.5 4.5 0 0 1 7 17.5" />
  ),
  journal: (
    <>
      <path d="M4 4a2 2 0 0 1 2-2h12a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6a2 2 0 0 1-2-2z" />
      <path d="M8 7h7M8 11h7M8 15h4" />
    </>
  ),
  alerts: <path d="M18 9a6 6 0 1 0-12 0c0 5-2 6-2 6h16s-2-1-2-6M10.5 20a2 2 0 0 0 3 0" />,
  news: (
    <>
      <path d="M4 5a1 1 0 0 1 1-1h11a1 1 0 0 1 1 1v14a2 2 0 0 0 2 2H6a2 2 0 0 1-2-2z" />
      <path d="M17 8h2a1 1 0 0 1 1 1v10M8 8h5M8 12h5M8 16h3" />
    </>
  ),
  assistant: (
    <>
      <rect x="4" y="7" width="16" height="12" rx="3" />
      <path d="M12 4v3M9 13h.01M15 13h.01M9.5 16.5h5" />
    </>
  ),
  reference: <path d="M4 5a2 2 0 0 1 2-2h9l5 5v13a1 1 0 0 1-1 1H6a2 2 0 0 1-2-2zM14 3v6h6" />,
  chevronLeft: <path d="m15 6-6 6 6 6" />,
  chevronRight: <path d="m9 6 6 6-6 6" />,
  chevronDown: <path d="m6 9 6 6 6-6" />,
  arrowLeft: <path d="M19 12H5m0 0 6-6m-6 6 6 6" />,
  plus: <path d="M12 5v14M5 12h14" />,
  close: <path d="M18 6 6 18M6 6l12 12" />,
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </>
  ),
  refresh: <path d="M21 12a9 9 0 1 1-3.2-6.9M21 4v5h-5" />,
  trash: <path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2m-8 0 1 13a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1l1-13" />,
  upload: <path d="M12 16V4m0 0L7 9m5-5 5 5M4 17v2a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-2" />,
  drag: <path d="M9 6h.01M9 12h.01M9 18h.01M15 6h.01M15 12h.01M15 18h.01" />,
  external: <path d="M14 4h6v6M20 4l-8 8M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />,
  expand: <path d="M4 9V5a1 1 0 0 1 1-1h4M20 15v4a1 1 0 0 1-1 1h-4M15 4h4a1 1 0 0 1 1 1v4M9 20H5a1 1 0 0 1-1-1v-4" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  send: <path d="M4 12l16-8-7 16-2-6z" />,
  check: <path d="m5 13 4 4L19 7" />,
  wallet: (
    <>
      <rect x="3" y="6" width="18" height="13" rx="2" />
      <path d="M3 10h18M16 14h2" />
    </>
  ),
  chart: <path d="M4 19V5m0 14h16M8 15V9m4 6V6m4 9v-4" />,
  backtest: (
    <>
      <path d="M3 12a9 9 0 1 0 9-9 9 9 0 0 0-6.3 2.6L3 8" />
      <path d="M3 4v4h4M12 8v4l3 2" />
    </>
  ),
  warning: <path d="M12 4 2.5 20h19zM12 10v4m0 3h.01" />,
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5m0-8h.01" />
    </>
  ),
  dollar: (
    <path d="M12 3v18M16 7a4 4 0 0 0-4-2.5C9.8 4.5 8 5.6 8 7.5S10 10 12 10.5s4 1.2 4 3.2c0 2-2 3.3-4.2 3.3A4 4 0 0 1 8 15" />
  ),
  // Direction arrows for the dominance strip. Shape carries the meaning as well
  // as the colour, so an inverted row is still readable at a glance.
  trendUp: <path d="M4 17 10 11l4 4 6-6M14 5h6v6" />,
  trendDown: <path d="M4 7 10 13l4-4 6 6M14 19h6v-6" />,
};

export default function Icon({ name, className = 'h-5 w-5', ...rest }) {
  const body = PATHS[name];
  if (!body) return null;
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      {...rest}
    >
      {body}
    </svg>
  );
}

export function Spinner({ className = 'h-4 w-4' }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      className={`animate-spin ${className}`}
      aria-hidden="true"
    >
      <path d="M21 12a9 9 0 1 1-6.2-8.56" />
    </svg>
  );
}

/** The blue N mark, reused by the sidebar and empty states. */
export function NimaMark({ className = 'h-9 w-9' }) {
  return (
    <span
      className={`inline-flex items-center justify-center rounded-xl bg-surface shadow-neu-sm ${className}`}
      aria-hidden="true"
    >
      <svg viewBox="0 0 24 24" className="h-[60%] w-[60%]" fill="none">
        <path
          d="M6 18V6l12 12V6"
          stroke="url(#nima-mark-grad)"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <defs>
          <linearGradient id="nima-mark-grad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={PALETTE.primary} />
            <stop offset="100%" stopColor={PALETTE['accent-dim']} />
          </linearGradient>
        </defs>
      </svg>
    </span>
  );
}
