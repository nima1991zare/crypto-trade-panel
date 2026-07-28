// One place that answers "how much money do I have, where is it, and how much may
// I risk right now" — so the Money page and every signal size trades identically.
//
// Budget is your USDT holding. Everything else is derived from the portfolio in
// the database plus live prices.

import { useEffect, useMemo, useState } from 'react';
import { api, getJson, postJson } from './api.js';
import { usePortfolio } from './portfolio.js';
import { cashBudget, isCash } from './risk.js';
import { TIERS, drawdownLadder, sleeveUsage } from './money.js';
import { useSetting } from './settings.js';
import { useActiveInterval } from './pageActive.js';

export default function useMoneyContext() {
  const [portfolio] = usePortfolio();
  const [tierId] = useSetting('riskTier', 'low');
  const [override] = useSetting('budgetOverride', '');
  const [prices, setPrices] = useState({});
  const [equity, setEquity] = useState(null);

  const ids = [...new Set(portfolio.filter((h) => !isCash(h.symbol)).map((h) => h.coinId))];

  const idsKey = ids.join(',');
  useActiveInterval(
    () => {
      if (!idsKey) return;
      api
        .prices(idsKey.split(','))
        .then((d) => setPrices(d || {}))
        .catch(() => {});
    },
    60000,
    { enabled: Boolean(idsKey) }
  );

  const detected = cashBudget(portfolio);
  const budget = Number(override) > 0 ? Number(override) : detected;

  const usage = useMemo(
    () => sleeveUsage({ holdings: portfolio, prices, budget, tierId }),
    [portfolio, prices, budget, tierId]
  );

  // Record equity so drawdown is measured over time, and read back the peak.
  useEffect(() => {
    if (!budget && !usage.deployed) return;
    let alive = true;
    postJson('/api/equity', { budget, deployed: usage.deployed })
      .then((stats) => alive && setEquity(stats))
      .catch(() => {
        getJson('/api/equity')
          .then((stats) => alive && setEquity(stats))
          .catch(() => {});
      });
    return () => {
      alive = false;
    };
    // one snapshot per mount is enough; the server buckets by hour
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Math.round(budget), Math.round(usage.deployed)]);

  const tier = TIERS[tierId] || TIERS.low;
  const drawdownPercent = equity?.drawdownPercent ?? 0;
  const ladder = drawdownLadder(drawdownPercent);
  const effectiveRisk = Number((tier.riskPerTrade * ladder.multiplier).toFixed(3));

  const positions = portfolio.filter((h) => !isCash(h.symbol));

  return {
    portfolio,
    positions,
    prices,
    budget,
    detectedBudget: detected,
    overridden: Number(override) > 0,
    tierId,
    tier,
    usage,
    equity,
    drawdownPercent,
    ladder,
    effectiveRisk,
    riskUsdt: (budget * effectiveRisk) / 100,
    hasBudget: budget > 0,
  };
}
