// ============================================================================
//  AnalysisChart — the signal analysis drawn ON the chart.
//
//  Every analysis returns a "chart_map": the support/resistance levels,
//  trendlines and channel the engine actually used, plus a forward projection
//  (breakout/breakdown levels and targets). This component renders the live
//  candles for the analysed timeframe and overlays that map, then extends the
//  right side of the plot into a "projection zone" showing the expected path —
//  the likely direction solid and bright, the alternative dashed and dim —
//  together with the plan levels (entry, stop, TP1-4).
//
//  Pure SVG, no chart library — same approach as NimaChart/TrendProjection.
// ============================================================================

import { useEffect, useState } from 'react';
import { Spinner } from './Icons.jsx';
import { getJson } from '../lib/api.js';
import { money } from '../lib/format.js';
import { CHART, PALETTE } from '../lib/theme.js';

const W = 1000;
const H = 440;
const PAD_RIGHT = 96; // right-edge labels: last price, entry, stop, TPs, targets
const PAD_BOTTOM = 24;
const FUTURE_SHARE = 0.3; // share of the plot given to the projection zone
const CANDLE_LIMIT = 140;

const SUPPORT_INK = CHART.up;
const RESIST_INK = CHART.down;
const TRENDLINE_INK = PALETTE.primary;
const CHANNEL_INK = PALETTE['accent-dim'];
const PLAN_INK = PALETTE.foreground;

const TREND_LABEL = {
  up: { text: 'expected path: UP', color: CHART.up },
  down: { text: 'expected path: DOWN', color: CHART.down },
  sideways: { text: 'expected path: SIDEWAYS', color: PALETTE['muted-foreground'] },
};

/** "61,432.5" / " 61432.5 " / 61432.5 -> Number, else null. */
function num(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace(/[,\s]/g, ''));
  return Number.isFinite(n) ? n : null;
}

/** ISO timestamp -> epoch ms, else null. */
function ts(v) {
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
}

/**
 * Nudge right-edge labels apart so entry/stop/TP labels never overlap.
 * Items: { y, ... } -> same items with a `ly` (label y) added, in y order.
 */
function spreadLabels(items, gap, lo, hi) {
  const sorted = [...items].sort((a, b) => a.y - b.y);
  for (let i = 0; i < sorted.length; i++) {
    sorted[i].ly = i === 0 ? Math.max(lo, sorted[i].y) : Math.max(sorted[i - 1].ly + gap, sorted[i].y);
  }
  for (let i = sorted.length - 1; i >= 0; i--) {
    const max = i === sorted.length - 1 ? hi : sorted[i + 1].ly - gap;
    if (sorted[i].ly > max) sorted[i].ly = max;
  }
  return sorted;
}

export default function AnalysisChart({ coin, result }) {
  const map = result?.chart_map;
  const tf = result?.requestedTimeframe || result?.timeframe || '4h';
  const symbol = (coin?.symbol || '').toUpperCase();

  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!map || !coin?.id) return undefined;
    let alive = true;
    setData(null);
    setError(null);
    getJson(
      `/api/indicators?coinId=${encodeURIComponent(coin.id)}&symbol=${encodeURIComponent(symbol)}&tf=${encodeURIComponent(
        tf
      )}&limit=${CANDLE_LIMIT}`
    )
      .then((d) => alive && setData(d))
      .catch((e) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [coin?.id, symbol, tf, map]);

  if (!result) return null;

  // Cached results from before chart mapping existed have nothing to draw.
  if (!map) {
    return (
      <p className="neu-inset p-3 text-[11px] text-muted-foreground">
        This result was cached before chart mapping existed — press “Re-run fresh” to draw the
        analysis (supports, resistances, channel and the expected path) on the chart.
      </p>
    );
  }

  const candles = (data?.candles || []).slice(-CANDLE_LIMIT);

  if (error) {
    return (
      <div className="neu-inset p-3 text-xs text-destructive">
        Could not load candles to draw the analysis: {error}
      </div>
    );
  }
  if (!data) {
    return (
      <div className="neu-inset flex h-[220px] items-center justify-center">
        <Spinner className="h-5 w-5 text-muted-foreground" />
      </div>
    );
  }
  if (candles.length < 2) {
    return (
      <div className="neu-inset p-3 text-xs text-muted-foreground">
        Not enough candles on the {tf} timeframe to draw the analysis map.
      </div>
    );
  }

  // ------------------------------------------------------------- geometry
  const plotW = W - PAD_RIGHT;
  const plotH = H - PAD_BOTTOM;
  const histW = plotW * (1 - FUTURE_SHARE);

  const supports = (map.supports || []).map((l) => ({ ...l, price: num(l.price) })).filter((l) => l.price !== null);
  const resistances = (map.resistances || []).map((l) => ({ ...l, price: num(l.price) })).filter((l) => l.price !== null);
  const proj = map.projection || {};
  const breakout = num(proj.breakout_level);
  const breakdown = num(proj.breakdown_level);
  const targetUp = num(proj.target_up);
  const targetDown = num(proj.target_down);

  const ls = result.long_short || {};
  const planEntry = num(ls.entry);
  const planStop = num(ls.stop_loss);
  const planTargets = (Array.isArray(ls.targets) ? ls.targets : [])
    .map((t) => ({ tp: t.tp, price: num(t.price) }))
    .filter((t) => t.price !== null);

  // Price scale: candles set the base range; mapped/plan levels may widen it a
  // little, but never by more than 25% — a far-away target must not squash the
  // candles into a band (same guard as NimaChart).
  const highs = candles.map((c) => c.high);
  const lows = candles.map((c) => c.low);
  let top = Math.max(...highs);
  let bottom = Math.min(...lows);
  const baseRange = top - bottom || Math.abs(top) || 1;
  const limitTop = top + baseRange * 0.25;
  const limitBottom = bottom - baseRange * 0.25;
  const extras = [
    ...supports.map((l) => l.price),
    ...resistances.map((l) => l.price),
    breakout,
    breakdown,
    targetUp,
    targetDown,
    planEntry,
    planStop,
    ...planTargets.map((t) => t.price),
  ].filter((p) => p !== null);
  for (const p of extras) {
    if (p > top && p <= limitTop) top = p;
    if (p < bottom && p >= limitBottom) bottom = p;
  }
  const pad = (top - bottom) * 0.06 || 1;
  top += pad;
  bottom -= pad;
  const range = top - bottom || 1;

  const t0 = candles[0].time;
  const t1 = candles[candles.length - 1].time;
  const step = candles.length > 1 ? (t1 - t0) / (candles.length - 1) : 1;
  const span = t1 + step - t0;

  const xOf = (time) => ((time - t0) / span) * histW;
  const yOf = (price) => ((top - price) / range) * plotH;
  const slot = histW / candles.length;
  const nowX = histW;
  const last = candles[candles.length - 1];
  const lastY = yOf(last.close);

  // Extend a two-anchor line to the right edge of the plot (projected forward).
  const lineTo = (a, b, x) => {
    const dx = b.x - a.x || 1e-6;
    return a.y + ((b.y - a.y) / dx) * (x - a.x);
  };
  const toPt = (p) => {
    const t = ts(p?.time);
    const price = num(p?.price);
    if (t === null || price === null) return null;
    return { x: Math.max(0, Math.min(histW, xOf(t))), y: yOf(price) };
  };

  const trendlines = (map.trendlines || [])
    .map((l) => {
      const a = toPt(l.from);
      const b = toPt(l.to);
      if (!a || !b || Math.abs(b.x - a.x) < 1) return null;
      const [p1, p2] = a.x <= b.x ? [a, b] : [b, a];
      return { label: l.label, x1: p1.x, y1: p1.y, x2: plotW, y2: lineTo(p1, p2, plotW) };
    })
    .filter(Boolean);

  let channel = null;
  if (map.channel) {
    const uf = toPt(map.channel.upper_from);
    const ut = toPt(map.channel.upper_to);
    const lf = toPt(map.channel.lower_from);
    const lt = toPt(map.channel.lower_to);
    if (uf && ut && lf && lt && Math.abs(ut.x - uf.x) >= 1 && Math.abs(lt.x - lf.x) >= 1) {
      const [u1, u2] = uf.x <= ut.x ? [uf, ut] : [ut, uf];
      const [l1, l2] = lf.x <= lt.x ? [lf, lt] : [lt, lf];
      channel = {
        label: map.channel.label,
        upper: { x1: u1.x, y1: u1.y, x2: plotW, y2: lineTo(u1, u2, plotW) },
        lower: { x1: l1.x, y1: l1.y, x2: plotW, y2: lineTo(l1, l2, plotW) },
      };
    }
  }

  // Projection paths bend through the break level mid-way so they read as
  // "break the edge, then travel to the target" (same idea as TrendProjection).
  const midX = nowX + (plotW - nowX) * 0.42;
  const upPath =
    targetUp !== null
      ? `M ${nowX} ${lastY} L ${midX} ${yOf(breakout !== null ? breakout : (last.close + targetUp) / 2)} L ${plotW} ${yOf(targetUp)}`
      : null;
  const downPath =
    targetDown !== null
      ? `M ${nowX} ${lastY} L ${midX} ${yOf(breakdown !== null ? breakdown : (last.close + targetDown) / 2)} L ${plotW} ${yOf(targetDown)}`
      : null;
  const bias = proj.bias || map.trend || 'sideways';
  const upPrimary = bias === 'up';
  const downPrimary = bias === 'down';
  const trendTag = TREND_LABEL[bias] || TREND_LABEL.sideways;

  // Right-edge labels, spread apart so they never overlap.
  const rightLabels = spreadLabels(
    [
      { y: lastY, text: money(last.close, { currency: false }), color: PLAN_INK, bold: true },
      planEntry !== null ? { y: yOf(planEntry), text: `Entry ${money(planEntry, { currency: false })}`, color: PLAN_INK } : null,
      planStop !== null ? { y: yOf(planStop), text: `Stop ${money(planStop, { currency: false })}`, color: CHART.down } : null,
      ...planTargets.map((t) => ({
        y: yOf(t.price),
        text: `TP${t.tp} ${money(t.price, { currency: false })}`,
        color: CHART.up,
      })),
      targetUp !== null ? { y: yOf(targetUp), text: `↑ ${money(targetUp, { currency: false })}`, color: CHART.up, bold: upPrimary } : null,
      targetDown !== null ? { y: yOf(targetDown), text: `↓ ${money(targetDown, { currency: false })}`, color: CHART.down, bold: downPrimary } : null,
    ].filter(Boolean),
    13,
    8,
    plotH - 4
  );

  return (
    <div className="neu-inset p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
          Analysis on chart · {tf} · trend {String(map.trend || '—').toUpperCase()}
        </p>
        <p className="text-[11px] font-semibold" style={{ color: trendTag.color }}>
          {trendTag.text}
        </p>
      </div>

      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="mt-2 h-[380px] w-full" role="img" aria-label="Signal analysis drawn on the price chart">
        {/* price grid */}
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <line key={f} x1="0" x2={plotW} y1={f * plotH} y2={f * plotH} stroke={CHART.grid} strokeWidth="1" strokeDasharray="4 7" />
        ))}

        {/* time axis */}
        {candles
          .filter((_, i) => i % Math.ceil(candles.length / 5) === 0)
          .map((c) => (
            <text key={`t${c.time}`} x={xOf(c.time)} y={H - 8} fill={CHART.axis} fontSize="11" fontFamily="monospace">
              {new Date(c.time).toISOString().slice(5, 10)}
            </text>
          ))}
        <text x={(nowX + plotW) / 2} y={H - 8} fill={CHART.axis} fontSize="10" textAnchor="middle">
          projection
        </text>

        {/* channel band + edges */}
        {channel ? (
          <g>
            <polygon
              points={`${channel.upper.x1},${channel.upper.y1} ${channel.upper.x2},${channel.upper.y2} ${channel.lower.x2},${channel.lower.y2} ${channel.lower.x1},${channel.lower.y1}`}
              fill={CHANNEL_INK}
              fillOpacity="0.08"
            />
            <line {...channel.upper} stroke={CHANNEL_INK} strokeWidth="1.4" />
            <line {...channel.lower} stroke={CHANNEL_INK} strokeWidth="1.4" />
            {channel.label ? (
              <text x={Math.max(6, channel.upper.x1 + 4)} y={channel.upper.y1 - 5} fill={CHANNEL_INK} fontSize="10" fontFamily="monospace">
                {channel.label}
              </text>
            ) : null}
          </g>
        ) : null}

        {/* support / resistance levels */}
        {resistances.map((l, i) => (
          <g key={`r${i}`}>
            <line x1="0" x2={plotW} y1={yOf(l.price)} y2={yOf(l.price)} stroke={RESIST_INK} strokeWidth={i === 0 ? 1.5 : 1} strokeDasharray="7 5" opacity={i === 0 ? 0.9 : 0.6} />
            <text x="6" y={yOf(l.price) - 4} fill={RESIST_INK} fontSize="10" fontFamily="monospace" opacity="0.9">
              R · {money(l.price, { currency: false })}{l.label ? ` · ${l.label}` : ''}
            </text>
          </g>
        ))}
        {supports.map((l, i) => (
          <g key={`s${i}`}>
            <line x1="0" x2={plotW} y1={yOf(l.price)} y2={yOf(l.price)} stroke={SUPPORT_INK} strokeWidth={i === 0 ? 1.5 : 1} strokeDasharray="7 5" opacity={i === 0 ? 0.9 : 0.6} />
            <text x="6" y={yOf(l.price) + 11} fill={SUPPORT_INK} fontSize="10" fontFamily="monospace" opacity="0.9">
              S · {money(l.price, { currency: false })}{l.label ? ` · ${l.label}` : ''}
            </text>
          </g>
        ))}

        {/* trendlines, projected forward */}
        {trendlines.map((l, i) => (
          <g key={`tl${i}`}>
            <line x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} stroke={TRENDLINE_INK} strokeWidth="1.5" opacity="0.85" />
            {l.label ? (
              <text x={Math.max(6, l.x1 + 4)} y={l.y1 - 5} fill={TRENDLINE_INK} fontSize="10" fontFamily="monospace" opacity="0.9">
                {l.label}
              </text>
            ) : null}
          </g>
        ))}

        {/* candles */}
        {candles.map((c) => {
          const rising = c.close >= c.open;
          const col = rising ? CHART.up : CHART.down;
          const cx = xOf(c.time) + slot / 2;
          const bodyTop = yOf(Math.max(c.open, c.close));
          const bodyBottom = yOf(Math.min(c.open, c.close));
          const w = Math.max(1, slot * 0.62);
          return (
            <g key={c.time}>
              <line x1={cx} x2={cx} y1={yOf(c.high)} y2={yOf(c.low)} stroke={col} strokeWidth="1.1" />
              <rect x={cx - w / 2} y={bodyTop} width={w} height={Math.max(1.2, bodyBottom - bodyTop)} fill={col} />
            </g>
          );
        })}

        {/* "now" divider between history and projection */}
        <line x1={nowX} x2={nowX} y1="0" y2={plotH} stroke={CHART.grid} strokeWidth="1" strokeDasharray="3 3" />
        <text x={nowX} y={12} fill={CHART.axis} fontSize="9" textAnchor="middle">
          now
        </text>

        {/* breakout / breakdown trigger levels (projection zone only) */}
        {breakout !== null ? (
          <line x1={nowX} x2={plotW} y1={yOf(breakout)} y2={yOf(breakout)} stroke={CHART.up} strokeWidth="1" strokeDasharray="2 3" opacity="0.7" />
        ) : null}
        {breakdown !== null ? (
          <line x1={nowX} x2={plotW} y1={yOf(breakdown)} y2={yOf(breakdown)} stroke={CHART.down} strokeWidth="1" strokeDasharray="2 3" opacity="0.7" />
        ) : null}

        {/* plan levels in the projection zone */}
        {planEntry !== null ? (
          <line x1={nowX} x2={plotW} y1={yOf(planEntry)} y2={yOf(planEntry)} stroke={PLAN_INK} strokeWidth="1.2" opacity="0.8" />
        ) : null}
        {planStop !== null ? (
          <line x1={nowX} x2={plotW} y1={yOf(planStop)} y2={yOf(planStop)} stroke={CHART.down} strokeWidth="1.2" strokeDasharray="6 4" opacity="0.85" />
        ) : null}
        {planTargets.map((t) => (
          <line key={`tp${t.tp}`} x1={nowX} x2={plotW} y1={yOf(t.price)} y2={yOf(t.price)} stroke={CHART.up} strokeWidth="1" strokeDasharray="1.5 3.5" opacity="0.75" />
        ))}

        {/* expected path: likely scenario solid + bright, alternative dashed + dim */}
        {upPath ? (
          <path d={upPath} fill="none" stroke={CHART.up} strokeWidth={upPrimary ? 2.6 : 1.3} strokeDasharray={upPrimary ? 'none' : '4 4'} opacity={upPrimary ? 0.95 : 0.4} />
        ) : null}
        {downPath ? (
          <path d={downPath} fill="none" stroke={CHART.down} strokeWidth={downPrimary ? 2.6 : 1.3} strokeDasharray={downPrimary ? 'none' : '4 4'} opacity={downPrimary ? 0.95 : 0.4} />
        ) : null}
        {bias === 'sideways' ? (
          <line x1={nowX} x2={plotW} y1={lastY} y2={lastY} stroke={CHART.axis} strokeWidth="1.8" strokeDasharray="6 4" opacity="0.85" />
        ) : null}
        <circle cx={nowX} cy={lastY} r="3.2" fill={PALETTE.primary} />

        {/* right-edge labels (collision-free) */}
        {rightLabels.map((l, i) => (
          <text
            key={`lbl${i}`}
            x={plotW + 5}
            y={l.ly + 3.5}
            fill={l.color}
            fontSize="10.5"
            fontFamily="monospace"
            fontWeight={l.bold ? 700 : 400}
          >
            {l.text}
          </text>
        ))}
      </svg>

      {/* legend + note */}
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] text-muted-foreground">
        <LegendKey color={SUPPORT_INK} label="Support" dashed />
        <LegendKey color={RESIST_INK} label="Resistance" dashed />
        {trendlines.length ? <LegendKey color={TRENDLINE_INK} label="Trendline" /> : null}
        {channel ? <LegendKey color={CHANNEL_INK} label="Channel" /> : null}
        <LegendKey color={PLAN_INK} label="Entry" />
        <LegendKey color={CHART.up} label="Expected path" />
      </div>
      {proj.note ? <p className="mt-1.5 text-[11px] leading-snug text-muted-foreground">{proj.note}</p> : null}
    </div>
  );
}

function LegendKey({ color, label, dashed = false }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <svg viewBox="0 0 24 6" className="h-1.5 w-6">
        <line x1="0" x2="24" y1="3" y2="3" stroke={color} strokeWidth="2" strokeDasharray={dashed ? '5 3' : 'none'} />
      </svg>
      {label}
    </span>
  );
}
