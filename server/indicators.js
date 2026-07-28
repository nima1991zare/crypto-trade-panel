// Pure technical-analysis math. No dependencies, no I/O.
// Everything here is deterministic so the AI model receives *computed* numbers
// instead of guessing them from a picture.

/** Round to N significant figures and return a Number (or null). */
function sig(n, digits = 6) {
  if (n === null || n === undefined || !Number.isFinite(n)) return null;
  return Number(Number(n).toPrecision(digits));
}

export function sma(values, period) {
  if (!Array.isArray(values) || values.length < period) return [];
  const out = [];
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    out.push(i >= period - 1 ? sum / period : null);
  }
  return out;
}

export function ema(values, period) {
  if (!Array.isArray(values) || values.length === 0) return [];
  const k = 2 / (period + 1);
  const out = new Array(values.length).fill(null);
  if (values.length < period) return out;
  let seed = 0;
  for (let i = 0; i < period; i++) seed += values[i];
  let prev = seed / period;
  out[period - 1] = prev;
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

export function rsi(values, period = 14) {
  const out = new Array(values.length).fill(null);
  if (values.length <= period) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = values[i] - values[i - 1];
    if (d >= 0) gain += d;
    else loss -= d;
  }
  let avgGain = gain / period;
  let avgLoss = loss / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    avgGain = (avgGain * (period - 1) + (d > 0 ? d : 0)) / period;
    avgLoss = (avgLoss * (period - 1) + (d < 0 ? -d : 0)) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

export function macd(values, fast = 12, slow = 26, signalPeriod = 9) {
  const emaFast = ema(values, fast);
  const emaSlow = ema(values, slow);
  const line = values.map((_, i) =>
    emaFast[i] === null || emaSlow[i] === null ? null : emaFast[i] - emaSlow[i]
  );
  const dense = line.filter((v) => v !== null);
  const signalDense = ema(dense, signalPeriod);
  const offset = line.length - dense.length;
  const signal = new Array(values.length).fill(null);
  for (let i = 0; i < signalDense.length; i++) {
    if (signalDense[i] !== null) signal[i + offset] = signalDense[i];
  }
  const histogram = line.map((v, i) => (v === null || signal[i] === null ? null : v - signal[i]));
  return { line, signal, histogram };
}

export function trueRanges(candles) {
  return candles.map((c, i) => {
    if (i === 0) return c.high - c.low;
    const prev = candles[i - 1].close;
    return Math.max(c.high - c.low, Math.abs(c.high - prev), Math.abs(c.low - prev));
  });
}

export function atr(candles, period = 14) {
  const out = new Array(candles.length).fill(null);
  if (candles.length <= period) return out;
  const trs = trueRanges(candles);
  let sum = 0;
  for (let i = 1; i <= period; i++) sum += trs[i];
  let prevAtr = sum / period;
  out[period] = prevAtr;
  for (let i = period + 1; i < candles.length; i++) {
    prevAtr = (prevAtr * (period - 1) + trs[i]) / period;
    out[i] = prevAtr;
  }
  return out;
}

export function bollinger(values, period = 20, mult = 2) {
  const mid = sma(values, period);
  const upper = new Array(values.length).fill(null);
  const lower = new Array(values.length).fill(null);
  const width = new Array(values.length).fill(null);
  for (let i = period - 1; i < values.length; i++) {
    const m = mid[i];
    if (m === null || m === undefined) continue;
    const slice = values.slice(i - period + 1, i + 1);
    const variance = slice.reduce((a, v) => a + (v - m) ** 2, 0) / period;
    const sd = Math.sqrt(variance);
    upper[i] = m + mult * sd;
    lower[i] = m - mult * sd;
    width[i] = m === 0 ? null : ((upper[i] - lower[i]) / m) * 100;
  }
  return { upper, mid, lower, width };
}

function last(arr) {
  for (let i = arr.length - 1; i >= 0; i--) {
    if (arr[i] !== null && arr[i] !== undefined) return arr[i];
  }
  return null;
}

function at(arr, backFromEnd) {
  const i = arr.length - 1 - backFromEnd;
  return i >= 0 ? arr[i] ?? null : null;
}

function direction(now, before) {
  if (now === null || before === null) return 'unknown';
  const d = now - before;
  if (Math.abs(d) < 1e-12) return 'flat';
  return d > 0 ? 'rising' : 'falling';
}

/**
 * Full indicator snapshot for one timeframe.
 * Returns plain JSON that is safe to embed in a prompt.
 */
export function computeIndicators(candles) {
  if (!Array.isArray(candles) || candles.length < 5) return null;
  const closes = candles.map((c) => c.close);
  const volumes = candles.map((c) => (Number.isFinite(c.volume) ? c.volume : null));
  const price = closes[closes.length - 1];

  const ema20 = last(ema(closes, 20));
  const ema50 = last(ema(closes, 50));
  const ema200 = last(ema(closes, 200));

  const rsiSeries = rsi(closes, 14);
  const rsiNow = last(rsiSeries);
  const rsi3 = at(rsiSeries, 3);

  const m = macd(closes);
  const macdLine = last(m.line);
  const macdSignal = last(m.signal);
  const macdHist = last(m.histogram);
  const macdHistPrev = at(m.histogram, 1);

  const atrNow = last(atr(candles, 14));

  const bb = bollinger(closes, 20, 2);
  const bbUpper = last(bb.upper);
  const bbMid = last(bb.mid);
  const bbLower = last(bb.lower);
  const bbWidth = last(bb.width);
  const widthWindow = bb.width.slice(-40).filter((v) => v !== null);
  const minWidth = widthWindow.length ? Math.min(...widthWindow) : null;
  const squeeze =
    bbWidth !== null && minWidth !== null && bbWidth <= minWidth * 1.1
      ? 'yes — near tightest of last 40 candles'
      : 'no';

  const volsClean = volumes.filter((v) => Number.isFinite(v));
  const volLast = volsClean.length ? volsClean[volsClean.length - 1] : null;
  const vol20 = volsClean.slice(-20);
  const volAvg20 = vol20.length ? vol20.reduce((a, b) => a + b, 0) / vol20.length : null;

  let macdState = 'unknown';
  if (macdLine !== null && macdSignal !== null && macdHist !== null) {
    const side =
      macdLine > macdSignal ? 'line above signal (bullish)' : 'line below signal (bearish)';
    const expanding =
      macdHistPrev === null
        ? 'histogram trend unknown'
        : Math.abs(macdHist) > Math.abs(macdHistPrev)
        ? 'histogram expanding'
        : 'histogram contracting';
    macdState = `${side}, ${expanding}`;
  }

  return {
    price: sig(price),
    ema: {
      ema20: sig(ema20),
      ema50: sig(ema50),
      ema200: sig(ema200),
      price_vs_ema200:
        ema200 === null
          ? 'n/a (not enough history)'
          : price > ema200
          ? 'above — bullish bias'
          : 'below — bearish bias',
      ema20_vs_ema50:
        ema20 === null || ema50 === null
          ? 'n/a'
          : ema20 > ema50
          ? 'ema20 > ema50 — short-term uptrend'
          : 'ema20 < ema50 — short-term downtrend',
    },
    rsi14: {
      current: sig(rsiNow, 4),
      three_candles_ago: sig(rsi3, 4),
      direction: direction(rsiNow, rsi3),
      zone:
        rsiNow === null
          ? 'n/a'
          : rsiNow >= 70
          ? 'overbought (>=70)'
          : rsiNow <= 30
          ? 'oversold (<=30)'
          : rsiNow >= 50
          ? 'bullish half (50-70)'
          : 'bearish half (30-50)',
    },
    macd: {
      line: sig(macdLine),
      signal: sig(macdSignal),
      histogram: sig(macdHist),
      histogram_prev: sig(macdHistPrev),
      state: macdState,
    },
    atr14: {
      value: sig(atrNow),
      percent_of_price: atrNow === null || !price ? null : sig((atrNow / price) * 100, 4),
    },
    bollinger: {
      upper: sig(bbUpper),
      mid: sig(bbMid),
      lower: sig(bbLower),
      width_percent: sig(bbWidth, 4),
      squeeze,
      price_position:
        bbUpper === null
          ? 'n/a'
          : price > bbUpper
          ? 'above upper band'
          : price < bbLower
          ? 'below lower band'
          : price > bbMid
          ? 'upper half'
          : 'lower half',
    },
    volume: {
      last: sig(volLast),
      average20: sig(volAvg20),
      ratio_vs_avg: volLast === null || !volAvg20 ? null : sig(volLast / volAvg20, 3),
      caveat: 'rolling 24h snapshot, not true per-candle volume',
    },
    candles_available: candles.length,
  };
}

function fmt(n) {
  if (!Number.isFinite(n)) return '-';
  const abs = Math.abs(n);
  if (abs >= 1000) return n.toFixed(2);
  if (abs >= 1) return n.toFixed(4);
  return n.toPrecision(6);
}

/**
 * Markdown block injected into the model prompt: the JSON snapshot plus the
 * raw tail of the candle series so the model can read structure/price action.
 */
export function timeframeBlock(label, candles, { candleLines = 60 } = {}) {
  const snapshot = computeIndicators(candles);
  const tail = candles.slice(-candleLines);
  const lines = tail
    .map((c) => {
      const t = new Date(c.time).toISOString().replace('.000Z', 'Z');
      const vol = Number.isFinite(c.volume) ? ` V:${fmt(c.volume)}` : '';
      return `${t} O:${fmt(c.open)} H:${fmt(c.high)} L:${fmt(c.low)} C:${fmt(c.close)}${vol}`;
    })
    .join('\n');

  return `### ${label}

Computed indicators (deterministic, not estimated):
\`\`\`json
${JSON.stringify(snapshot, null, 2)}
\`\`\`

Last ${tail.length} candles (oldest -> newest):
\`\`\`
${lines}
\`\`\`
`;
}
