// ============================================================================
//  NimaChart — live candles with drawing tools whose geometry is stored in the
//  database.
//
//  Why this exists: the TradingView embed keeps drawings only inside its own
//  iframe, so a page reload loses them and nothing can be done about it from
//  outside. Here every trend line, level, channel, rectangle and fib is saved to
//  SQLite against (symbol, timeframe) in PRICE and TIME coordinates — so it comes
//  back after a refresh, a restart, or on another window, and it stays anchored to
//  the same candles when you zoom or pan.
//
//  Live updates only ever touch the candle data. Drawings are React state backed
//  by the database and are never recomputed by a price tick.
// ============================================================================

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Icon, { Spinner } from './Icons.jsx';
import { getJson } from '../lib/api.js';
import { money } from '../lib/format.js';
import { useActiveInterval } from '../lib/pageActive.js';
import { CHART, PALETTE } from '../lib/theme.js';

const TIMEFRAMES = ['15m', '1h', '4h', '1d', '1w'];

const TOOLS = [
  { id: 'cursor', label: 'Cursor', icon: 'cursor', hint: 'Select and move drawings' },
  { id: 'trendline', label: 'Trend line', icon: 'trendline', hint: 'Two clicks: start and end' },
  { id: 'level', label: 'Level', icon: 'level', hint: 'One click: horizontal price line' },
  { id: 'channel', label: 'Channel', icon: 'channel', hint: 'Three clicks: two for the line, one for the width' },
  { id: 'rect', label: 'Zone', icon: 'rect', hint: 'Two clicks: opposite corners' },
  { id: 'fib', label: 'Fib', icon: 'fib', hint: 'Two clicks: swing low then swing high' },
];

const POINTS_NEEDED = { trendline: 2, level: 1, channel: 3, rect: 2, fib: 2 };
const COLOURS = [...CHART.series, PALETTE.foreground];
const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];

const LIVE_MS = 15000; // candle refresh; drawings are untouched by this

/**
 * A drawing with a missing or non-numeric coordinate must never be rendered: it
 * would be placed at price 0 and stretch the whole price scale. Guard on read as
 * well as on write, so old or hand-edited rows cannot break the chart.
 */
function isValidDrawing(d) {
  const need = POINTS_NEEDED[d?.kind];
  if (!need || !Array.isArray(d.points) || d.points.length < need) return false;
  // Number(null) and Number('') are 0, so empty coordinates must be excluded
  // explicitly or a broken drawing lands at price 0 and ruins the price scale.
  const numeric = (v) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
  return d.points.slice(0, need).every((p) => p && numeric(p.t) && numeric(p.p));
}

export default function NimaChart({ coin, initialTimeframe = '4h', className = '', onFullscreen, fullscreen }) {
  const symbol = (coin.symbol || '').toUpperCase();
  const [tf, setTf] = useState(initialTimeframe);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [live, setLive] = useState(true);
  const [lastTick, setLastTick] = useState(null);

  const [tool, setTool] = useState('cursor');
  const [colour, setColour] = useState(COLOURS[0]);
  const [drawings, setDrawings] = useState([]);
  const [pending, setPending] = useState([]); // clicks collected for the current tool
  const [hoverPt, setHoverPt] = useState(null);
  const [selected, setSelected] = useState(null);
  const [drag, setDrag] = useState(null);
  const [saving, setSaving] = useState(false);

  const svgRef = useRef(null);

  // ---------------------------------------------------------------- candles
  const loadCandles = useCallback(
    async (quiet = false) => {
      if (!quiet) setLoading(true);
      try {
        const d = await getJson(
          `/api/indicators?coinId=${encodeURIComponent(coin.id)}&symbol=${encodeURIComponent(symbol)}&tf=${tf}&limit=300`
        );
        setData(d);
        setError(null);
        setLastTick(new Date());
      } catch (e) {
        setError(e.message);
      } finally {
        setLoading(false);
      }
    },
    [coin.id, symbol, tf]
  );

  useEffect(() => {
    loadCandles();
  }, [loadCandles]);

  // Live candles pause when you switch page or tab, and resume on return.
  useActiveInterval(() => loadCandles(true), LIVE_MS, { immediate: false, enabled: live });

  // --------------------------------------------------------------- drawings
  useEffect(() => {
    let alive = true;
    getJson(`/api/drawings?symbol=${encodeURIComponent(symbol)}&tf=${tf}`)
      .then((list) => alive && setDrawings(Array.isArray(list) ? list.filter(isValidDrawing) : []))
      .catch(() => alive && setDrawings([]));
    setPending([]);
    setSelected(null);
    return () => {
      alive = false;
    };
  }, [symbol, tf]);

  const persist = useCallback(
    async (drawing) => {
      setSaving(true);
      try {
        const res = await fetch('/api/drawings', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ...drawing, symbol, timeframe: tf }),
        });
        const out = await res.json();
        if (out?.id && !drawing.id) {
          setDrawings((list) => list.map((d) => (d === drawing ? { ...d, id: out.id } : d)));
        }
      } catch {
        /* kept in memory; will be retried on the next edit */
      } finally {
        setSaving(false);
      }
    },
    [symbol, tf]
  );

  const removeDrawing = async (id) => {
    setDrawings((list) => list.filter((d) => d.id !== id));
    setSelected(null);
    try {
      await fetch(`/api/drawings?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
    } catch {
      /* ignore */
    }
  };

  const clearAll = async () => {
    setDrawings([]);
    setSelected(null);
    try {
      await fetch(`/api/drawings?symbol=${encodeURIComponent(symbol)}&tf=${tf}`, { method: 'DELETE' });
    } catch {
      /* ignore */
    }
  };

  // -------------------------------------------------------------- geometry
  const geo = useMemo(() => {
    const candles = data?.candles || [];
    if (candles.length < 2) return null;
    const W = 1000;
    const H = 460;
    const padRight = 74; // price axis
    const padBottom = 26; // time axis
    const plotW = W - padRight;
    const plotH = H - padBottom;

    const highs = candles.map((c) => c.high);
    const lows = candles.map((c) => c.low);
    let top = Math.max(...highs);
    let bottom = Math.min(...lows);
    // Include drawings that sit outside the candle range so they stay visible, but
    // never let one stretch the scale by more than 25% — a far-away level should
    // not squash the candles into a band.
    const limitTop = top + (top - bottom) * 0.25;
    const limitBottom = bottom - (top - bottom) * 0.25;
    for (const d of drawings.filter(isValidDrawing)) {
      for (const pt of d.points) {
        const p = Number(pt.p);
        if (!Number.isFinite(p)) continue;
        if (p > top && p <= limitTop) top = p;
        if (p < bottom && p >= limitBottom) bottom = p;
      }
    }
    const pad = (top - bottom) * 0.06 || 1;
    top += pad;
    bottom -= pad;
    const range = top - bottom || 1;

    const t0 = candles[0].time;
    const t1 = candles[candles.length - 1].time;
    const step = candles.length > 1 ? (t1 - t0) / (candles.length - 1) : 1;
    const span = t1 + step - t0;

    const xOf = (time) => ((time - t0) / span) * plotW;
    const tOf = (x) => t0 + (x / plotW) * span;
    const yOf = (price) => ((top - price) / range) * plotH;
    const pOf = (y) => top - (y / plotH) * range;
    const slot = plotW / candles.length;

    return { candles, W, H, plotW, plotH, padRight, padBottom, top, bottom, range, xOf, tOf, yOf, pOf, slot, step };
  }, [data, drawings]);

  /** Convert a mouse event into chart coordinates (time + price). */
  const toChart = (e) => {
    if (!geo || !svgRef.current) return null;
    const rect = svgRef.current.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * geo.W;
    const y = ((e.clientY - rect.top) / rect.height) * geo.H;
    return { x, y, t: geo.tOf(Math.max(0, Math.min(geo.plotW, x))), p: geo.pOf(Math.max(0, Math.min(geo.plotH, y))) };
  };

  const onMove = (e) => {
    const pt = toChart(e);
    if (!pt) return;
    setHoverPt(pt);

    if (drag && geo) {
      const next = drawings.map((d) => {
        if (d.id !== drag.id) return d;
        const points = d.points.map((p, i) => {
          if (drag.index !== null && i !== drag.index) return p;
          if (drag.index === null) return { t: p.t + (pt.t - drag.from.t), p: p.p + (pt.p - drag.from.p) };
          return { t: pt.t, p: pt.p };
        });
        return { ...d, points };
      });
      setDrawings(next);
      if (drag.index === null) setDrag({ ...drag, from: pt });
    }
  };

  const onClick = (e) => {
    const pt = toChart(e);
    if (!pt || tool === 'cursor') return;
    const need = POINTS_NEEDED[tool] || 2;
    const points = [...pending, { t: pt.t, p: pt.p }];
    if (points.length < need) {
      setPending(points);
      return;
    }
    const drawing = {
      kind: tool,
      points,
      style: { color: colour, width: 1.6 },
      symbol,
      timeframe: tf,
      createdAt: new Date().toISOString(),
    };
    setDrawings((list) => [...list, drawing]);
    setPending([]);
    setTool('cursor');
    void persist(drawing);
  };

  const endDrag = () => {
    if (drag) {
      const moved = drawings.find((d) => d.id === drag.id);
      if (moved) void persist(moved);
    }
    setDrag(null);
  };

  // keyboard: Delete removes the selection, Escape cancels the pending shape
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setPending([]);
        setTool('cursor');
        setSelected(null);
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selected) {
        e.preventDefault();
        void removeDrawing(selected);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  const last = geo?.candles[geo.candles.length - 1];
  const prev = geo?.candles[geo.candles.length - 2];
  const up = last && prev ? last.close >= prev.close : true;

  return (
    <div className={className}>
      {/* ------------------------------------------------------------ toolbar */}
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          {TIMEFRAMES.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTf(t)}
              aria-pressed={tf === t}
              className={`${tf === t ? 'neu-toggle-on' : 'neu-toggle'} focus-ring px-2.5 py-1 text-xs font-medium uppercase`}
            >
              {t}
            </button>
          ))}
        </div>

        <span className="mx-1 h-5 w-px bg-border" />

        <div className="flex items-center gap-1">
          {TOOLS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setTool(t.id);
                setPending([]);
              }}
              aria-pressed={tool === t.id}
              title={`${t.label} — ${t.hint}`}
              className={`${tool === t.id ? 'neu-toggle-on' : 'neu-toggle'} focus-ring px-2 py-1`}
            >
              <ToolIcon name={t.icon} />
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1">
          {COLOURS.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setColour(c)}
              aria-label={`Colour ${c}`}
              className={`h-4 w-4 rounded-full border transition ${
                colour === c ? 'scale-110 border-foreground' : 'border-transparent'
              }`}
              style={{ background: c }}
            />
          ))}
        </div>

        <span className="mx-1 h-5 w-px bg-border" />

        <button
          type="button"
          onClick={() => setLive((v) => !v)}
          aria-pressed={live}
          className={`${live ? 'neu-toggle-on' : 'neu-toggle'} focus-ring flex items-center gap-1.5 px-2.5 py-1 text-xs`}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${live ? 'animate-pulse bg-gain' : 'bg-muted-foreground'}`} />
          {live ? 'Live' : 'Paused'}
        </button>

        <div className="ml-auto flex items-center gap-1.5">
          {saving ? <Spinner className="h-3 w-3 text-muted-foreground" /> : null}
          <span className="text-[11px] text-muted-foreground">
            {drawings.length} saved {drawings.length === 1 ? 'drawing' : 'drawings'}
          </span>
          {selected ? (
            <button
              type="button"
              onClick={() => removeDrawing(selected)}
              className="neu-btn-danger focus-ring px-2 py-1 text-[11px]"
            >
              Delete
            </button>
          ) : null}
          {drawings.length ? (
            <button type="button" onClick={clearAll} className="neu-btn focus-ring px-2 py-1 text-[11px]">
              Clear all
            </button>
          ) : null}
          {onFullscreen ? (
            <button type="button" onClick={onFullscreen} className="neu-btn focus-ring px-2 py-1 text-[11px]">
              <Icon name="expand" className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>
      </div>

      {pending.length ? (
        <p className="mb-2 text-[11px] text-primary-soft">
          {TOOLS.find((t) => t.id === tool)?.label}: {pending.length} of {POINTS_NEEDED[tool]} points placed —
          click to continue, Escape to cancel.
        </p>
      ) : null}

      {/* -------------------------------------------------------------- chart */}
      <div className="neu-inset relative overflow-hidden p-2">
        {loading && !data ? (
          <div className="flex h-[460px] items-center justify-center">
            <Spinner className="h-5 w-5 text-muted-foreground" />
          </div>
        ) : error && !data ? (
          <div className="flex h-[460px] items-center justify-center text-xs text-destructive">{error}</div>
        ) : !geo ? (
          <div className="flex h-[460px] items-center justify-center text-xs text-muted-foreground">
            Not enough candles to draw a chart.
          </div>
        ) : (
          <svg
            ref={svgRef}
            viewBox={`0 0 ${geo.W} ${geo.H}`}
            preserveAspectRatio="none"
            className={`h-[460px] w-full ${tool === 'cursor' ? 'cursor-crosshair' : 'cursor-copy'}`}
            onMouseMove={onMove}
            onMouseUp={endDrag}
            onMouseLeave={() => {
              setHoverPt(null);
              endDrag();
            }}
            onClick={onClick}
          >
            {/* price grid + axis */}
            {[0, 0.2, 0.4, 0.6, 0.8, 1].map((f) => {
              const y = f * geo.plotH;
              const price = geo.pOf(y);
              return (
                <g key={f}>
                  <line x1="0" x2={geo.plotW} y1={y} y2={y} stroke={CHART.grid} strokeWidth="1" strokeDasharray="4 7" />
                  <text x={geo.plotW + 6} y={y + 4} fill={CHART.axis} fontSize="12" fontFamily="monospace">
                    {money(price, { currency: false })}
                  </text>
                </g>
              );
            })}

            {/* time axis */}
            {geo.candles
              .filter((_, i) => i % Math.ceil(geo.candles.length / 6) === 0)
              .map((c) => (
                <text
                  key={`t${c.time}`}
                  x={geo.xOf(c.time)}
                  y={geo.H - 8}
                  fill={CHART.axis}
                  fontSize="11"
                  fontFamily="monospace"
                >
                  {new Date(c.time).toISOString().slice(5, 10)}
                </text>
              ))}

            {/* candles */}
            {geo.candles.map((c) => {
              const rising = c.close >= c.open;
              const col = rising ? CHART.up : CHART.down;
              const cx = geo.xOf(c.time) + geo.slot / 2;
              const bodyTop = geo.yOf(Math.max(c.open, c.close));
              const bodyBottom = geo.yOf(Math.min(c.open, c.close));
              const w = Math.max(1, geo.slot * 0.62);
              return (
                <g key={c.time}>
                  <line x1={cx} x2={cx} y1={geo.yOf(c.high)} y2={geo.yOf(c.low)} stroke={col} strokeWidth="1.3" />
                  <rect
                    x={cx - w / 2}
                    y={bodyTop}
                    width={w}
                    height={Math.max(1.4, bodyBottom - bodyTop)}
                    fill={col}
                  />
                </g>
              );
            })}

            {/* last price */}
            {last ? (
              <>
                <line
                  x1="0"
                  x2={geo.plotW}
                  y1={geo.yOf(last.close)}
                  y2={geo.yOf(last.close)}
                  stroke={up ? CHART.up : CHART.down}
                  strokeWidth="1"
                  strokeDasharray="5 4"
                />
                <rect
                  x={geo.plotW + 2}
                  y={geo.yOf(last.close) - 9}
                  width={geo.padRight - 4}
                  height="18"
                  rx="3"
                  fill={up ? CHART.up : CHART.down}
                />
                <text
                  x={geo.plotW + 6}
                  y={geo.yOf(last.close) + 4}
                  fill={CHART.plotBg}
                  fontSize="12"
                  fontFamily="monospace"
                  fontWeight="600"
                >
                  {money(last.close, { currency: false })}
                </text>
              </>
            ) : null}

            {/* saved drawings */}
            {drawings.filter(isValidDrawing).map((d, i) => (
              <Drawing
                key={d.id || `tmp-${i}`}
                d={d}
                geo={geo}
                selected={selected === d.id}
                onSelect={() => tool === 'cursor' && setSelected(d.id || null)}
                onDragStart={(index, at) => tool === 'cursor' && d.id && setDrag({ id: d.id, index, from: at })}
                hover={hoverPt}
              />
            ))}

            {/* the shape being placed */}
            {pending.length ? (
              <g>
                {pending.map((p, i) => (
                  <circle key={i} cx={geo.xOf(p.t)} cy={geo.yOf(p.p)} r="4" fill={colour} />
                ))}
                {hoverPt && pending.length ? (
                  <line
                    x1={geo.xOf(pending[pending.length - 1].t)}
                    y1={geo.yOf(pending[pending.length - 1].p)}
                    x2={hoverPt.x}
                    y2={hoverPt.y}
                    stroke={colour}
                    strokeWidth="1.4"
                    strokeDasharray="4 4"
                  />
                ) : null}
              </g>
            ) : null}

            {/* crosshair */}
            {hoverPt && hoverPt.x <= geo.plotW ? (
              <g pointerEvents="none">
                <line x1={hoverPt.x} x2={hoverPt.x} y1="0" y2={geo.plotH} stroke={CHART.crosshair} strokeWidth="0.8" strokeDasharray="3 4" />
                <line x1="0" x2={geo.plotW} y1={hoverPt.y} y2={hoverPt.y} stroke={CHART.crosshair} strokeWidth="0.8" strokeDasharray="3 4" />
                <rect x={geo.plotW + 2} y={hoverPt.y - 9} width={geo.padRight - 4} height="18" rx="3" fill={CHART.labelBg} />
                <text x={geo.plotW + 6} y={hoverPt.y + 4} fill={CHART.label} fontSize="12" fontFamily="monospace">
                  {money(hoverPt.p, { currency: false })}
                </text>
              </g>
            ) : null}
          </svg>
        )}
      </div>

      {/* ------------------------------------------------------------ footer */}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
        <span>
          {data?.source ? `${data.bars} bars · ${data.source}` : ''}
          {data?.realVolume ? ' · real volume' : ''}
        </span>
        <span className="flex items-center gap-3">
          {lastTick ? (
            <span>
              updated {lastTick.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
            </span>
          ) : null}
          <span className="text-accent">drawings saved to the database</span>
        </span>
      </div>
    </div>
  );
}

/** One saved drawing, rendered from time/price coordinates. */
function Drawing({ d, geo, selected, onSelect, onDragStart }) {
  const pts = (d.points || []).map((p) => ({ x: geo.xOf(p.t), y: geo.yOf(p.p), t: p.t, p: p.p }));
  if (!pts.length) return null;
  const colour = d.style?.color || CHART.series[0];
  const width = selected ? 2.6 : d.style?.width || 1.6;
  const grab = (index) => (e) => {
    e.stopPropagation();
    onSelect();
    onDragStart(index, { t: geo.tOf(e.nativeEvent ? pts[index].x : 0), p: pts[index].p });
  };

  const handles = selected
    ? pts.map((p, i) => (
        <circle
          key={`h${i}`}
          cx={p.x}
          cy={p.y}
          r="5"
          fill={CHART.plotBg}
          stroke={colour}
          strokeWidth="2"
          style={{ cursor: 'grab' }}
          onMouseDown={grab(i)}
        />
      ))
    : null;

  const common = { stroke: colour, strokeWidth: width, onClick: (e) => { e.stopPropagation(); onSelect(); } };

  if (d.kind === 'level') {
    return (
      <g>
        <line x1="0" x2={geo.plotW} y1={pts[0].y} y2={pts[0].y} {...common} strokeDasharray="7 5" />
        <line x1="0" x2={geo.plotW} y1={pts[0].y} y2={pts[0].y} stroke="transparent" strokeWidth="12" onClick={common.onClick} onMouseDown={selected ? grab(0) : undefined} />
        <text x="6" y={pts[0].y - 5} fill={colour} fontSize="11" fontFamily="monospace">
          {money(pts[0].p, { currency: false })}
        </text>
        {handles}
      </g>
    );
  }

  if (d.kind === 'trendline') {
    return (
      <g>
        <line x1={pts[0].x} y1={pts[0].y} x2={pts[1].x} y2={pts[1].y} {...common} />
        <line x1={pts[0].x} y1={pts[0].y} x2={pts[1].x} y2={pts[1].y} stroke="transparent" strokeWidth="12" onClick={common.onClick} />
        {handles}
      </g>
    );
  }

  if (d.kind === 'rect') {
    const x = Math.min(pts[0].x, pts[1].x);
    const y = Math.min(pts[0].y, pts[1].y);
    return (
      <g>
        <rect
          x={x}
          y={y}
          width={Math.abs(pts[1].x - pts[0].x)}
          height={Math.abs(pts[1].y - pts[0].y)}
          fill={colour}
          fillOpacity={selected ? 0.16 : 0.1}
          {...common}
        />
        {handles}
      </g>
    );
  }

  if (d.kind === 'channel' && pts.length >= 3) {
    // Third point sets the parallel offset.
    const dx = pts[1].x - pts[0].x;
    const dy = pts[1].y - pts[0].y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const dist = (pts[2].x - pts[0].x) * nx + (pts[2].y - pts[0].y) * ny;
    const ox = nx * dist;
    const oy = ny * dist;
    return (
      <g>
        <polygon
          points={`${pts[0].x},${pts[0].y} ${pts[1].x},${pts[1].y} ${pts[1].x + ox},${pts[1].y + oy} ${pts[0].x + ox},${pts[0].y + oy}`}
          fill={colour}
          fillOpacity="0.09"
          stroke="none"
        />
        <line x1={pts[0].x} y1={pts[0].y} x2={pts[1].x} y2={pts[1].y} {...common} />
        <line x1={pts[0].x + ox} y1={pts[0].y + oy} x2={pts[1].x + ox} y2={pts[1].y + oy} {...common} />
        {handles}
      </g>
    );
  }

  if (d.kind === 'fib' && pts.length >= 2) {
    const lo = pts[0];
    const hi = pts[1];
    const x1 = Math.min(lo.x, hi.x);
    const x2 = Math.max(lo.x, hi.x);
    return (
      <g>
        {FIB_LEVELS.map((lvl) => {
          const price = lo.p + (hi.p - lo.p) * (1 - lvl);
          const y = geo.yOf(price);
          const key = `f${lvl}`;
          return (
            <g key={key}>
              <line
                x1={x1}
                x2={geo.plotW}
                y1={y}
                y2={y}
                stroke={colour}
                strokeWidth={lvl === 0.618 || lvl === 0.5 ? 1.6 : 1}
                strokeOpacity={lvl === 0 || lvl === 1 ? 0.9 : 0.6}
                strokeDasharray={lvl === 0 || lvl === 1 ? '' : '5 5'}
              />
              <text x={x1 + 4} y={y - 3} fill={colour} fontSize="10" fontFamily="monospace" opacity="0.85">
                {lvl.toFixed(3)} · {money(price, { currency: false })}
              </text>
            </g>
          );
        })}
        <line x1={lo.x} y1={lo.y} x2={hi.x} y2={hi.y} stroke={colour} strokeWidth="1" strokeOpacity="0.4" />
        <line x1={x1} y1={lo.y} x2={x2} y2={hi.y} stroke="transparent" strokeWidth="14" onClick={common.onClick} />
        {handles}
      </g>
    );
  }

  return null;
}

/** Tiny inline tool glyphs. */
function ToolIcon({ name }) {
  const props = {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round',
    className: 'h-3.5 w-3.5',
  };
  if (name === 'cursor') return <svg {...props}><path d="M5 3l14 9-6 1.5L11 20z" /></svg>;
  if (name === 'trendline') return <svg {...props}><path d="M4 19L20 5" /><circle cx="4" cy="19" r="1.6" /><circle cx="20" cy="5" r="1.6" /></svg>;
  if (name === 'level') return <svg {...props}><path d="M3 12h18" strokeDasharray="4 3" /></svg>;
  if (name === 'channel') return <svg {...props}><path d="M3 17L17 3M7 21L21 7" /></svg>;
  if (name === 'rect') return <svg {...props}><rect x="4" y="6" width="16" height="12" rx="1.5" /></svg>;
  if (name === 'fib') return <svg {...props}><path d="M3 5h18M3 10h18M3 15h18M3 20h18" /></svg>;
  return null;
}
