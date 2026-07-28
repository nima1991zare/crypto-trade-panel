// Header dominance strip: USDT.D, BTC.D, OTHERS.D.
//
// Colour is by *direction of the 24h trend*, not by the level:
//   BTC.D / OTHERS.D  rising -> green, falling -> red
//   USDT.D            rising -> red,   falling -> green
// USDT.D is inverted because a growing stablecoin share means capital is
// sitting in cash rather than in coins, which is the risk-off direction. The
// arrow always points the way the number moved, so the direction stays readable
// even where the colour is flipped.

import { useState } from 'react';
import Icon from './Icons.jsx';
import { api } from '../lib/api.js';
import { useActiveInterval } from '../lib/pageActive.js';

// Anything that renders as "0.00" must read as flat, otherwise a 0.003pp
// rounding artefact gets coloured like a real move.
const FLAT_PP = 0.005;

function trendClass(change, invert) {
  if (change == null || Math.abs(change) < FLAT_PP) return 'text-muted-foreground';
  const rising = change > 0;
  const good = invert ? !rising : rising;
  return good ? 'text-gain' : 'text-loss';
}

function Box({ item }) {
  const { label, title, value, change24h, invert } = item;
  const tone = trendClass(change24h, invert);
  const flat = change24h == null || Math.abs(change24h) < FLAT_PP;
  const rising = (change24h || 0) > 0;

  return (
    <div
      className="neu-inset-sm flex items-center gap-2 px-2.5 py-1.5"
      title={`${title} - ${
        flat ? 'flat over 24h' : `${rising ? 'rising' : 'falling'} ${Math.abs(change24h).toFixed(3)}pp over 24h`
      }${invert ? '. Rising stablecoin dominance is risk-off, so the colours are inverted.' : ''}`}
    >
      <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{label}</span>
      <span className="stat-value text-xs font-semibold text-foreground">{value.toFixed(2)}%</span>
      <span className={`stat-value flex items-center gap-0.5 text-[10px] ${tone}`}>
        {flat ? null : (
          <Icon name={rising ? 'trendUp' : 'trendDown'} className="h-3 w-3" aria-hidden="true" />
        )}
        {change24h == null ? '—' : `${rising && !flat ? '+' : ''}${change24h.toFixed(2)}`}
      </span>
    </div>
  );
}

export default function DominanceBar() {
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);

  // Dominance barely moves minute to minute, and the server caches for 5
  // minutes, so polling harder would only burn CoinGecko quota. This lives in
  // the header, outside any page's PageActiveContext, so it is always "active"
  // and only pauses when the browser tab itself is hidden.
  useActiveInterval(() => {
    api
      .dominance()
      .then((d) => {
        setData(d);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  }, 5 * 60 * 1000);

  if (!data) {
    return failed ? (
      <p className="neu-pill hidden text-[11px] text-muted-foreground lg:inline-flex" title="CoinGecko rate limit">
        dominance unavailable
      </p>
    ) : null;
  }

  return (
    <div className="hidden items-center gap-2 lg:flex">
      {data.items.map((item) => (
        <Box key={item.key} item={item} />
      ))}
    </div>
  );
}
