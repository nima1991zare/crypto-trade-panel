# 06 — DERIVATIVES: FUNDING, OPEN INTEREST, LIQUIDATIONS, SESSIONS

Perpetual futures are the majority of crypto volume, so their mechanics *are* the market's short-term
behaviour. This file is mechanical fact plus how to trade around it.

---

## 1. Funding rate — what it actually is

A perpetual has no expiry, so an exchange uses a periodic cash flow between longs and shorts to tether the
contract to spot. Positive funding: longs pay shorts. Negative: shorts pay longs.

**Settlement times (Binance, Bybit, OKX standard):** every 8 hours at **00:00, 08:00 and 16:00 UTC**.

**How it is computed** (Bybit's published formula, representative of the industry):

```
Funding Rate (F) = clamp[ P + clamp(I − P, 0.05%, −0.05%), upper limit, lower limit ]

I = Interest Rate  = 0.03% / (24 / funding interval hours)   -> 0.01% per 8h interval
P = Average Premium Index, a time-weighted average of the minute-by-minute premium of the
    contract's impact bid/ask over the index price, weighted so that minutes closer to
    settlement count more:
    P = (P₁·1 + P₂·2 + … + P₄₈₀·480) / (1 + 2 + … + 480)
```

Consequences that matter operationally:

1. The **baseline** funding rate in a balanced market is ≈ **+0.01% per 8h** (≈ 0.03%/day, ≈ 11%/year).
   Longs pay a small carry by default. That is normal, not bullish crowding.
2. The rate is **not fixed until settlement** — it is re-computed every minute and weighted toward the final
   minutes, so a late flush can change what you pay.
3. When the rate hits its cap, some venues **switch to hourly settlement** until it normalises. Extreme
   funding therefore compounds much faster than 8-hourly maths suggests.
4. You pay funding on **notional**, not margin. At X10, funding costs 10× what the same margin would suggest.

### Reading funding as sentiment

| Funding (per 8h) | Positioning | Trading implication |
| --- | --- | --- |
| > +0.05% | Heavily long-crowded | Longs are paying to hold. Rallies into resistance are fragile — long-squeeze risk |
| +0.01% to +0.05% | Normal bullish carry | Neutral information |
| −0.01% to +0.01% | Balanced | No edge |
| −0.05% to −0.01% | Mild short-crowding | Support holds tend to squeeze up |
| < −0.05% | Heavily short-crowded | Short-squeeze risk; do not chase shorts into support |

**Rule:** funding is a *lens*, never a reason (00, 02). Its only permitted uses are (a) as the sentiment
input to setup E1, (b) as a cost in the 2R check, and (c) as a reason to reduce leverage.

### Funding cost in the trade plan
```
expected funding cost % = |rate| × (expected holding hours / 8) × leverage_notional_multiple
```
On any hold expected to last beyond 24h, subtract this from the reward side before applying 00's 2R gate.

---

## 2. Open interest (OI)

OI is the total notional of open contracts. Combined with price it tells you *who* is in control.

| Price | OI | Interpretation |
| --- | --- | --- |
| Up | Up | New longs entering — genuine trend, healthiest continuation signal |
| Up | Down | Short covering — a squeeze, not accumulation. Fades often |
| Down | Up | New shorts entering — genuine downtrend |
| Down | Down | Long liquidation / capitulation — often exhaustion, watch for reversal |
| Flat at a level | Up sharply | Crowded positioning building at a level → setup E1 |

**Rule:** rising OI into a level with extreme funding is the single best early warning of a violent move in
the *opposite* direction to the crowd.

---

## 3. Liquidations and mark price

- Liquidations are forced market orders. They create the fast, one-directional candles with long wicks.
- **Liquidation and stop triggers use mark price**, an index-derived value, not the last traded price on
  your exchange. A wick on your chart may not equal the mark price path — this is why positions are
  sometimes liquidated when the visible candle "did not touch" the level. Leave margin for it (05 §3).
- Liquidation cascades cluster where stops cluster: beyond obvious swing points and round numbers. Expect
  wicks to those places, and place stops *beyond* them, never exactly on them.
- After a large cascade: ATR expands, spreads widen, and the first 1–2 bars are untradeable. Wait for ATR%
  to fall back under 1.5× its average (01) before re-engaging.

---

## 4. Sessions and liquidity (all times UTC)

Crypto trades 24/7, but liquidity is not uniform. Thin liquidity means wider spreads, more slippage and a
much higher rate of false breakouts.

| Window | Character | Tactics |
| --- | --- | --- |
| 00:00–07:00 Asian | Ranges, mean reversion, moderate liquidity | B1 range fades; breakouts need a retest |
| 07:00–12:00 London | Real trend initiation, expanding volatility | A1, A2 |
| **12:00–16:00 London/NY overlap** | **Deepest liquidity of the day, cleanest follow-through** | Best window for every setup |
| 16:00–21:00 New York | Continuation or reversal of the London move | A1, A2 |
| 21:00–24:00 Dead zone | Thin books, wicks, fake moves | No breakout entries; +1 extra family required (00) |
| Weekend | Thinnest of all; CME futures closed | +1 extra family, halve leverage. Gaps can open Monday |

Additional timing rules:

- **±30 minutes around 00:00 / 08:00 / 16:00 UTC** — funding settlement. Expect a liquidity flush. Do not
  open a new leveraged position in that window (00).
- **Within 60 minutes of the daily close (24:00 UTC)** — the daily candle's shape can still change
  completely. Do not commit to a daily-candle-based read until it has closed.
- **Weekly close (Sunday 24:00 UTC)** — weekly signals are unconfirmed until it prints.
- **Monday open** — weekend ranges frequently get swept in the first London session of the week.

---

## 5. Basis and term structure (context only)

- **Contango** (futures above spot): normal in bull phases; extreme contango signals leverage build-up.
- **Backwardation** (futures below spot): stress or capitulation; historically clusters near local bottoms.
- Sustained negative basis with negative funding while price holds a weekly level is one of the more
  reliable higher-timeframe long contexts in crypto — but it still requires a level and a trigger.

---

## 6. Fear & Greed index — what it measures

Published by alternative.me and used by this panel. Its composition (per their documentation):

| Component | Weight | What it actually measures |
| --- | --- | --- |
| Volatility | 25% | Current volatility and max drawdown vs the 30/90-day averages |
| Market momentum / volume | 25% | Current volume and momentum vs the 30/90-day averages |
| Social media | 15% | Twitter interaction rates on coin hashtags |
| Surveys | 15% | Currently paused |
| BTC dominance | 10% | Rising dominance read as fear (rotation out of alts) |
| Google Trends | 10% | Search-volume changes for Bitcoin queries |

Practical reading:

| Value | Label | Use |
| --- | --- | --- |
| 0–24 | Extreme fear | Favours F1 spot accumulation *if* the weekly structure holds. Not a signal alone |
| 25–45 | Fear | Mildly supportive for longs in an intact uptrend |
| 46–55 | Neutral | No information |
| 56–75 | Greed | Tighten targets, reduce leverage one step |
| 76–100 | Extreme greed | Take profits earlier; do not open new leveraged longs on momentum alone |

**Important caveat:** it is a Bitcoin-centric, largely *volatility-and-volume* index — two of its
components (50% of the weight) are mechanically derived from what price has already done. It is therefore
lagging and partially redundant with your own volatility reading. Never let it override structure.
