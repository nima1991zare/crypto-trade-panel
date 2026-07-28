# 12 — MONEY MANAGEMENT: BUDGET, SLEEVES AND RISK TIERS

`05-risk-and-position-sizing.md` covers the mechanics of a single trade. This file covers the layer above
it: how much capital exists, how it is divided between long-term investing, spot swings and leveraged
trades, and how big each trade may be at a **low** or **mid** risk setting.

Constants in `00-master-playbook.md` still bind. Where this file gives a tier value, it is a *tightening*
of 00, never a loosening.

---

## 1. Definitions — get these right or everything downstream is wrong

| Term | Meaning |
| --- | --- |
| **Net worth** | Everything you own. Never used in any calculation here. |
| **Trading budget (B)** | The stablecoin balance you have deliberately set aside to trade. In this panel it is your USDT holding. Money you could lose entirely without changing how you live. |
| **Deployed capital** | Budget currently sitting in open positions. |
| **Free budget** | B − deployed. What is available for the next trade. |
| **Risk amount (R)** | The cash you lose if a trade hits its stop. **Not** the position size. |
| **Portfolio heat** | The sum of R across all open positions — the loss if every open stop is hit at once. |
| **Notional** | Position size × price. On leverage this exceeds the margin posted. |

**The single most common beginner error** is treating position size as risk. A $1,000 position with a 5%
stop risks $50, not $1,000. Every number below is built from R, not from position size.

---

## 2. The three sleeves

Different horizons need different money. Splitting the budget stops a leveraged mistake from consuming
the capital reserved for patient positions.

| Sleeve | Horizon | Instruments | Panel surface |
| --- | --- | --- | --- |
| **Investment** | 1 month to years | Spot only, no leverage | Investment page, setup F1 |
| **Spot swing** | Days to weeks | Spot buy/sell | Buy/Sell panel, setups A1/A2/B1/C1 |
| **Leverage** | Hours to days | Perpetual futures | Long/Short panel, same setups + E1 |

### Allocation by tier

| Sleeve | Low risk | Mid risk |
| --- | --- | --- |
| Investment (spot) | 70% of B | 50% of B |
| Spot swing | 25% of B | 30% of B |
| Leverage (margin posted) | 5% of B | 20% of B |
| Cash buffer kept free | ≥ 15% of B at all times | ≥ 10% of B |

The leverage sleeve is the *margin*, not the notional. At ×5 a 20% sleeve controls up to 100% of B in
notional — which is exactly why the sleeve is small and the leverage cap is low.

---

## 3. Risk tiers

| Parameter | **Low** | **Mid** | Hard ceiling (00) |
| --- | --- | --- | --- |
| Risk per trade | 0.5% of B | 1.0% of B | 2.0% |
| Max portfolio heat | 1.5% of B | 3.0% of B | — |
| Max concurrent positions | 2 | 3 | 3 |
| Max per correlation bucket | 1 | 2 | 2 |
| Max leverage | ×3 | ×5 | ×10 |
| Min reward:risk at TP1 | 2.5 : 1 | 2.0 : 1 | 2.0 : 1 |
| Daily stop | −1.5R | −3R | −3R |
| Weekly stop | −3R | −6R | −6R |

**Choosing a tier honestly:**
- **Low** if your live sample is under 30 trades, or your measured expectancy is unproven, or a 15%
  drawdown would change your behaviour.
- **Mid** only once the journal shows a positive expectancy over 30+ closed trades *and* you have followed
  the plan on at least 90% of them.
- There is no "high" tier in this document. Above 2% per trade the arithmetic of ruin (§6) turns against
  you faster than any edge can compensate.

---

## 4. Fixed-fractional sizing — the core formula

```
R          = B × risk%                      (cash at risk)
stop%      = |entry − stop| ÷ entry
notional   = R ÷ stop%                      (position size in quote currency)
units      = notional ÷ entry
margin     = notional ÷ leverage            (leveraged trades only)
```

### Worked example — B = 10,000 USDT, mid tier (1%)

| Stop distance | R (risk) | Notional | Margin at ×5 | Notes |
| --- | --- | --- | --- | --- |
| 2% | 100 | 5,000 | 1,000 | Tight stop, large notional — needs a liquid pair |
| 4% | 100 | 2,500 | 500 | Typical 4H swing |
| 6% | 100 | 1,667 | 333 | Typical daily swing |
| 10% | 100 | 1,000 | 200 | Wide stop, small notional |

Notice the risk is **always 100**. The stop distance changes the position size, never the risk. This is the
entire discipline in one table.

### Sleeve caps still apply
If the notional exceeds the sleeve's allocation, the sleeve wins: reduce the position. A 2% stop at mid tier
wants 5,000 notional, but a 30% spot-swing sleeve of a 10,000 budget only permits 3,000 — so size 3,000 and
accept the smaller risk, or skip the trade.

---

## 5. Kelly, and why you should not use full Kelly

The Kelly criterion gives the bet fraction that maximises long-run geometric growth:

```
f = p/l − q/g
```
where `p` = win probability, `q = 1 − p`, `g` = fractional gain on a win, `l` = fractional loss on a loss.
Expressed in R-multiples (loss = 1R), this simplifies to:

```
f = p − q / (avg win in R)
```

**Example** using measured numbers from a backtest: win rate 30%, average win 3.0R, average loss 1.0R.
```
f = 0.30 − 0.70 / 3.0 = 0.30 − 0.233 = 0.067  ->  6.7% of capital per trade
```

That is **six to thirteen times** the risk this document permits, and you should not take it. Reasons,
which are the standard practitioner objections and are documented in the literature:

1. **Kelly assumes the probabilities are known.** They are not. Your win rate is an estimate from a small
   sample, and it changes with market regime. Overestimating `p` by a few points pushes you past optimal,
   where growth *falls* and ruin risk climbs.
2. **Full-Kelly drawdowns are brutal** — routinely 50%+ — and almost nobody executes a plan through that.
3. **Betting more than Kelly always increases the risk of ruin**, with no growth benefit.
4. Crypto has fat tails and gaps; the Kelly maths assumes your loss is capped at the stop, which a gap or a
   liquidation cascade can violate.

**Practical rule:** treat **quarter-Kelly as an upper bound**, not a target.
```
quarter-Kelly = 0.067 / 4 = 1.7%  ->  the mid tier's 1% sits safely below it
```
If your fractional-Kelly bound comes out *below* your tier's risk per trade, that is a signal to size down:
the measured edge does not support the tier.

---

## 6. Risk of ruin and drawdown arithmetic

Losing streaks are longer than intuition suggests. With a 35% win rate, a run of 8 losses happens roughly
every 60 trades. What that costs depends entirely on risk per trade:

| Risk per trade | 8 straight losses | 15 straight losses | Recovery needed after 8 |
| --- | --- | --- | --- |
| 0.5% (low) | −3.9% | −7.2% | +4.1% |
| 1% (mid) | −7.7% | −14.0% | +8.3% |
| 2% (ceiling) | −14.9% | −26.1% | +17.5% |
| 5% | −33.7% | −53.7% | +50.8% |
| 10% | −57.0% | −79.4% | +132.6% |

Two things to internalise:

1. **Losses compound against you asymmetrically.** A 50% drawdown needs a 100% gain to recover. At 10% risk
   per trade you are one normal losing streak away from needing to double your money.
2. **Survival is the constraint, not growth.** An edge you cannot survive is worth zero.

The panel's Money page runs a Monte-Carlo simulation of your actual measured win rate and R-distribution to
estimate the probability of hitting a given drawdown. Treat any setting with more than a 5% chance of a 20%
drawdown as too aggressive.

---

## 7. Portfolio heat — the limit people forget

Risk per trade controls one position. Heat controls the correlated sum.

```
heat = Σ R across all open positions   (as % of B)
```

Three simultaneous 1% trades in BTC, ETH and SOL is **not** 1% risk — those assets fall together, so it
behaves like a single 3% trade. Hence:

- Low tier: heat ≤ 1.5% of B, max 1 position per correlation bucket.
- Mid tier: heat ≤ 3.0% of B, max 2 per bucket.
- Buckets are defined in `05-risk-and-position-sizing.md` §4, and majors + large-cap L1s count as one.

Before opening anything, compute heat *including* the new position. If it exceeds the tier cap, either size
down or wait for an existing position to reach break-even (a position with its stop at break-even carries
zero heat and no longer counts).

---

## 8. Drawdown de-risking ladder

Cut size mechanically as equity falls, and only restore it after recovery. This converts a spiral into a
controlled retreat.

| Drawdown from peak | Action |
| --- | --- |
| 0–5% | Normal tier settings |
| 5–10% | Risk per trade × 0.75, A1/A2 setups only |
| 10–15% | Risk per trade × 0.5, drop the leverage sleeve entirely |
| 15–20% | Risk per trade × 0.25, spot only, one position at a time |
| > 20% | Stop. Full review against `10-review-metrics.md` before the next trade |

Restore one step only after recovering half the distance back to the previous peak.

---

## 9. Sleeve-specific rules

### Investment (spot, F1)
- Build positions in **three tranches**, not one: 40% at the level, 30% on confirmation, 30% on a deeper
  retest. If the third never comes, you still own the position.
- Position sizing here is about staying power, not stops: no single investment position above **25% of the
  investment sleeve**, and never more than 40% of the sleeve in one correlation bucket.
- Size so that a 50% drawdown in that asset would not force a sale. If it would, the position is too big.
- Rebalance only when a position exceeds 1.5× its target weight, and only into cash or an underweight
  sleeve.

### Spot swing (Buy/Sell panel)
- Standard fixed-fractional sizing from §4, stop from `05-risk` §1.
- No leverage means no liquidation risk, so the only constraint is the sleeve allocation and heat.
- Fees matter at this size: below a 2R target the round trip eats too much of the edge (`09-execution`).

### Leverage (Long/Short panel)
- Margin posted must stay inside the leverage sleeve (5% low / 20% mid of B).
- Leverage cap ×3 (low) / ×5 (mid), and it must additionally pass the liquidation test in `05-risk` §3:
  liquidation at least **3× further** from entry than the stop.
- Funding is a real cost on any hold beyond a day — add it to the trade's risk before checking the 2R gate.
- One leveraged position at a time at the low tier; two at mid, and never in the same correlation bucket.

---

## 10. Compounding and withdrawals

- Recompute B **weekly**, not per trade. Sizing off an intra-week equity curve amplifies both streaks.
- Only increase B after a **positive month**; increase risk per trade only after a positive quarter.
- Withdraw profits on a schedule, not on a feeling: taking out 25–50% of each profitable month's gain
  converts paper edge into realised money and caps the size of what a catastrophic error can destroy.
- Never top up the budget after a loss inside the same week. That is the revenge-trading pattern with extra
  steps, and `10-review-metrics.md` §6 asks you to log it if you do.

---

## 11. Pre-trade money checklist

1. What is B right now (free budget, not net worth)?
2. Which sleeve does this trade belong to, and is there room in it?
3. Tier risk per trade → R in cash.
4. Stop distance from the setup → notional and units.
5. Does the notional exceed the sleeve cap? If yes, size down or skip.
6. Current heat + this trade's R ≤ tier heat cap?
7. Correlation bucket count still within the tier limit?
8. Leveraged? Then: margin inside the sleeve, leverage inside the tier cap, and liquidation ≥ 3 stop-widths
   away.
9. Is the fractional-Kelly bound from your measured expectancy above your tier's risk? If not, size down.
10. Any drawdown ladder step currently active (§8)?

Any "no" means reduce size or do not trade. Position sizing is the only part of this system that is fully
under your control, and it is the part that decides whether an edge ever reaches your account.
