# 05 — RISK, SIZING, LEVERAGE AND LIQUIDATION

Risk management is the only part of trading fully within your control. The constants live in 00; this file
is how to apply them without making an arithmetic mistake that costs an account.

---

## 1. Sizing, worked

```
equity        = 5,000 USDT
risk%         = 1.0%              -> risk amount = 50 USDT
entry         = 64,200
stop          = 62,900            -> stop distance = 1,300  (2.02% of price)
position size = 50 / 1,300        = 0.03846 BTC
notional      = 0.03846 × 64,200  = 2,469 USDT
leverage X5   -> margin posted    = 2,469 / 5 = 494 USDT
```

The loss at the stop is 50 USDT whether leverage is X1 or X10. **Leverage changes margin, not risk.**
Anyone who sizes by "how much margin do I want to use" is not risk-managing.

---

## 2. R as the unit of account

Everything is measured in R, where 1R = the risk amount.

| Term | Meaning |
| --- | --- |
| +2R | Made twice what was risked |
| −1R | Full stop loss hit |
| −0.3R | Cut early for a partial loss |
| Expectancy | (win rate × average win in R) − (loss rate × average loss in R) |

A system with a 40% hit rate and 3R average winners has an expectancy of +0.6R per trade and is excellent.
A system with an 80% hit rate and 0.25R winners against −1R losers loses money. **Hit rate alone is
meaningless** — this is why 10 tracks R distribution rather than win percentage.

---

## 3. The mandatory liquidation check (leveraged trades only)

An approximate liquidation distance for an isolated-margin position:

```
liquidation move % ≈ (100 / leverage) − maintenance margin %
```

| Leverage | Approx. adverse move to liquidation | Verdict |
| --- | --- | --- |
| X3 | ~33% | Safe for swing stops |
| X5 | ~20% | Fine for most 4H setups |
| X10 | ~10% | Only if the stop is well under 5% away |
| X20 | ~5% | Any normal wick liquidates you |
| X50+ | ~2% | Gambling |

**Hard rule:** the stop must be at least **3 × closer** to entry than the liquidation price. If
`stop distance% > (liquidation move% ÷ 3)`, reduce leverage until it is not. A stop that sits beyond
liquidation means the position has no stop at all.

Two further mechanics that catch people out:
1. **Liquidation triggers on mark price**, not last traded price. A wick on the exchange's chart may not
   reach your liquidation price and you can still be liquidated (or vice versa) because mark price is an
   index-derived value. Leave extra room.
2. **Isolated vs cross margin.** Isolated caps the loss at that position's margin. Cross margin can consume
   the whole balance. Use isolated unless deliberately hedging.

---

## 4. Correlation — the risk people forget

Crypto is one trade most of the time. Three "different" longs in BTC, ETH and SOL is one leveraged beta
position at 3× the intended risk.

| Bucket | Members |
| --- | --- |
| **Majors** | BTC, ETH |
| **Large-cap L1s** | SOL, ADA, AVAX, DOT, NEAR, SUI, APT, TON |
| **L2 / infra** | ARB, OP, MATIC/POL, LINK, INJ |
| **Memes** | DOGE, SHIB, PEPE, WIF, BONK |
| **Exchange tokens** | BNB, OKB, BGB |

Rules (from 00): max 3 open positions, max 2 in one bucket, and majors + large-cap L1s count as a single
bucket for that limit. If BTC is already long, a SOL long is the *same* trade with more beta.

**Beta guide:** large-cap L1s move roughly 1.5–2× BTC's move; memes 2–4×. Size accordingly — the same 1%
risk on a meme requires a much wider stop or a much smaller position.

---

## 5. Circuit breakers

| Trigger | Action |
| --- | --- |
| −3R in a UTC day | Stop trading until the next UTC day |
| −6R in a week | Halve risk per trade until a positive week |
| 2 consecutive losses on one asset | That asset is off-limits for the day |
| 3 consecutive losses overall | Stop, review the last 3 entries against 08's scorecard before trading again |
| Equity down 20% from its peak | Halve risk per trade and trade only A1 setups until recovered |

These exist because losses cluster: the same misread regime produces several bad trades in a row. The
breaker interrupts the cluster, not your judgment.

---

## 6. Scaling rules

**In:** only one add per position, only after TP1 has filled and the stop is at break-even, only at a new
A-grade level, and the combined risk must still be ≤ the original 1R. Never average into a loser.

**Out:** the four-target ladder in 00. Deviations permitted only in two cases:
1. Momentum is expanding into TP4 (histogram growing, volume rising) — hold the runner longer with a
   trailing stop at the last swing.
2. Momentum decays before TP1 (histogram contracting for 3 bars, volume drying) — close at market. Do not
   wait for the stop; the reason for the trade has already gone.

---

## 7. Fees and funding as risk

At 1% risk per trade, a 2R target is 2% of equity. Round-trip taker fees of ~0.1% plus 8-hourly funding of
0.01–0.05% will consume 5–15% of that edge on a multi-day hold. Therefore:

- Sub-2R setups are rejected partly *because* of costs (00's 2R minimum already accounts for this).
- On holds longer than 24h, add expected funding cost to the trade's risk and re-check the 2R gate (06).
- Prefer limit (maker) entries wherever the setup allows a resting order (09).

---

## 8. Pre-trade checklist (run every time, in order)

1. Regime classified? (01)
2. Price at an A/B level? (01)
3. Setup identified from 04?
4. ≥3 families agreeing? (02, 08)
5. Trigger present on a **closed** bar? (03)
6. Stop at structural invalidation + 0.5 × ATR14, and ≤ 3 × ATR14 total?
7. TP1 ≥ 2R with no opposing level in the way?
8. Position size computed from the formula — not from a margin figure?
9. Leverage passes the liquidation-distance check (§3)?
10. Correlation buckets and open-position count still within limits (§4)?
11. Session filter OK for the current UTC hour? (00, 06)
12. No blocking event inside the holding period? (07)
13. Circuit breakers clear? (§5)

Any "no" → `no_trade`.
