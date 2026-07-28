# 02 — INDICATORS: SETTINGS, MEANING, FAILURE MODES

Indicators are derived from price. They confirm or deny a thesis that structure and location have already
suggested. They never generate a trade on their own.

---

## 1. The method families (this is the confluence list)

A signal needs at least 3 **different** families to agree (00). Two indicators from the same family count
once.

| # | Family | Members used here |
| --- | --- | --- |
| 1 | **Trend** | EMA20, EMA50, EMA200 — position, order, slope |
| 2 | **Momentum** | RSI14, MACD(12,26,9) |
| 3 | **Volatility** | ATR14, Bollinger Bands(20,2) width and position |
| 4 | **Volume** | Volume vs its 20-bar average |
| 5 | **Structure** | Swing points, BOS/CHoCH, sweeps, level grade (01) |
| 6 | **Price action** | Candlestick triggers at a level (03) |
| 7 | **Advanced** | Fibonacci 0.382–0.618 confluence, measured moves, prior session/period extremes |

---

## 2. Moving averages (family: trend)

**Settings:** EMA 20, 50, 200 on closes.

| Reading | Interpretation |
| --- | --- |
| Price > EMA200 | Bullish regime bias |
| Price < EMA200 | Bearish regime bias |
| EMA20 > EMA50 | Short-term momentum with the trend |
| EMA20/50 crossing | Momentum shift — confirmation only, never a standalone entry |
| Slope of EMA200 < 0.5% per 20 bars | Flat — regime is a range, not a trend |

**Use as levels:** in a trend, EMA20 and EMA50 are dynamic support/resistance. A pullback that touches
EMA20/50 *and* a static structure level is an A-grade location.

**Failure modes**
- Crossovers lag badly in ranges — they will whipsaw you. Ignore crossovers unless the regime is trending.
- EMA200 needs 200 bars. On short-history assets or monthly charts it does not exist. Do not infer it.
- Price "respecting" a moving average is only meaningful with ≥2 prior reactions on the same timeframe.

---

## 3. RSI 14 (family: momentum)

| Zone | Meaning in a trend | Meaning in a range |
| --- | --- | --- |
| > 70 | Strength, not a sell signal — trends stay overbought | Fade zone at range highs |
| 50–70 | Healthy bullish momentum | Upper half, neutral |
| 30–50 | Healthy bearish momentum | Lower half, neutral |
| < 30 | Weakness, not a buy signal | Fade zone at range lows |

**What actually matters**
1. **The 50 line.** In an uptrend, pullbacks that hold above 45–50 confirm trend health. Losing 40 is a
   warning; that is a real signal, unlike an overbought reading.
2. **Direction and slope**, not level. RSI rising from 44 to 58 is bullish momentum. RSI at 58 and falling
   is not.
3. **Divergence** — price makes a new extreme, RSI does not. Only valid when:
   - it forms at an A- or B-grade level, and
   - the divergence is on the trade timeframe or higher, and
   - a candlestick trigger confirms (03).
   Divergence alone is not a trade. Divergences fail constantly in strong trends.

**Failure modes:** in a parabolic move, RSI pins above 80 for many bars. Traders who short "overbought"
there get destroyed. Requires 15 bars minimum to compute.

---

## 4. MACD (12, 26, 9) (family: momentum)

| Reading | Meaning |
| --- | --- |
| Line above signal | Bullish momentum regime |
| Line below signal | Bearish momentum regime |
| Histogram expanding | Momentum accelerating — hold runners |
| Histogram contracting | Momentum decaying — tighten, expect a pullback or stall |
| Both lines above zero | Trend confirmed bullish |
| Zero-line cross | Regime shift, confirmation only |

**Use:** as a *state* filter, not a trigger. "MACD line above signal with histogram expanding" is a valid
momentum family vote. A fresh cross with a contracting histogram is a weak vote — do not count it.

**Failure modes:** lags by design (needs ~35 bars). Useless in tight ranges. Do not read a "cross" that
happens on a single unclosed bar.

---

## 5. ATR 14 (family: volatility)

The most operationally important indicator in the library, because it sizes the stop.

| Use | Rule |
| --- | --- |
| Stop distance | Structural level ± **0.5 × ATR14** (00) |
| Entry viability | Reject if the required stop > **3 × ATR14** (00) |
| Regime health | ATR14% ≥ 2 × its 20-bar average = capitulation/blow-off, stand aside (01) |
| Target realism | TP1 should be reachable within ~1–3 × ATR14 of normal movement, otherwise it is a hope, not a target |
| Comparing assets | Always use ATR as % of price, never absolute |

**Failure mode:** ATR expands *after* the move. A low ATR reading does not promise a calm market — it often
precedes expansion (see squeeze below).

---

## 6. Bollinger Bands (20, 2) (family: volatility)

| Reading | Meaning |
| --- | --- |
| Width ≤ 1.1 × 40-bar minimum | **Squeeze** — energy compressed, direction unknown. Do not predict; wait for the expansion bar |
| Width expanding from a squeeze | Trade the direction of the first decisive close outside the band, with a retest entry |
| Price walking the upper band | Strong trend — do not fade |
| Price outside the band and closing back inside | Exhaustion of that leg |
| Mid-band (SMA20) | Mean-reversion magnet in a range; dynamic support in a trend |

**Failure mode:** "touching the upper band" is not a sell signal. In trends, price rides bands for extended
periods. Band touches only matter in a confirmed range regime.

---

## 7. Volume (family: volume)

| Reading | Meaning |
| --- | --- |
| Breakout bar volume ≥ 1.5 × 20-bar average | Genuine participation — breakout is credible |
| Breakout bar volume < 1.0 × average | Suspect. Expect a failed break (01) |
| Rising price, falling volume | Distribution risk — the move is running out of fuel |
| Climax volume (≥ 3 × average) with a long wick | Capitulation or blow-off. Reversal candidate, never a continuation entry |
| Volume drying up into a level | Absorption. Wait for the trigger bar |

**Critical data note:** volume is only a valid family vote when the candles carry **real per-candle exchange
volume**. When the series comes from an approximated source, volume cannot be counted as a family (11).

---

## 8. Fibonacci and measured moves (family: advanced)

- Retracement zone that matters: **0.382 → 0.618**, with 0.5 as the midpoint. Only draw it on a clean
  impulse leg (a single directional move between two swing points).
- A retracement is only a location when it **overlaps** a structure level or a moving average. Fibonacci
  alone is not a level.
- **Measured move:** project the height of the impulse from the breakout point. This is the standard TP2.
- The 0.786 level is a last-chance zone; beyond it, treat the prior impulse as failed.

---

## 9. What each indicator is worth

| Indicator | Standalone value | Value in confluence |
| --- | --- | --- |
| Structure/level | High | Essential — no level, no trade |
| ATR | High (sizing) | Not directional |
| Volume | Medium | High as confirmation |
| RSI (50-line, divergence at a level) | Low | High |
| MACD state | Low | Medium |
| Bollinger squeeze | Low | High for timing |
| EMA position | Medium (regime) | High |
| Moving-average crossover | Very low | Low |

Anything in the "very low / low" standalone column must never be the primary reason for a trade.
