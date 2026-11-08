// Trend projection chart for the invest engine.
//
// Draws the recent daily closes, the range the AI mapped (breakout resistance /
// breakdown support), and the two forward scenarios: break up -> targetUp,
// break down -> targetDown. The scenario the model judges more likely
// (projection.trend) is drawn solid and bright; the alternative stays dashed
// and dim, so the chart reads as "this is the expected path, this is plan B".
//
// Pure SVG, no chart library — same approach as ProfitChart/LocalCandleChart.

import { CHART, PALETTE } from '../lib/theme.js';
import { money } from '../lib/format.js';

const W = 640;
const H = 240;
const PAD = { top: 14, right: 96, bottom: 18, left: 8 };
// Share of the plot width given to the future/projection zone.
const FUTURE_SHARE = 0.3;

const TREND_LABEL = {
  up: { text: 'Likely path: UP', color: CHART.up },
  down: { text: 'Likely path: DOWN', color: CHART.down },
  sideways: { text: 'Likely path: SIDEWAYS', color: PALETTE['muted-foreground'] },
};

export default function TrendProjection({ history, projection, price }) {
  if (!projection) return null;
  const closes = (history || []).map((h) => Number(h.close)).filter(Number.isFinite);
  const { breakoutLevel, breakdownLevel, targetUp, targetDown, trend, confidence, note } = projection;

  const last = closes.length ? closes[closes.length - 1] : Number(price);
  if (!Number.isFinite(last)) return null;

  const levels = [breakoutLevel, breakdownLevel, targetUp, targetDown]
    .map(Number)
    .filter(Number.isFinite);

  const lo = Math.min(...(closes.length ? closes : [last]), ...levels);
  const hi = Math.max(...(closes.length ? closes : [last]), ...levels);
  const pad = (hi - lo || Math.abs(last) || 1) * 0.06;
  const yMin = lo - pad;
  const yMax = hi + pad;

  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const histW = plotW * (1 - FUTURE_SHARE);
  const nowX = PAD.left + histW;
  const endX = PAD.left + plotW;

  const y = (v) => PAD.top + ((yMax - v) / (yMax - yMin)) * plotH;
  const lastY = y(last);

  const line = closes.length
    ? closes
        .map((c, i) => {
          const x = PAD.left + (closes.length === 1 ? histW : (i / (closes.length - 1)) * histW);
          return `${x.toFixed(1)},${y(c).toFixed(1)}`;
        })
        .join(' ')
    : null;

  const hasUp = Number.isFinite(Number(targetUp));
  const hasDown = Number.isFinite(Number(targetDown));
  const hasBreakout = Number.isFinite(Number(breakoutLevel));
  const hasBreakdown = Number.isFinite(Number(breakdownLevel));

  const upPrimary = trend === 'up';
  const downPrimary = trend === 'down';
  const trendTag = TREND_LABEL[trend] || TREND_LABEL.sideways;

  // Scenario paths bend through the break level mid-way so they read as
  // "break the range edge, then travel to the target" instead of a straight ray.
  const midX = nowX + (endX - nowX) * 0.42;
  const upPath = hasUp
    ? `M ${nowX} ${lastY} L ${midX} ${y(hasBreakout ? Number(breakoutLevel) : (last + Number(targetUp)) / 2)} L ${endX} ${y(Number(targetUp))}`
    : null;
  const downPath = hasDown
    ? `M ${nowX} ${lastY} L ${midX} ${y(hasBreakdown ? Number(breakdownLevel) : (last + Number(targetDown)) / 2)} L ${endX} ${y(Number(targetDown))}`
    : null;

  const label = (v) => money(v);

  return (
    <div className="neu-inset p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Trend projection</p>
        <p className="text-[11px] font-semibold" style={{ color: trendTag.color }}>
          {trendTag.text}
          {confidence ? (
            <span className="ml-1.5 font-normal text-muted-foreground">({confidence} confidence)</span>
          ) : null}
        </p>
      </div>

      <svg viewBox={`0 0 ${W} ${H}`} className="mt-2 w-full" role="img" aria-label="Trend projection chart">
        {/* range band between breakdown and breakout */}
        {hasBreakout && hasBreakdown ? (
          <rect
            x={PAD.left}
            y={y(Number(breakoutLevel))}
            width={plotW}
            height={Math.max(0, y(Number(breakdownLevel)) - y(Number(breakoutLevel)))}
            fill={PALETTE.primary}
            opacity="0.05"
          />
        ) : null}

        {/* breakout / breakdown levels */}
        {hasBreakout ? (
          <g>
            <line
              x1={PAD.left}
              x2={endX}
              y1={y(Number(breakoutLevel))}
              y2={y(Number(breakoutLevel))}
              stroke={CHART.up}
              strokeWidth="1"
              strokeDasharray="5 4"
              opacity="0.7"
            />
            <text x={endX + 4} y={y(Number(breakoutLevel)) + 3} fontSize="10" fill={CHART.up}>
              Breakout {label(Number(breakoutLevel))}
            </text>
          </g>
        ) : null}
        {hasBreakdown ? (
          <g>
            <line
              x1={PAD.left}
              x2={endX}
              y1={y(Number(breakdownLevel))}
              y2={y(Number(breakdownLevel))}
              stroke={CHART.down}
              strokeWidth="1"
              strokeDasharray="5 4"
              opacity="0.7"
            />
            <text x={endX + 4} y={y(Number(breakdownLevel)) + 3} fontSize="10" fill={CHART.down}>
              Breakdown {label(Number(breakdownLevel))}
            </text>
          </g>
        ) : null}

        {/* "now" divider between history and projection */}
        <line
          x1={nowX}
          x2={nowX}
          y1={PAD.top}
          y2={PAD.top + plotH}
          stroke={CHART.grid}
          strokeWidth="1"
          strokeDasharray="3 3"
        />
        <text x={nowX} y={H - 4} fontSize="9" fill={CHART.axis} textAnchor="middle">
          now
        </text>

        {/* price history */}
        {line ? (
          <polyline points={line} fill="none" stroke={PALETTE.primary} strokeWidth="1.8" opacity="0.9" />
        ) : null}

        {/* scenario paths */}
        {upPath ? (
          <g>
            <path
              d={upPath}
              fill="none"
              stroke={CHART.up}
              strokeWidth={upPrimary ? 2.4 : 1.3}
              strokeDasharray={upPrimary ? 'none' : '4 4'}
              opacity={upPrimary ? 0.95 : 0.45}
            />
            <text x={endX + 4} y={y(Number(targetUp)) + 3} fontSize="10" fill={CHART.up} fontWeight={upPrimary ? 700 : 400}>
              {label(Number(targetUp))}
            </text>
          </g>
        ) : null}
        {downPath ? (
          <g>
            <path
              d={downPath}
              fill="none"
              stroke={CHART.down}
              strokeWidth={downPrimary ? 2.4 : 1.3}
              strokeDasharray={downPrimary ? 'none' : '4 4'}
              opacity={downPrimary ? 0.95 : 0.45}
            />
            <text x={endX + 4} y={y(Number(targetDown)) + 3} fontSize="10" fill={CHART.down} fontWeight={downPrimary ? 700 : 400}>
              {label(Number(targetDown))}
            </text>
          </g>
        ) : null}
        {trend === 'sideways' ? (
          <line
            x1={nowX}
            x2={endX}
            y1={lastY}
            y2={lastY}
            stroke={CHART.axis}
            strokeWidth="1.6"
            strokeDasharray="6 4"
            opacity="0.8"
          />
        ) : null}

        {/* last price marker */}
        <circle cx={nowX} cy={lastY} r="3" fill={PALETTE.primary} />
      </svg>

      {note ? <p className="mt-2 text-[11px] leading-snug text-muted-foreground">{note}</p> : null}
    </div>
  );
}

const OUTLOOK_TONE = {
  bullish: 'text-gain',
  bearish: 'text-loss',
  neutral: 'text-muted-foreground',
};

/** 1d / 1w / 1M investment-outlook badges (consistent with the invest verdict). */
export function OutlookBadges({ timeframes }) {
  if (!timeframes) return null;
  return (
    <div className="grid grid-cols-3 gap-2">
      {['1d', '1w', '1M'].map((tf) => {
        const d = timeframes[tf];
        const outlook = d?.outlook || 'neutral';
        return (
          <div key={tf} className="neu-inset p-2">
            <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{tf}</p>
            <p className={`text-xs font-bold ${OUTLOOK_TONE[outlook] || OUTLOOK_TONE.neutral}`}>
              {outlook.toUpperCase()}
            </p>
            {d?.note ? (
              <p className="mt-0.5 text-[10px] leading-snug text-muted-foreground">{d.note}</p>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
