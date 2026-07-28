/** Money formatter: >=1 -> 2dp, <1 -> 4-6dp, null -> em dash. */
export function money(value, { currency = true } = {}) {
  const raw = Number(value);
  if (value === null || value === undefined || !Number.isFinite(raw)) return '-';
  // Anything below the finest precision we print is zero as far as the display
  // is concerned. This also collapses -0, so a rounded-away loss never shows as
  // "$-0.00" or "$-0.000000".
  const n = Math.abs(raw) < 5e-7 ? 0 : raw;
  const abs = Math.abs(n);
  let digits;
  // Sub-cent precision exists for cheap coins; exactly zero is just zero, so
  // it should not render as "$0.000000".
  if (abs >= 1 || abs === 0) digits = 2;
  else if (abs >= 0.01) digits = 4;
  else digits = 6;
  const s = abs.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  // Sign goes outside the currency symbol: "-$624.12", not "$-624.12".
  const sign = n < 0 ? '-' : '';
  return currency ? `${sign}$${s}` : `${sign}${s}`;
}

export function compact(value, prefix = '$') {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  const abs = Math.abs(n);
  const units = [
    [1e12, 'T'],
    [1e9, 'B'],
    [1e6, 'M'],
    [1e3, 'K'],
  ];
  // Sign outside the prefix, matching money(): "-$1.23M", not "$-1.23M".
  const sign = n < 0 ? '-' : '';
  for (const [size, suffix] of units) {
    if (abs >= size) return `${sign}${prefix}${(abs / size).toFixed(2)}${suffix}`;
  }
  return `${sign}${prefix}${abs.toFixed(2)}`;
}

export function pct(value, { sign = true, digits = 2 } = {}) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return `${sign && n > 0 ? '+' : ''}${n.toFixed(digits)}%`;
}

export function pctClass(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n === 0) return 'text-muted-foreground';
  return n > 0 ? 'text-gain' : 'text-loss';
}

export function timeAgo(iso) {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return '';
  const diff = Math.max(0, Date.now() - t);
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function fileSize(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n)) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

/** Pull the first sensible number out of a messy model string like "~68,420 (limit)". */
export function firstNumber(text) {
  if (text === null || text === undefined) return null;
  const m = String(text).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}

export function todayLabel(date = new Date()) {
  return date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}
