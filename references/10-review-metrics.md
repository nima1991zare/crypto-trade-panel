# 10 — REVIEW METRICS AND JOURNAL DISCIPLINE

You cannot rely on a system you have not measured. This file defines what to record and which numbers
actually tell you whether the panel's signals work.

---

## 1. What to record for every trade

| Field | Why it matters |
| --- | --- |
| Date/time (UTC) and session | Reveals whether your losses cluster in the dead zone or on weekends |
| Asset and correlation bucket | Exposes hidden concentration (05 §4) |
| Setup code (A1, A2, B1, C1, D1, E1, F1) | Lets you kill the setups that lose and scale the ones that win |
| Timeframe and bias timeframe | Shows whether you actually respected the MTF rule |
| Conviction grade (A/B/C) | Should correlate with outcome — if it does not, your grading is broken |
| Families that agreed | Tests whether "3 families" is really enough for you |
| Planned entry / stop / TP1–4 | The plan of record |
| **Actual fill** entry and exit | Execution quality vs plan (09 §6) |
| Leverage and margin mode | Ties outcomes to risk decisions |
| Result in **R** | The only comparable unit |
| **MAE** (max adverse excursion, in R) | How close you came to being stopped before it worked |
| **MFE** (max favourable excursion, in R) | How much you left on the table |
| Exit reason | Target / stop / thesis decay / manual panic |
| Funding + fees paid | The real cost drag (09 §3) |
| One-line note | What you would do differently |

MAE and MFE are the two most under-recorded and most valuable fields. They tell you whether your stops are
too tight and your targets too close — the two most common structural errors.

---

## 2. The metrics that matter

| Metric | Formula | Healthy |
| --- | --- | --- |
| **Expectancy (R/trade)** | (win% × avg win R) − (loss% × avg loss R) | > +0.2R |
| Win rate | wins / closed trades | Irrelevant on its own — read with avg win R |
| Average win / average loss | in R | > 2.0 |
| **Profit factor** | gross wins / gross losses | > 1.5 |
| Max drawdown (R and %) | peak-to-trough | < 10R |
| Longest losing streak | count | Compare against your circuit breakers (05 §5) |
| Plan adherence | trades taken that passed all 13 checks / all trades | > 90% |
| Execution slip | avg (actual entry − planned entry) in R | < 0.1R |
| Cost drag | (fees + funding) / gross profit | < 15% |

**Expectancy is the number.** A 35% win rate with 3R winners beats a 70% win rate with 0.5R winners.

---

## 3. Sample size and honesty about it

| Trades | What you can conclude |
| --- | --- |
| < 20 | Nothing. This is noise |
| 20–50 | Directional hint on gross errors (e.g. one setup clearly failing) |
| 50–100 | Expectancy estimate with wide error bars |
| 100+ | Meaningful per-setup statistics |

Do not change the system based on the last three trades. That is how a working system gets dismantled during
a normal losing cluster. Change it when a setup shows negative expectancy over 30+ instances of that setup.

---

## 4. The weekly review (30 minutes, every weekend)

1. Recompute expectancy, profit factor, max drawdown.
2. Group closed trades by **setup code** — which are positive, which negative?
3. Group by **session** — is the dead zone or the weekend costing you money?
4. Group by **conviction grade** — do A grades actually outperform C grades?
5. Read the MAE column: were stops hit and then the idea worked anyway? (stops too tight, or entries too
   early — usually the latter)
6. Read the MFE column: did winners run far past your exits? (targets too close)
7. Count plan-adherence violations. Every violation gets one sentence of why.
8. Pick **one** change for next week. One. Multiple simultaneous changes make attribution impossible.

---

## 5. Backtest and forward-test standards

Before trusting a new rule with real size:

- **Minimum sample:** 30 instances of the specific setup, across at least two different market regimes
  (a trend and a range).
- **Out-of-sample:** validate on a period you did not use to design the rule.
- **Include costs:** fees, funding and realistic slippage per 09. A rule that is only profitable at zero cost
  is not profitable.
- **No look-ahead:** every decision must be reproducible using only bars that had closed at decision time.
  This is the most common way backtests lie.
- **Forward test:** minimum 20 trades at reduced size (0.25–0.5% risk) before full size.

Honest statement of the current state: this panel does **not** yet run automated backtests, so no hit-rate
claim has been validated on this signal set. Until the journal has 100+ closed trades, treat every signal as
a structured hypothesis with a defined loss — which is exactly what position sizing is for.

---

## 6. Behavioural log (the part nobody keeps)

Record these, because they predict blow-ups better than any indicator:

- Trades taken outside the 13-point checklist, and what triggered the impulse (boredom, FOMO, revenge).
- Times you widened a stop, moved a target closer out of fear, or closed a winner early.
- Positions opened within 30 minutes of a loss.
- Position sizes above plan.

Three or more entries in a week here means the problem is process, not analysis. Reduce size until the count
is zero.
