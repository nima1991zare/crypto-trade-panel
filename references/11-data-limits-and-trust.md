# 11 — DATA LIMITS: WHAT THIS PANEL CAN AND CANNOT MEASURE

You are trading real money on these signals, so you need to know exactly what the engine can see. Anything
outside this list is not evidence, and a signal must never lean on it.

---

## 1. What the engine actually receives

| Input | Source | Quality |
| --- | --- | --- |
| OHLCV candles | Exchange public APIs (KuCoin, Kraken, Coinbase; Binance/Bybit/OKX when reachable), CoinGecko as last resort | Real per-candle traded volume from exchanges. Up to 500 bars on 1h/4h, 400 on 1d, 300 on 1w |
| Computed indicators | Calculated locally from those candles: EMA20/50/200, RSI14, MACD(12,26,9), ATR14, Bollinger(20,2), volume vs 20-bar average | Deterministic — the model is given numbers, it does not estimate them from a picture |
| Spot market snapshot | CoinGecko | Price, 24h change/high/low/volume, market cap rank, ATH |
| Funding + open interest | CoinGecko derivatives (Binance perp preferred) | Single-venue snapshot, not a full aggregate |
| Fear & Greed | alternative.me | Daily value, lagging (06 §6) |
| News headlines | Cointelegraph + CoinDesk RSS, classified by a model | Headlines only — no article bodies |
| Timing context | Computed UTC session/funding/close model | Exact |
| Your reference documents | This library | Authoritative |

## 2. What the engine does NOT have

Do not accept a signal that depends on any of these, because they are not measurable here:

- **Order book depth, bids/asks, or the spread.** No absorption or spoofing reads.
- **Aggregated liquidation heatmaps** or per-venue liquidation levels.
- **On-chain data**: exchange in/outflows, whale wallets, miner behaviour, stablecoin mints, dormant supply.
- **Aggregated open interest** across all venues (only a single-venue snapshot).
- **Options data**: implied volatility, skew, max pain, gamma exposure.
- **ETF flows**, CME basis or institutional positioning.
- **Tick or sub-hourly data.** The finest bar available is 1 hour.
- **Article bodies or primary sources** — the news layer sees headlines only.
- **Sub-second execution reality**: real slippage, partial fills, venue outages.

If a rationale mentions whales, order-book absorption, liquidation clusters or on-chain flows, it is
fabricated. Reject it.

---

## 3. Indicator availability by timeframe (measured, not assumed)

Every analysis is given a DATA PROVENANCE block stating bars, source and which indicators are computable.
Typical availability with the current exchange feeds:

| Timeframe | Bars | EMA20 | EMA50 | EMA200 | RSI/MACD/ATR/BB |
| --- | --- | --- | --- | --- | --- |
| 1H | ~500 | yes | yes | **yes** | yes |
| 4H | ~500 | yes | yes | **yes** | yes |
| 1D | ~400 | yes | yes | **yes** | yes |
| 1W | ~300 | yes | yes | **yes** | yes |
| 2W | ~200 | yes | yes | yes | yes |
| 1M | ~47 (built from daily bars) | yes | **no** | **no** | yes |

**Monthly EMA50/EMA200 do not exist** in this panel, because the deepest daily history available without a
paid key is roughly four years. That is a real limit, not a bug — and no crypto asset has 200 months of
history on most venues anyway.

**Rule:** where the provenance block lists an indicator as NOT AVAILABLE, the engine must say it could not be
measured, and that factor counts as **absent** in the scorecard (08) — never as neutral or supportive.

---

## 4. Known distortions to keep in mind

| Issue | Effect | Mitigation |
| --- | --- | --- |
| Data comes from one venue at a time | Wicks and exact extremes differ slightly between exchanges | Never place stops exactly at a quoted extreme; use the 0.5 × ATR pad |
| Quote currency varies (USDT vs USD) | Small basis differences | Immaterial for structure, relevant for exact levels |
| CoinGecko fallback | Volume is a rolling-24h approximation, history is shallow | Volume family cannot be counted; the provenance block says so |
| Funding/OI from a single perp | May differ from the venue you trade | Treat as directional sentiment, not precise |
| Fear & Greed is 50% volatility/volume | Partially redundant with your own ATR read, and lagging | Context only |
| TradingView chart vs analysis data | The chart embed uses its own feed; the analysis uses exchange candles | Small discrepancies in the last bar are expected |
| Assets not listed on the reachable venues | Fall back to shallow CoinGecko data | Prefer liquid, listed assets (01's liquidity filter) |

---

## 5. Model-specific failure modes

The analysis engine is a language model. Its documented weaknesses here:

1. **Pattern over-reporting.** Asked to find a setup, a model will find one. That is why 00's hard gate and
   08's mandatory Structure + Price-action families exist, and why `no_trade` must be the frequent answer.
2. **Level precision.** Reading exact levels off candle arrays is more reliable than off an image, but the
   last decimal is not sacred — use zones, and always pad stops with ATR.
3. **Recency bias.** The last 20 bars get over-weighted. The provenance block deliberately supplies deep
   history so higher-timeframe structure is visible.
4. **Confident tone ≠ correctness.** Conviction language is not evidence. Only the `based_on` items are.
5. **Image analysis is weaker than data analysis.** A screenshot has no volume, no indicator values and no
   history beyond the visible window. Treat image-based signals as a lower tier than coin analyses.

---

## 6. What "relying on this panel" should mean

A defensible way to use it:

1. The panel proposes; the 13-point checklist (05 §8) decides.
2. Every signal is a hypothesis with a pre-defined loss of 1R. Position sizing is what makes reliance safe —
   not confidence in any single signal.
3. Log every trade (10). After 100 closed trades you will know the real expectancy of each setup, and only
   then is "counting on it" a measured statement rather than a hope.
4. Any signal that cannot survive this document's honesty rules gets skipped. The cost of a skipped trade is
   zero; the cost of a fabricated one is real.
