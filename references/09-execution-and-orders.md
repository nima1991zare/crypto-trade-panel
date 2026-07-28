# 09 — EXECUTION, ORDER TYPES, SLIPPAGE AND FEES

A correct analysis executed badly loses money. This file is the mechanical layer between the signal and the
fill.

---

## 1. Order types and when each is correct

| Type | Use for | Never use for |
| --- | --- | --- |
| **Limit (maker)** | Planned entries at a level; range fades; retest entries | Chasing a move that has already left the level |
| **Market (taker)** | Exits when the invalidation has triggered; emergency risk-off | Entries during volatility spikes or thin sessions |
| **Stop-market** | The protective stop — guarantees exit, not price | A stop you cannot afford to have slip |
| **Stop-limit** | Protective stop where slippage control matters more than certainty | Fast markets — it can fail to fill and leave you exposed |
| **Post-only limit** | Fee-sensitive entries; guarantees maker rebate or rejection | Anything time-critical |
| **Reduce-only** | All take-profit and stop orders on leveraged positions | Entries (it will be rejected) |
| **OCO / TP-SL bracket** | Attaching both exits at entry time | Situations where you intend to manage manually |

**Standing rules**
1. Entries are limit orders at the level whenever the setup allows (A1, A2 retest, B1, C1 retest).
2. Exits on invalidation are market orders. Do not negotiate with a broken thesis.
3. Every leveraged position gets a resting stop at the exchange **at the moment of entry** — not later.
4. Take-profits are reduce-only limit orders placed at entry time, per 00's ladder.

---

## 2. Slippage control

| Condition | Expected slippage | Mitigation |
| --- | --- | --- |
| Peak session, major pair, limit entry | ~0 | Maker order |
| Peak session, market order, major | 0.01–0.05% | Acceptable |
| Dead zone / weekend, market order | 0.05–0.3% | Avoid; use limits |
| During a liquidation cascade | 0.5–3%+ | Do not trade the first 1–2 bars |
| Low-cap alt, any session | 0.2–2% | Size down; check order-book depth first |

**Depth check before sizing:** if your notional is more than ~1% of the visible depth within 0.5% of price,
split the order or reduce size. On low-caps this is the binding constraint, not your risk maths.

---

## 3. Fees — the real numbers

Typical spot/perp fees at retail tiers:

| Venue type | Maker | Taker |
| --- | --- | --- |
| Major CEX spot | 0.02–0.10% | 0.04–0.10% |
| Major CEX perps | 0.01–0.02% | 0.04–0.06% |

**Round-trip cost of a leveraged trade** = (entry taker + exit taker) × leverage-adjusted notional + funding.
At X5 with 0.05% taker each way, that is 0.5% of *margin* per round trip before funding. On a 2R target with
1% risk, fees plus funding routinely consume 5–15% of the edge (05 §7).

Practical consequences:
- Prefer maker entries. Over a hundred trades, maker-vs-taker is often the difference between a positive and
  a negative system.
- Do not scalp sub-2R setups on a retail fee tier — the maths does not work.
- Include funding in the plan for any hold beyond 24h (06 §1).

---

## 4. Entry mechanics by setup

| Setup | Entry mechanic |
| --- | --- |
| A1 trend pullback | Resting limit inside the EMA/level zone, with the trigger bar as the arming condition |
| A2 breakout retest | Limit at the broken level, after the breakout bar closed with volume |
| B1 range fade | Limit in the outer 30% of the range, never at the exact extreme (leave room for the sweep) |
| C1 squeeze expansion | Limit at the retest of the band break; never market on the expansion bar |
| D1 counter-trend | Market or limit on the reclaim bar's close, small size |
| E1 funding squeeze | Limit at the sweep level, against the crowded side |
| F1 spot accumulation | Scaled limits across the demand zone (three tranches) |

**Never** place a limit exactly on a round number or exactly at a swing extreme — those are where sweeps
target. Offset by ~0.1–0.3 × ATR14 inside the level.

---

## 5. Managing the live position

| Trigger | Action |
| --- | --- |
| TP1 filled | Move stop to break-even, immediately |
| Momentum expanding past TP2 | Trail the stop under the last swing on the trade timeframe |
| Histogram contracting 3 bars + volume drying before TP1 | Close at market — the thesis has decayed |
| Structure breaks against you (close beyond invalidation) | Close at market, do not wait for the stop |
| Funding turns strongly against your side (>0.05% per 8h) | Reduce size or take profit earlier |
| ATR% doubles while in the position | Reduce size — your stop is now much closer in ATR terms |

**Never** widen a stop. Widening a stop converts a planned 1R loss into an unplanned multi-R loss and is the
most common single cause of account destruction.

---

## 6. Exchange hygiene

- Use isolated margin unless deliberately hedging (05 §3).
- Verify the contract type before entry: USDT-perp, coin-margined and quarterly futures behave differently.
- Check the maintenance-margin tier for your position size — larger positions have stricter tiers and closer
  liquidations than the headline leverage suggests.
- Keep funds for open positions on one venue, and know its withdrawal status before sizing up.
- Record the actual fill price, not the intended entry, in the journal (10). The difference is your real
  execution quality.
