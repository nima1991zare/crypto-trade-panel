# 07 — NEWS, CATALYSTS AND EVENT RISK

News does not create setups. It changes the *probability distribution* of an existing setup, and it decides
whether a trade should be taken at all. Technicals lead; news vetoes.

---

## 1. The event taxonomy

| Class | Examples | Typical price effect | How to trade it |
| --- | --- | --- | --- |
| **Regulatory — enforcement** | Lawsuits, exchange charges, bans, delistings | Sharp down, slow recovery | Do not catch it. Wait for ATR% to normalise (01) |
| **Regulatory — approval** | ETF approvals, licensing, favourable rulings | Sharp up, then "sell the news" | Never buy the spike. Wait for the retest (A2) |
| **Security** | Hacks, bridge exploits, protocol failures | Immediate, asset-specific, often permanent | Exit the asset. Do not average down |
| **Solvency** | Exchange insolvency, stablecoin depeg, lender collapse | Contagion across all assets | Flat everything, wait for confirmation of containment |
| **Flows** | ETF inflows/outflows, treasury purchases, whale moves | Sustained directional drift | Supports trend-following setups (A1) |
| **Supply** | Token unlocks, vesting cliffs, halvings, burns | Predictable, usually priced in early | Know the unlock calendar before holding |
| **Macro** | CPI, FOMC, jobs, DXY, real yields | Correlated risk-on/off across all crypto | Do not hold new leverage into a scheduled release |
| **Narrative** | Sector rotation (AI, memes, RWA, L2s) | Multi-week relative strength | Choose *which* asset within a permitted setup |
| **Noise** | Price recaps, "analyst predicts", generic commentary | None | Ignore entirely |

---

## 2. Blocking events (mandatory `no_trade` overlay)

Do not open a **new leveraged** position when any of these falls inside the expected holding period:

- A scheduled macro release (CPI, FOMC decision, NFP) within the next 12 hours.
- A known token unlock > 2% of circulating supply for that asset within 72 hours.
- An unresolved security incident affecting the asset or its main bridge/chain.
- A stablecoin depeg in progress (USDT/USDC/DAI off peg by > 0.5%).
- An exchange withdrawal halt or insolvency rumour that has not been disproved.
- Any event in the Security or Solvency class in the last 24 hours affecting the asset.

Spot accumulation (F1) may still be permitted during macro events, at reduced size, because it uses a
weekly stop.

---

## 3. How to classify a headline

Judge by **likely short-term price effect**, not by tone or how the journalist framed it:

1. **Is it new information?** A headline restating a known fact is noise. Most "news" is noise.
2. **Is it actionable by large capital?** Institutional flows move price; retail sentiment posts do not.
3. **Was it already priced?** If the asset moved 8% two days before the announcement, the news is the exit
   liquidity, not the entry.
4. **Is it asset-specific or systemic?** Systemic events override every individual setup.
5. **What is the mechanical transmission?** Supply reduction, forced selling, custody flows, leverage
   unwinds — if you cannot name the mechanism, it is probably noise.

### Classification outputs used by this panel
- **bullish** — a trader would expect buying pressure (adoption, inflows, supply shock, favourable ruling).
- **bearish** — selling pressure (hack, enforcement, outflows, unlock, insolvency, harsh regulation).
- **neutral** — commentary, recaps, education, minor product news, genuinely ambiguous.

---

## 4. The "sell the news" pattern

The most repeatable news behaviour in crypto:

1. Anticipation phase: price drifts up for days/weeks into a known date.
2. Event lands as expected.
3. Price dumps within hours, because the anticipation trade unwinds.

**Rules:** never buy a spike on a confirmed-expected event; if already long into it, take profits *before*
the event, not after; if you want the trade, wait for the post-event flush and the A2 retest.

---

## 5. Macro that actually correlates

| Factor | Relationship to crypto | Note |
| --- | --- | --- |
| US real yields | Inverse | Rising real yields compress risk assets |
| DXY (dollar index) | Inverse | Strong dollar = headwind |
| Nasdaq / risk equities | Positive, highest during US hours | Crypto is a high-beta risk asset in stress |
| Liquidity conditions (QE/QT, RRP) | Positive with liquidity | Slow, regime-level, not tradeable intraday |
| Gold | Weak / episodic | Only correlates during monetary-debasement narratives |

Correlations are regime-dependent and break down: during idiosyncratic crypto stress (exchange failure),
crypto decouples and falls alone. Never assume the correlation holds through a crisis.

---

## 6. Sources — quality tiers

| Tier | Sources | Use |
| --- | --- | --- |
| **Primary** | Exchange status pages, protocol governance forums, official filings (SEC/EDGAR), project GitHub, on-chain explorers | Trust; verify anything material here |
| **Reliable secondary** | CoinDesk, Cointelegraph, The Block, Bloomberg/Reuters crypto desks | Fast, occasionally wrong on details |
| **Data platforms** | Coinglass (funding/OI/liquidations), DefiLlama (TVL/flows), Glassnode/CryptoQuant (on-chain), Farside/SoSoValue (ETF flows), TradingView (charts) | Good for confirmation of flow and positioning |
| **Calendars** | ForexFactory / Trading Economics (macro), Token Unlocks / CryptoRank (unlocks) | Check before every leveraged entry |
| **Low trust** | Anonymous X/Twitter accounts, Telegram signal groups, YouTube predictions, unsourced "insider" claims | Never a basis for a trade |

**Verification rule:** a market-moving claim requires a primary source before it changes a position. In
crypto, false rumours are a routine tool for liquidating leveraged traders.

---

## 7. Recurring calendar to check weekly

- **Macro:** CPI, FOMC (dates + minutes), NFP, PCE.
- **Crypto-specific:** major unlock dates for held assets, ETF flow prints (daily, US hours), options expiry
  (last Friday of the month, 08:00 UTC on Deribit) — large expiries pin price toward max-pain strikes.
- **Weekly close:** Sunday 24:00 UTC — the single most important candle close for swing positioning.
