// Crypto trading-timing model, all UTC. The server mirrors this logic in
// tradingTimingContext() so AI signals and the sidebar agree.

export const SESSION_CLOCK = [
  { label: 'Asian', range: '00:00 – 09:00', tone: 'text-muted-foreground' },
  { label: 'London', range: '07:00 – 16:00', tone: 'text-accent' },
  { label: 'London / NY overlap', range: '12:00 – 16:00', tone: 'text-gain' },
  { label: 'New York', range: '12:00 – 21:00', tone: 'text-accent' },
  { label: 'Dead zone', range: '21:00 – 24:00', tone: 'text-loss' },
];

export const ACTIVITY_STYLE = {
  high: { text: 'text-gain', dot: 'bg-gain', label: 'High' },
  moderate: { text: 'text-primary-soft', dot: 'bg-primary', label: 'Moderate' },
  low: { text: 'text-loss', dot: 'bg-loss', label: 'Low' },
};

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const FUNDING_HOURS = [0, 8, 16];

export function getTimingContext(now = new Date()) {
  const h = now.getUTCHours();
  const m = now.getUTCMinutes();
  const day = now.getUTCDay();
  const weekend = day === 0 || day === 6;

  let session;
  if (h >= 12 && h < 16) session = 'London / NY overlap';
  else if (h >= 7 && h < 12) session = 'London session';
  else if (h >= 16 && h < 21) session = 'New York session';
  else if (h >= 21) session = 'Dead zone';
  else session = 'Asian session';

  const deadZone = h >= 21;
  const peak = h >= 12 && h < 16;

  let activity = 'low';
  if (peak) activity = 'high';
  else if (h >= 7 && h < 21) activity = 'moderate';
  if (weekend) activity = 'low';

  const minutesToFunding = Math.min(
    ...FUNDING_HOURS.map((fh) => {
      let diff = (fh - h) * 60 - m;
      if (diff < 0) diff += 24 * 60;
      return diff;
    })
  );
  const nearFunding = minutesToFunding <= 30;

  const minutesToDailyClose = (24 - h) * 60 - m;
  const nearDailyClose = minutesToDailyClose <= 60;
  const daysToWeeklyClose = (7 - day) % 7;

  const notes = [];
  if (weekend) notes.push('Weekend — thin books and wider spreads. Breakouts fail more often; be stricter.');
  if (deadZone) notes.push('Dead zone (21:00–24:00 UTC) — avoid breakout entries, expect wicks.');
  if (peak) notes.push('London/NY overlap — deepest liquidity of the day, cleanest follow-through.');
  if (session === 'Asian session' && !weekend)
    notes.push('Asian session — ranges are common, breakouts often retest.');
  if (nearFunding) notes.push(`Perp funding settles in ~${minutesToFunding} min — expect a liquidity flush.`);
  if (nearDailyClose) notes.push('Within an hour of the daily close — the daily candle can still change shape.');
  if (daysToWeeklyClose === 0) notes.push('Weekly close today — weekly signals are not confirmed yet.');

  let recommendation;
  if (activity === 'high') recommendation = 'Good window to execute a planned setup.';
  else if (activity === 'moderate') recommendation = 'Workable — stick to A-grade confluence.';
  else recommendation = 'Poor window. Prefer waiting, or size down hard if you must act.';

  return {
    now,
    utcLabel: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')} UTC`,
    dayName: DAYS[day],
    weekend,
    session,
    peak,
    deadZone,
    activity,
    minutesToFunding,
    nearFunding,
    minutesToDailyClose,
    nearDailyClose,
    daysToWeeklyClose,
    notes,
    recommendation,
  };
}
