# 01 — MARKET REGIME AND STRUCTURE

Regime first. The same setup that prints money in a trend loses money in a range. Every analysis starts
here, on the bias timeframe (two steps above the trade timeframe).

---

## 1. Regime classification

Classify with measured values, not impressions.

| Regime | Objective test | Tactics | Setups permitted (04) |
| --- | --- | --- | --- |
| **Trending up** | Price > EMA200, EMA20 > EMA50, last two swing highs and lows both higher | Buy pullbacks into value | A1 trend pullback, A2 breakout-retest |
| **Trending down** | Price < EMA200, EMA20 < EMA50, last two swing highs and lows both lower | Sell rallies into value | A1 (inverted), A2 (inverted) |
| **Range** | Price oscillating around a flat EMA200 (EMA200 slope < 0.5% per 20 bars), ≥2 touches of both a high and a low | Fade the edges only | B1 range fade |
| **Volatility squeeze** | Bollinger width ≤ 1.1 × its 40-bar minimum | Wait for expansion | C1 squeeze expansion |
| **Post-capitulation / blow-off** | ATR14% ≥ 2 × its 20-bar average, RSI14 < 25 or > 75 on the bias timeframe | Stand aside until ATR normalises | None until ATR% < 1.5 × average |
| **Unclear** | Tests conflict | None | `no_trade` |

"Unclear" is common and is a legitimate, frequent answer.

### Trend quality
A trend is only tradeable if pullbacks are **orderly**: each corrective leg is smaller than the impulse
that preceded it, and pullbacks hold a definable level (EMA20/50, prior breakout, or the 0.382–0.618 zone).
Deep, violent pullbacks that fully retrace the prior impulse mean the trend is failing — treat as range.

---

## 2. Market structure

### Swing points
- **Swing high**: a bar whose high exceeds the two bars either side. Same, inverted, for swing lows.
- Structure is the sequence of these points. Nothing else is structure.

### The four structural events
| Event | Definition | Meaning |
| --- | --- | --- |
| **BOS** (break of structure) | Close beyond the last swing high/low in the trend direction | Trend continues |
| **CHoCH** (change of character) | Close beyond the last opposing swing after a failure to make a new extreme | Trend may be turning |
| **Liquidity sweep** | Wick through a prior swing point, then close back inside within 1–2 bars | Stops taken, likely reversal from that level |
| **Failed break** | Close beyond a level, then close back inside within 3 bars | The level is stronger than it looked; expect a move to the opposite side |

Only **closes** count for BOS/CHoCH. Wicks count only for sweeps.

### Level quality — grade every level before trading it
| Grade | Criteria |
| --- | --- |
| **A** | Higher-timeframe level, ≥2 prior reactions, aligned with a moving average or a measured retracement, and volume was elevated on the original reaction |
| **B** | Two clean reactions on the trade timeframe, no HTF confluence |
| **C** | One touch, or an intrabar wick only |

Trade only at A and B levels. A C-grade level is not a location.

### Untested vs re-tested
An untested level (first return) is the highest-probability reaction. Each subsequent test weakens it —
by the third test, expect it to break rather than hold.

---

## 3. Multi-timeframe framework

| Role | Timeframe relation | Question it answers |
| --- | --- | --- |
| **Bias** | 2 steps above the trade timeframe | Which direction am I allowed to trade? |
| **Structure** | 1 step above | Which levels matter? |
| **Trade** | The signal timeframe | Where exactly do I enter, stop and target? |

Pairings used by this panel:

| Trade timeframe | Structure | Bias |
| --- | --- | --- |
| 1H | 4H | 1D |
| 4H | 1D | 1W |
| 1W | 1M | 1M |
| 2W | 1M | 1M |
| 1M | 1M (standalone) | 1M |

**Rule:** never enter against the bias timeframe unless the trade timeframe has produced a confirmed CHoCH
*and* a sweep of the prior extreme *and* volume confirmation. That is setup D1 in 04 and it is rare.

---

## 4. Ranges

- Define a range by its **body extremes** (closes), not wick extremes.
- The middle 40% of a range is dead space: no entries there in either direction.
- Range edges are only valid while the range is intact. A close outside the range plus a successful retest
  converts the range into a breakout structure (setup A2).
- Range width must be at least 4 × ATR14 to be worth fading; anything tighter is chop and the fees plus
  slippage eat the edge.

---

## 5. Practical sequence for every analysis

1. Bias timeframe: classify regime, note EMA200 position and slope, mark the last BOS/CHoCH.
2. Structure timeframe: mark the nearest A/B level above and below current price. Note untested levels.
3. Trade timeframe: is price *at* one of those levels? If not — stop, `no_trade`.
4. If at a level: identify the trigger (03), then score the families (02, 08).
5. Compute stop from structure + 0.5 × ATR14, then check the 3 × ATR14 and 2R gates from 00.
