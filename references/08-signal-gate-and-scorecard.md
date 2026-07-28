# 08 — THE SCORECARD AND THE OUTPUT CONTRACT

This file turns everything else into a repeatable score and a fixed output shape.

---

## 1. The scorecard

Score each of the 7 families (02) as **agree (+1)**, **neutral (0)** or **oppose (−1)** for the proposed
direction. A family that cannot be measured scores **0 and is recorded as absent** — never assumed neutral
in your favour (11).

| # | Family | Agrees when… |
| --- | --- | --- |
| 1 | Trend | Price and EMA order support the direction on both trade and bias timeframes |
| 2 | Momentum | RSI on the correct side of 50 and moving the right way; MACD state supports it |
| 3 | Volatility | ATR normal (not > 2× average) and Bollinger position/squeeze consistent with the plan |
| 4 | Volume | Real per-candle volume ≥ 1.5 × average on the trigger or breakout bar |
| 5 | Structure | BOS/CHoCH, level grade A/B, untested level, or a clean sweep supports it |
| 6 | Price action | A confirmed closed-bar trigger at the level |
| 7 | Advanced | 0.382–0.618 overlap, measured-move room, or prior period extreme aligns |

### Net score → action

| Agreeing | Opposing | Action |
| --- | --- | --- |
| ≥3 | 0 | Trade permitted, leverage per 00's ladder |
| ≥3 | 1 | Trade permitted only if one of the agreeing families is Structure **and** one is Price action; reduce leverage one step |
| ≥3 | ≥2 | `no_trade` — the tape is fighting itself |
| 2 or fewer | any | `no_trade` |
| Equal agree/oppose | — | `no_trade`, warning explains the conflict |

Structure and Price action are **mandatory members** of any qualifying set of three. A signal built from
Trend + Momentum + Volatility with no level and no trigger is an opinion, not a setup.

---

## 2. Conviction grading

| Grade | Requirements | Position |
| --- | --- | --- |
| **A** | 5+ agree, 0 oppose, bias aligned, A-grade level, peak session | Full 1% risk, leverage per ladder |
| **B** | 4 agree, ≤1 oppose | Full 1% risk, leverage one step below the ladder |
| **C** | 3 agree, ≤1 oppose | Half risk (0.5%), minimum leverage |
| **No trade** | anything less | — |

Never take a C-grade trade during the dead zone, on a weekend, or within 30 minutes of funding.

---

## 3. The output contract

Every analysis returns both panels, always:

### Buy/Sell panel — spot logic
| Field | Rule |
| --- | --- |
| `signal` | `buy`, `sell` or `no_trade` |
| `entry` | Exact price or a tight zone. No leverage assumptions |
| `limit` | The **exit** price: where you sell if buying, or buy back if selling |
| `stop_loss` | Structural invalidation + 0.5 × ATR14 |
| `based_on` | Concrete, checkable evidence: indicator + value + timeframe, level prices, setup code from 04 |
| `reason` | 2–5 sentences: regime, location, trigger, invalidation, payoff |

### Long/Short panel — derivatives logic
| Field | Rule |
| --- | --- |
| `signal` | `long`, `short` or `no_trade` |
| `leverage` | `X3`–`X10` per 00's ladder, or `-` when no_trade. Must pass 05 §3's liquidation check |
| `entry` / `stop_loss` | As above |
| `targets` | Exactly 4, with risk_percent 0 / 20 / 30 / ≤50 and a one-line reason each |
| `based_on` / `reason` | As above |

### Warning field
One sentence, used when: confluence is thin, a data series was missing or shallow, an event risk sits inside
the holding period, the session is poor, or the two panels disagree by design (e.g. spot accumulate while
leverage says no_trade).

---

## 4. Evidence standard for `based_on`

Acceptable:
- `4H EMA50 reclaimed at 63,900 (close 64,180)`
- `RSI14 58 rising from 44 over 3 bars (4H)`
- `Bullish engulfing at 0.618 retracement 63,850, closed above prior bar high`
- `Prior weekly high 71,200 untested since 12 May`
- `Volume 1.9× 20-bar average on breakout bar (real exchange volume)`
- `Setup A1 (trend pullback), bias 1D trending up`

Not acceptable:
- `Momentum looks strong`
- `Market structure is bullish`
- `Indicators align`
- `Whales are accumulating` (unmeasurable here)
- Any number that cannot be traced to the supplied candles or indicators.

---

## 5. Consistency rules between the two panels

- The two panels may legitimately disagree: spot can be `buy` (weeks-long horizon, F1) while leverage is
  `no_trade` (no clean short-term entry). When they disagree, the `warning` must say why.
- They may never contradict on direction. Spot `buy` with leverage `short` on the same timeframe is a
  contradiction — resolve it or return `no_trade` for both.
- The stop on the leverage panel is never wider than the spot stop for the same idea.

---

## 6. Self-audit before returning a signal

1. Can every number I quoted be found in the data I was given?
2. Did I name the setup code from 04?
3. Is the stop at a *structural* point, or did I pick a round number?
4. Is TP1 ≥ 2R, measured, with no opposing level between entry and it?
5. Did I check the session and funding window?
6. Did I count any unmeasurable factor as support?
7. If the answer is no_trade, did I say in one sentence exactly which gate failed?

If any answer is unsatisfactory, downgrade to `no_trade` rather than shipping a weak signal.
