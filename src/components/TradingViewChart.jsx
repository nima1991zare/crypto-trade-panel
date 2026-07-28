// ============================================================================
//  Persistent TradingView chart.
//
//  THE PROBLEM THIS SOLVES
//  Every time React re-rendered the chart (price refresh, study toggle,
//  fullscreen, navigating away and back) the widget was destroyed and rebuilt,
//  and every drawing — trend lines, channels, fibs, notes — went with it.
//
//  THE FIX
//  A chart instance is created ONCE per pool key and then lives in a module-level
//  pool attached directly to <body>. It is never re-parented (re-parenting an
//  iframe forces a reload, which also wipes drawings) and never destroyed on
//  unmount. Instead it is positioned over a placeholder <div> and clipped to the
//  visible content area, so it *looks* inline while staying the same live iframe
//  for the whole session. Data refreshes happen inside the widget; React only
//  moves the box around.
//
//  Consequence: study toggles cannot be pushed into the free embed widget without
//  rebuilding it. So they are applied through the widget API when the browser
//  exposes it, and otherwise offered as an explicit "rebuild chart" action with a
//  warning that drawings will be lost. Nothing is ever rebuilt silently.
// ============================================================================

import { useEffect, useRef, useState } from 'react';
import { CHART, PALETTE } from '../lib/theme.js';

const SCRIPT_URL = 'https://s3.tradingview.com/tv.js';
const MAX_INSTANCES = 8;

export const TV_STUDIES = {
  EMA: 'MAExp@tv-basicstudies',
  RSI: 'RSI@tv-basicstudies',
  MACD: 'MACD@tv-basicstudies',
};

let scriptPromise = null;
function loadScript() {
  if (window.TradingView?.widget) return Promise.resolve();
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = SCRIPT_URL;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      scriptPromise = null;
      reject(new Error('Could not load the TradingView library (check your connection).'));
    };
    document.head.appendChild(s);
  });
  return scriptPromise;
}

function poolHost() {
  let host = document.getElementById('tv-chart-pool');
  if (!host) {
    host = document.createElement('div');
    host.id = 'tv-chart-pool';
    document.body.appendChild(host);
  }
  return host;
}

/** pool key -> { box, containerId, widget, studyIds, lastUsed, mounted } */
const POOL = new Map();

function evictIfNeeded() {
  if (POOL.size <= MAX_INSTANCES) return;
  const candidates = [...POOL.entries()]
    .filter(([, v]) => !v.mounted)
    .sort((a, b) => a[1].lastUsed - b[1].lastUsed);
  while (POOL.size > MAX_INSTANCES && candidates.length) {
    const [key, entry] = candidates.shift();
    try {
      entry.widget?.remove?.();
    } catch {
      /* ignore */
    }
    entry.box.remove();
    POOL.delete(key);
  }
}

async function acquire(key, options) {
  const existing = POOL.get(key);
  if (existing) {
    existing.lastUsed = Date.now();
    return existing;
  }

  await loadScript();

  const box = document.createElement('div');
  box.className = 'tv-chart-instance';
  box.style.position = 'fixed';
  box.style.left = '-100000px';
  box.style.top = '0px';
  box.style.width = '800px';
  box.style.height = '520px';
  box.style.visibility = 'hidden';
  box.style.zIndex = '10';
  box.style.borderRadius = '0.5rem';
  box.style.overflow = 'hidden';

  const containerId = `tv-${key.replace(/[^a-zA-Z0-9]/g, '-')}-${Math.random().toString(36).slice(2, 7)}`;
  const inner = document.createElement('div');
  inner.id = containerId;
  inner.style.width = '100%';
  inner.style.height = '100%';
  box.appendChild(inner);
  document.body.appendChild(box);

  const widget = new window.TradingView.widget({
    container_id: containerId,
    autosize: true,
    symbol: options.symbol,
    interval: options.interval,
    timezone: 'Etc/UTC',
    theme: 'dark',
    style: '1',
    locale: 'en',
    toolbar_bg: PALETTE.background,
    backgroundColor: PALETTE.background,
    gridColor: 'rgba(42, 52, 65, 0.45)', // border token at low opacity
    overrides: {
      // Match the hand-drawn NimaChart so switching engines is not a colour jump.
      'mainSeriesProperties.candleStyle.upColor': CHART.up,
      'mainSeriesProperties.candleStyle.downColor': CHART.down,
      'mainSeriesProperties.candleStyle.borderUpColor': CHART.up,
      'mainSeriesProperties.candleStyle.borderDownColor': CHART.down,
      'mainSeriesProperties.candleStyle.wickUpColor': CHART.up,
      'mainSeriesProperties.candleStyle.wickDownColor': CHART.down,
      'paneProperties.background': PALETTE.background,
      'paneProperties.backgroundType': 'solid',
      'paneProperties.vertGridProperties.color': 'rgba(42, 52, 65, 0.35)',
      'paneProperties.horzGridProperties.color': 'rgba(42, 52, 65, 0.35)',
      'scalesProperties.textColor': PALETTE['muted-foreground'],
      'scalesProperties.lineColor': PALETTE.border,
    },
    enable_publishing: false,
    allow_symbol_change: false,
    hide_side_toolbar: false, // the drawing toolbar — trend lines, channels, fibs
    withdateranges: true,
    details: false,
    save_image: true,
    // A stable identity makes TradingView keep the layout for this chart rather
    // than treating every load as a brand-new anonymous session.
    client_id: 'nima.local',
    user_id: 'nima-panel',
    auto_save_delay: 5,
    studies: options.studies || [],
  });

  const entry = { box, containerId, widget, studyIds: {}, lastUsed: Date.now(), mounted: false, options };
  POOL.set(key, entry);
  evictIfNeeded();
  return entry;
}

/** Rebuild an instance from scratch. Only ever called from an explicit user action. */
async function rebuild(key, options) {
  const entry = POOL.get(key);
  if (entry) {
    try {
      entry.widget?.remove?.();
    } catch {
      /* ignore */
    }
    entry.box.remove();
    POOL.delete(key);
  }
  return acquire(key, options);
}

function headerBottom() {
  const header = document.querySelector('header');
  if (!header) return 0;
  const r = header.getBoundingClientRect();
  return Math.max(0, r.bottom);
}

/** Track the placeholder's box, clipped so the chart never bleeds over the header. */
function syncGeometry(box, placeholder, { fullscreen }) {
  const r = placeholder.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) {
    box.style.visibility = 'hidden';
    return;
  }
  box.style.left = `${Math.round(r.left)}px`;
  box.style.top = `${Math.round(r.top)}px`;
  box.style.width = `${Math.round(r.width)}px`;
  box.style.height = `${Math.round(r.height)}px`;
  box.style.zIndex = fullscreen ? '45' : '10';

  const limit = fullscreen ? 0 : headerBottom();
  const clipTop = Math.max(0, limit - r.top);
  const clipBottom = Math.max(0, r.bottom - window.innerHeight);
  box.style.clipPath = `inset(${clipTop}px 0px ${clipBottom}px 0px)`;
  box.style.visibility = clipTop >= r.height ? 'hidden' : 'visible';
  box.style.pointerEvents = 'auto';
}

export default function TradingViewChart({
  symbol,
  interval = '240',
  studies = [],
  poolKey,
  fullscreen = false,
  className = '',
  style,
}) {
  const key = poolKey || `${symbol}@${interval}`;
  const placeholderRef = useRef(null);
  const entryRef = useRef(null);
  const [error, setError] = useState(null);
  const [ready, setReady] = useState(false);
  const [apiControlled, setApiControlled] = useState(null); // null = not probed yet

  // ---- create (once) and keep the live instance parked over the placeholder
  useEffect(() => {
    let cancelled = false;
    let raf = 0;
    let ro = null;

    (async () => {
      try {
        const entry = await acquire(key, { symbol, interval, studies });
        if (cancelled) return;
        entryRef.current = entry;
        entry.mounted = true;
        entry.lastUsed = Date.now();
        setReady(true);

        const tick = () => {
          if (cancelled || !placeholderRef.current) return;
          syncGeometry(entry.box, placeholderRef.current, { fullscreen });
          raf = requestAnimationFrame(tick);
        };
        tick();

        if (typeof ResizeObserver !== 'undefined' && placeholderRef.current) {
          ro = new ResizeObserver(() => {
            if (placeholderRef.current) syncGeometry(entry.box, placeholderRef.current, { fullscreen });
          });
          ro.observe(placeholderRef.current);
        }
      } catch (err) {
        if (!cancelled) setError(err.message || 'Chart failed to load');
      }
    })();

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      ro?.disconnect();
      const entry = entryRef.current;
      if (entry) {
        // Park it, do NOT destroy it: the drawings live inside this iframe.
        entry.mounted = false;
        entry.lastUsed = Date.now();
        entry.box.style.visibility = 'hidden';
        entry.box.style.pointerEvents = 'none';
        entry.box.style.left = '-100000px';
        entry.box.style.clipPath = '';
        poolHost();
      }
    };
    // Keyed only on the pool key + fullscreen: changing studies or refreshing
    // data must never re-run this effect, or the chart would rebuild.
  }, [key, fullscreen]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- try to apply study changes through the widget API (no rebuild)
  useEffect(() => {
    const entry = entryRef.current;
    if (!entry || !ready) return undefined;
    let cancelled = false;

    const apply = async () => {
      let chart;
      try {
        chart = entry.widget?.activeChart?.();
      } catch {
        chart = null;
      }
      if (!chart || typeof chart.createStudy !== 'function') {
        setApiControlled(false);
        return;
      }
      setApiControlled(true);
      const wanted = new Set(studies);
      try {
        for (const name of Object.keys(entry.studyIds)) {
          if (!wanted.has(name)) {
            chart.removeEntity(entry.studyIds[name]);
            delete entry.studyIds[name];
          }
        }
        for (const name of wanted) {
          if (entry.studyIds[name]) continue;
          const id = await chart.createStudy(TV_STUDIES[name] || name, false, false);
          if (cancelled) return;
          entry.studyIds[name] = id;
        }
      } catch {
        setApiControlled(false);
      }
    };

    if (typeof entry.widget?.onChartReady === 'function') {
      try {
        entry.widget.onChartReady(apply);
      } catch {
        apply();
      }
    } else {
      apply();
    }

    return () => {
      cancelled = true;
    };
  }, [ready, studies.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps

  const rebuildWithStudies = async () => {
    setReady(false);
    const entry = await rebuild(key, { symbol, interval, studies });
    entryRef.current = entry;
    entry.mounted = true;
    setReady(true);
  };

  if (error) {
    return (
      <div
        className={`neu-inset flex items-center justify-center border-destructive/30 p-6 text-sm text-destructive ${className}`}
        style={style}
        role="alert"
      >
        {error}
      </div>
    );
  }

  return (
    <div className={className} style={style}>
      <div ref={placeholderRef} className="neu-inset h-full w-full overflow-hidden">
        {!ready ? (
          <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
            Loading chart…
          </div>
        ) : null}
      </div>
      {apiControlled === false && studies.length ? <RebuildHint onRebuild={rebuildWithStudies} /> : null}
    </div>
  );
}

function RebuildHint({ onRebuild }) {
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;
  return (
    <div className="neu-inset mt-2 flex flex-wrap items-center gap-2 border-secondary/30 p-2 text-[11px] text-secondary">
      <span>
        This chart build cannot add studies without reloading. Add EMA/RSI/MACD from the chart's own
        indicator button to keep your drawings — or reload the chart and lose them.
      </span>
      <button
        type="button"
        onClick={onRebuild}
        className="neu-btn focus-ring px-2 py-0.5 font-medium"
      >
        Reload chart (clears drawings)
      </button>
      <button
        type="button"
        onClick={() => setDismissed(true)}
        className="focus-ring rounded px-1.5 py-0.5 hover:text-foreground"
      >
        Dismiss
      </button>
    </div>
  );
}
