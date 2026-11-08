// Fallback chart for assets with no TradingView symbol (exchange-native tokens
// like LEO or WBT). Hand-drawn SVG candles from the same candles the analysis
// engine uses, so what you see is exactly what was analysed.

import { useEffect, useMemo, useState } from 'react';
import Icon, { Spinner } from './Icons.jsx';
import { getJson } from '../lib/api.js';
import { money } from '../lib/format.js';
import { CHART } from '../lib/theme.js';

const TIMEFRAMES = [
  { id: '15m', label: '15M' },
  { id: '1h', label: '1H' },
  { id: '4h', label: '4H' },
  { id: '1d', label: '1D' },
  { id: '1w', label: '1W' },
];

/**
 * An indicator that cannot be computed is not an error — it usually means the
 * asset simply has not existed for long enough (monthly EMA200 needs 200 months).
 * Show that plainly instead of a bare "n/a" that reads like a fault.
 */
function Indicator({ label, value, detail }) {
  if (value === null || value === undefined) {
    return (
      <span
        className="neu-pill text-muted-foreground/70"
        title={detail?.reason ? `${label}: ${detail.reason}` : `${label} not computable`}
      >
        {label}{' '}
        <span className="stat-value">
          n/a
          {detail?.requires ? ` · needs ${detail.requires} bars, has ${detail.have}` : ''}
        </span>
      </span>
    );
  }
  return (
    <span className="neu-pill text-muted-foreground">
      {label} <span className="stat-value text-foreground">{money(value, { currency: false })}</span>
    </span>
  );
}

export default function LocalCandleChart({ coin, className = '', showEma = true }) {
  const [tf, setTf] = useState('4h');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [hover, setHover] = useState(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    getJson(
      `/api/indicators?coinId=${encodeURIComponent(coin.id)}&symbol=${encodeURIComponent(
        coin.symbol || ''
      )}&tf=${tf}&limit=240`
    )
      .then((d) => {
        if (!alive) return;
        setData(d);
        setLoading(false);
      })
      .catch((e) => {
        if (!alive) return;
        setError(e.message);
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [coin.id, coin.symbol, tf]);

  const geo = useMemo(() => {
    const candles = data?.candles || [];
    if (candles.length < 2) return null;
    const view = candles.slice(-120);
    const highs = view.map((c) => c.high);
    const lows = view.map((c) => c.low);
    const max = Math.max(...highs);
    const min = Math.min(...lows);
    const pad = (max - min) * 0.06 || 1;
    const top = max + pad;
    const bottom = min - pad;
    const range = top - bottom || 1;
    const W = 1000;
    const H = 380;
    const slot = W / view.length;
    const bodyW = Math.max(1.2, slot * 0.62);
    const y = (p) => ((top - p) / range) * H;

    const vols = view.map((c) => (Number.isFinite(c.volume) ? c.volume : 0));
    const maxVol = Math.max(...vols, 1);

    return {
      view,
      W,
      H,
      slot,
      bodyW,
      y,
      top,
      bottom,
      maxVol,
      last: view[view.length - 1],
      first: view[0],
    };
  }, [data]);

  const ind = data?.indicators;

  return (
    <div className={className}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {TIMEFRAMES.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTf(t.id)}
              aria-pressed={tf === t.id}
              className={`${tf === t.id ? 'neu-toggle-on' : 'neu-toggle'} focus-ring px-2.5 py-1 text-xs font-medium`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
          <Icon name="info" className="h-3 w-3" />
          <span>
            No TradingView pair for {coin.symbol} — drawn from {data?.source || 'exchange'} candles
          </span>
        </div>
      </div>

      <div className="neu-inset relative overflow-hidden p-2">
        {loading ? (
          <div className="flex h-[380px] items-center justify-center">
            <Spinner className="h-5 w-5 text-muted-foreground" />
          </div>
        ) : error ? (
          <div className="flex h-[380px] items-center justify-center text-xs text-destructive">{error}</div>
        ) : !geo ? (
          <div className="flex h-[380px] items-center justify-center text-xs text-muted-foreground">
            Not enough candles to draw a chart.
          </div>
        ) : (
          <>
            <svg
              viewBox={`0 0 ${geo.W} ${geo.H}`}
              preserveAspectRatio="none"
              className="h-[380px] w-full"
              onMouseLeave={() => setHover(null)}
              onMouseMove={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const x = ((e.clientX - rect.left) / rect.width) * geo.W;
                const idx = Math.min(geo.view.length - 1, Math.max(0, Math.floor(x / geo.slot)));
                setHover(geo.view[idx]);
              }}
              role="img"
              aria-label={`${coin.symbol} candlestick chart`}
            >
              {/* horizontal grid + price labels */}
              {[0, 0.25, 0.5, 0.75, 1].map((f) => {
                const price = geo.top - (geo.top - geo.bottom) * f;
                const yy = f * geo.H;
                return (
                  <g key={f}>
                    <line x1="0" x2={geo.W} y1={yy} y2={yy} stroke={CHART.grid} strokeWidth="1" strokeDasharray="4 6" />
                    <text x="6" y={yy - 4} fill={CHART.axis} fontSize="14" fontFamily="monospace">
                      {money(price, { currency: false })}
                    </text>
                  </g>
                );
              })}

              {/* volume histogram along the bottom */}
              {geo.view.map((c, i) => {
                const v = Number.isFinite(c.volume) ? c.volume : 0;
                const h = (v / geo.maxVol) * (geo.H * 0.16);
                const up = c.close >= c.open;
                return (
                  <rect
                    key={`v${c.time}`}
                    x={i * geo.slot + (geo.slot - geo.bodyW) / 2}
                    y={geo.H - h}
                    width={geo.bodyW}
                    height={h}
                    fill={up ? CHART.up : CHART.down}
                    opacity="0.18"
                  />
                );
              })}

              {/* candles */}
              {geo.view.map((c, i) => {
                const up = c.close >= c.open;
                const colour = up ? CHART.up : CHART.down;
                const cx = i * geo.slot + geo.slot / 2;
                const bodyTop = geo.y(Math.max(c.open, c.close));
                const bodyBottom = geo.y(Math.min(c.open, c.close));
                return (
                  <g key={c.time}>
                    <line x1={cx} x2={cx} y1={geo.y(c.high)} y2={geo.y(c.low)} stroke={colour} strokeWidth="1.5" />
                    <rect
                      x={cx - geo.bodyW / 2}
                      y={bodyTop}
                      width={geo.bodyW}
                      height={Math.max(1.5, bodyBottom - bodyTop)}
                      fill={colour}
                    />
                  </g>
                );
              })}

              {/* last price line */}
              <line
                x1="0"
                x2={geo.W}
                y1={geo.y(geo.last.close)}
                y2={geo.y(geo.last.close)}
                stroke={CHART.series[0]}
                strokeWidth="1.2"
                strokeDasharray="6 4"
              />

              {hover ? (
                <line
                  x1={geo.view.indexOf(hover) * geo.slot + geo.slot / 2}
                  x2={geo.view.indexOf(hover) * geo.slot + geo.slot / 2}
                  y1="0"
                  y2={geo.H}
                  stroke={CHART.wick}
                  strokeWidth="1"
                  strokeDasharray="3 3"
                />
              ) : null}
            </svg>

            <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span className="text-muted-foreground">
                {new Date(geo.first.time).toISOString().slice(0, 10)} →{' '}
                {new Date(geo.last.time).toISOString().slice(0, 10)} · {data.bars} bars
              </span>
              {hover ? (
                <span className="stat-value text-muted-foreground">
                  {new Date(hover.time).toISOString().slice(0, 16).replace('T', ' ')} O {money(hover.open, { currency: false })} H{' '}
                  {money(hover.high, { currency: false })} L {money(hover.low, { currency: false })} C{' '}
                  <span className={hover.close >= hover.open ? 'text-gain' : 'text-loss'}>
                    {money(hover.close, { currency: false })}
                  </span>
                </span>
              ) : (
                <span className="stat-value text-primary-soft">last {money(geo.last.close)}</span>
              )}
            </div>
          </>
        )}
      </div>

      {showEma && ind ? (
        <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
          <span className="neu-pill text-muted-foreground">
            EMA20 <span className="stat-value text-foreground">{money(ind.ema.ema20, { currency: false })}</span>
          </span>

          <Indicator
            label="EMA50"
            value={ind.ema.ema50}
            detail={data?.quality?.unavailable_detail?.ema50}
          />
          <Indicator
            label="EMA200"
            value={ind.ema.ema200}
            detail={data?.quality?.unavailable_detail?.ema200}
          />
          <span className="neu-pill text-muted-foreground">
            RSI14 <span className="stat-value text-foreground">{ind.rsi14.current ?? 'n/a'}</span>
          </span>
          <span className="neu-pill text-muted-foreground">
            ATR14 <span className="stat-value text-foreground">{ind.atr14.percent_of_price ?? 'n/a'}%</span>
          </span>
        </div>
      ) : null}
    </div>
  );
}
