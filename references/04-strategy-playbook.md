# 04 — STRATEGY PLAYBOOK (the only permitted setups)

If a trade idea is not one of these seven setups, it is not a trade. Each one specifies regime, location,
trigger, stop, targets and invalidation. Every field must be satisfiable from measured data.

Setup codes are used in `based_on` so every signal is traceable to a rule set.

---

## A1 — Trend pullback (the bread and butter)

| Field | Rule |
| --- | --- |
| Regime | Trending up or down on the bias timeframe (01) |
| Location | Pullback into EMA20/EMA50 **overlapping** a structure level or the 0.382–0.618 zone |
| Trigger | Engulfing bar, pin bar, or inside-bar break in the trend direction (03) |
| Stop | Beyond the pullback swing extreme + 0.5 × ATR14 |
| TP1 | Prior swing extreme in the trend direction |
| TP2 | Measured move of the last impulse projected from the pullback low/high |
| TP3 | Next higher-timeframe level |
| TP4 | Trend extension (1.618 of the impulse) |
| Invalidation | Close beyond the pullback extreme, or loss of EMA50 on a closing basis |
| Best window | 12:00–16:00 UTC |
| Typical quality | Highest hit rate of any setup here. This should be the majority of signals in a trending regime |

**Do not take it if:** the pullback has already retraced > 0.786 of the impulse, or the pullback bars are
larger than the impulse bars (trend is failing → treat as range).

---

## A2 — Breakout retest

| Field | Rule |
| --- | --- |
| Regime | Trending, or a range that has just broken |
| Location | The broken level, revisited from the other side |
| Trigger | Close beyond the level with volume ≥ 1.5 × 20-bar average, **then** a retest that holds with a reclaim candle |
| Stop | Back inside the prior structure by 0.5 × ATR14 |
| TP1 | 1 × the range height (or impulse height) from the breakout point |
| TP2 | Measured move |
| TP3 / TP4 | Next HTF levels |
| Invalidation | Close back inside the broken structure |
| Best window | 12:00–16:00 UTC. **Never** in the 21:00–24:00 dead zone or on weekends |

**Never chase the breakout bar itself.** No retest, no entry. Breakouts without volume confirmation are the
single most common way to lose money in crypto.

---

## B1 — Range fade

| Field | Rule |
| --- | --- |
| Regime | Range confirmed (01): flat EMA200, ≥2 touches each side, width ≥ 4 × ATR14 |
| Location | Outer 30% of the range only. Never the middle 40% |
| Trigger | Rejection candle at the edge (pin/engulfing), ideally after a wick sweep of the edge |
| Stop | Beyond the range extreme + 0.5 × ATR14 |
| TP1 | Range mid-line |
| TP2 | Opposite edge (take most of the position here) |
| TP3/TP4 | Only if the range breaks in your favour — otherwise TP2 is the exit |
| Invalidation | Two consecutive closes outside the range |
| Notes | Fees and funding matter here because the moves are smaller — check 09 before taking a sub-2R range trade |

---

## C1 — Squeeze expansion

| Field | Rule |
| --- | --- |
| Regime | Bollinger width ≤ 1.1 × its 40-bar minimum |
| Location | Anywhere, but the expansion must break a definable level |
| Trigger | First decisive close outside the Bollinger band **with** volume ≥ 1.5 × average |
| Entry | On the retest of the broken level, not the expansion bar |
| Stop | Back inside the squeeze range + 0.5 × ATR14 |
| TP1 | 1 × the squeeze range height |
| TP2 | 2 × the squeeze range height |
| TP3/TP4 | Next HTF levels |
| Invalidation | Close back inside the squeeze range |
| Notes | Direction is unknowable during the squeeze. Never pre-position. Wait for the expansion |

---

## D1 — Counter-trend reversal (rare, strict)

Permitted only against the bias timeframe when **every** condition is met:

1. Confirmed CHoCH on the trade timeframe (01).
2. A liquidity sweep of the prior extreme (03).
3. Momentum divergence on the trade timeframe or higher (02).
4. Volume confirmation on the reversal bar (≥ 1.5 × average, real volume only).
5. The bias timeframe is at an A-grade level (i.e. the reversal has a reason to exist).

| Field | Rule |
| --- | --- |
| Stop | Beyond the sweep wick + 0.5 × ATR14 |
| TP1 | The most recent opposing swing |
| TP2 | 0.382 retracement of the prior trend leg |
| TP3/TP4 | 0.5 and 0.618 retracements |
| Leverage | Never above X3, regardless of confluence count |
| Invalidation | New extreme in the original trend direction |

If any of the five conditions is missing → `no_trade`. Do not "nearly" take a D1.

---

## E1 — Funding / sentiment squeeze (derivatives only)

| Field | Rule |
| --- | --- |
| Setup | Funding strongly positive (long-heavy) into resistance, or strongly negative (short-heavy) into support (06) |
| Confirmation | Open interest rising while price stalls at the level = crowded positioning |
| Trigger | Sweep + reclaim at the level (03) |
| Direction | Against the crowded side |
| Stop | Beyond the sweep + 0.5 × ATR14 |
| TP1 | The nearest liquidity pocket (prior swing / equal highs-lows on the other side) |
| Leverage | Max X5 — these moves are fast and two-sided |
| Notes | This is a *timing overlay* on A1/B1/D1, not a standalone reason. Sentiment extremes need a level |

---

## F1 — Spot accumulation (no leverage, the Buy/Sell panel)

| Field | Rule |
| --- | --- |
| Regime | Monthly/weekly regime intact (price above the weekly EMA50, or reclaiming it) |
| Location | Weekly demand zone, or 0.5–0.618 retracement of the last major impulse |
| Trigger | Weekly close reclaiming the level, or Fear & Greed ≤ 25 while the weekly structure holds |
| Exit (`limit`) | The nearest major weekly supply level |
| Stop | Weekly close below the demand zone |
| Notes | Horizon is weeks to months. Position size still obeys the 1–2% risk rule using the weekly stop |

---

## G1 — Do nothing

The default. Applies when regime is unclear, price is mid-range, fewer than 3 families agree, the session
filter fails, or required data is missing. Output `no_trade` with one sentence naming the blocker.

**Expected frequency:** on any single asset and timeframe, G1 should be the answer most of the time. A
system that always has an opinion is a system with no filter.

---

## Setup selection matrix

| Regime | Price at a level? | Permitted setups |
| --- | --- | --- |
| Trending | Yes, pullback | A1 |
| Trending | Yes, broken level retest | A2 |
| Trending | No (mid-move) | G1 |
| Range | Yes, outer 30% | B1 |
| Range | No (middle 40%) | G1 |
| Squeeze | Any | C1 (after expansion only) |
| Any | Yes, with 5/5 D1 conditions | D1 |
| Capitulation / blow-off | Any | G1 until ATR normalises |
