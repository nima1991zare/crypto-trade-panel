# 00 — MASTER PLAYBOOK (authoritative constants and hard gates)

This file outranks every other document in this library. If anything anywhere contradicts a number or a
gate defined here, **this file wins**. Every other document explains, expands or applies these rules — it
never redefines them.

This is an operating manual for real capital. The engine's job is to produce a plan precise enough to
execute or to refuse the trade. "Maybe" is not an output.

---

## 1. The five questions every signal must answer

1. **Regime** — what state is the market in on the bias timeframe? (see 01)
2. **Location** — is price at a level that matters, or in the middle of nowhere? (see 01, 03)
3. **Trigger** — what specific event confirms entry? (see 03, 04)
4. **Invalidation** — what price proves the idea wrong, and why that price? (see 05)
5. **Payoff** — where does it go, and is the first target at least 2R away? (see 05)

If any one of the five cannot be answered from measured data, the output is `no_trade`.

---

## 2. Authoritative constants

### Risk
| Constant | Value |
| --- | --- |
| Risk per trade (default) | 1.0% of account equity |
| Risk per trade (absolute maximum) | 2.0% |
| Minimum reward:risk at TP1 | 2.0 : 1 |
| Max concurrent open positions | 3 |
| Max positions in correlated assets | 2 (BTC, ETH and large-cap L1s all count as one correlation bucket) |
| Daily loss circuit breaker | −3R realised in a day → stop trading until the next UTC day |
| Weekly loss circuit breaker | −6R realised in a week → halve risk per trade until a green week |
| Per-asset lockout | 2 consecutive losses on one asset → no more trades on it that day |

### Stops
| Constant | Value |
| --- | --- |
| Stop placement | Beyond the structural invalidation point, padded by **0.5 × ATR14** |
| Stop rejection rule | If the required stop is wider than **3 × ATR14**, the entry is too late — `no_trade` |
| Stop type | Always a resting order at the venue, never a mental stop |
| Break-even move | After TP1 fills, stop moves to entry |

### Position sizing
```
risk amount   = equity × risk%
stop distance = |entry − stop|
position size = risk amount ÷ stop distance      (in units of the base asset)
notional      = position size × entry
margin (lev)  = notional ÷ leverage
```
Leverage never changes the risk amount. It only changes how much margin is posted. See 05 for the
liquidation-distance check, which is mandatory on every leveraged trade.

### Confluence to leverage (derivatives panel)
| Agreeing method families | Verdict | Leverage |
| --- | --- | --- |
| 0–2 | `no_trade` | — |
| 3 | Valid, minimum size | X3 |
| 4 | Standard | X5 |
| 5+ **and** bias timeframe aligned | High conviction | up to X10 (hard cap) |

X10 is the absolute ceiling regardless of conviction. A family counts once — two momentum indicators
agreeing is one factor, not two (family list in 02).

### Take-profit ladder (derivatives panel — exactly four targets)
| Target | Location | Risk carried | Action |
| --- | --- | --- | --- |
| TP1 | Nearest opposing level | 0% | Take partial, stop to break-even |
| TP2 | Measured move / range extreme | 20% | Take partial |
| TP3 | Higher-timeframe level | 30% | Take partial |
| TP4 | Trend extension | ≤50% | Runner |

Spot panel: one exit price only (`limit`). If buying, that is where you sell. If selling, that is where
you buy back. No leverage, no ladder.

### Session filter (all times UTC, see 06 for why)
| Window | Rule |
| --- | --- |
| 12:00–16:00 (London/NY overlap) | Best execution window, normal rules |
| 07:00–12:00 / 16:00–21:00 | Normal rules |
| 21:00–24:00 (dead zone) | Require **one extra** agreeing family; no breakout entries |
| 00:00–07:00 (Asian) | Range tactics preferred; breakouts need a retest |
| Weekend | Require **one extra** agreeing family; halve leverage |
| ±30 min around 00:00 / 08:00 / 16:00 | Funding settlement — do not open a new leveraged entry |

---

## 3. The hard gate

A signal may only be non-`no_trade` when **all** of the following are true:

- [ ] Regime on the bias timeframe is classified, and the trade direction is not against it (unless 04's
      counter-trend reversal setup is fully satisfied).
- [ ] Price is at a defined level: structure, range edge, moving-average confluence, or a measured
      retracement zone. Not mid-range.
- [ ] At least 3 method families agree (02 defines the families).
- [ ] A specific entry trigger exists and is described in checkable terms.
- [ ] The stop sits at a structural invalidation point and passes the 3 × ATR14 test.
- [ ] TP1 is at least 2R away and there is no opposing level between entry and TP1.
- [ ] Session filter satisfied for the current UTC time.
- [ ] No unmeasurable indicator is being relied upon (see 11).
- [ ] No blocking event risk inside the expected holding period (07).

Any unchecked box → `no_trade`, plus one sentence in `warning` naming the box that failed.

---

## 4. What "no_trade" means

`no_trade` is a result, not a failure. The panel's value is as much in filtering out the 70% of the time
when nothing is there as in finding the 30% when something is. A forced signal is worse than silence
because it spends real capital on noise.

---

## 5. Precedence and honesty rules

1. This file > every other reference document > generic market convention.
2. Never state a level, indicator value or pattern that is not measurable in the supplied data.
3. When a required factor cannot be measured, treat it as **absent**, not neutral.
4. Name concrete, checkable evidence in `based_on` — indicator plus value plus timeframe. "Momentum is
   good" is not evidence; "4H RSI14 58 and rising from 44" is.
5. State the invalidation in every reason. A trade idea without an invalidation level is not a trade idea.
6. Signals are probabilistic. The correct posture is a precise plan with a defined loss, not certainty.

---

## 6. Document map

| File | Governs |
| --- | --- |
| 00 | Constants, hard gate, precedence (this file) |
| 01 | Regime classification and market structure |
| 02 | Indicators: settings, meaning, failure modes, family list |
| 03 | Candlesticks and price action, confirmation rules |
| 04 | The strategy playbook — the only setups permitted |
| 05 | Risk, sizing, leverage and liquidation maths |
| 06 | Derivatives: funding, open interest, liquidations, sessions |
| 07 | News, catalysts and event risk |
| 08 | The scorecard and the signal output contract |
| 09 | Execution, order types, slippage, fees |
| 10 | Review metrics — expectancy, R distribution, MAE/MFE |
| 11 | Data limits: what this panel can and cannot measure |
