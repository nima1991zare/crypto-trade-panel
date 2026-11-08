import Icon from './Icons.jsx';
import PositionCalculator from './PositionCalculator.jsx';
import InvestmentPlan from './InvestmentPlan.jsx';

const SIGNAL_STYLE = {
  buy: 'text-gain border-gain/35',
  long: 'text-gain border-gain/35',
  sell: 'text-loss border-loss/35',
  short: 'text-loss border-loss/35',
  no_trade: 'text-muted-foreground border-border',
};

function signalLabel(s) {
  return String(s || 'no_trade').replace('_', ' ').toUpperCase();
}

const RISK_STYLE = {
  low: 'text-gain border-gain/35',
  medium: 'text-secondary border-secondary/35',
  high: 'text-loss border-loss/35',
};

/** Risk grade + honest confidence — this replaces the old blanket "NO TRADE". */
function RiskBadge({ risk, confidence }) {
  const grade = String(risk || '').toLowerCase();
  const conf = Number(confidence);
  if (!RISK_STYLE[grade] && !Number.isFinite(conf)) return null;
  return (
    <div className="flex items-center gap-2">
      {RISK_STYLE[grade] ? (
        <span
          className={`neu-inset-sm border px-2 py-1 text-[11px] font-bold uppercase ${RISK_STYLE[grade]}`}
          title="Risk grade from confluence: 4+ agreeing factors = low, 3 = medium, fewer = high"
        >
          {grade} risk
        </span>
      ) : null}
      {Number.isFinite(conf) ? (
        <span
          className="neu-pill stat-value text-[11px] text-muted-foreground"
          title="The engine's honest estimate that this plan reaches its first target before the stop"
        >
          {conf}% conf
        </span>
      ) : null}
    </div>
  );
}

export default function SignalResults({ result, onNavigate }) {
  if (!result) return null;
  const bs = result.buy_sell || {};
  const ls = result.long_short || {};
  // "BTC/USDT" -> "BTC" for showing position size in units of the coin
  const assetBase = String(result.asset || result.coin?.symbol || '').split(/[/-]/)[0].trim();

  return (
    <div className="space-y-4">
      {result.warning ? (
        <div role="alert" className="neu-panel flex items-start gap-2 border-secondary/30 p-3 text-xs text-secondary">
          <Icon name="warning" className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{result.warning}</span>
        </div>
      ) : null}

      <p className="text-xs text-muted-foreground">
        <span className="font-semibold text-foreground">{result.asset || 'Asset'}</span> analyzed on the{' '}
        <span className="font-semibold text-foreground">{result.timeframe || 'unknown'}</span> timeframe
      </p>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* --------------------------------------------------------- spot panel */}
        <section className="neu-card p-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold">Buy / Sell</h3>
              <p className="text-[11px] text-muted-foreground">Spot — no leverage</p>
            </div>
            <div className="flex items-center gap-2">
              <RiskBadge risk={bs.risk} confidence={bs.confidence} />
              <span
                className={`neu-inset-sm border px-2.5 py-1 text-xs font-bold ${
                  SIGNAL_STYLE[bs.signal] || SIGNAL_STYLE.no_trade
                }`}
              >
                {signalLabel(bs.signal)}
              </span>
            </div>
          </div>

          <dl className="neu-inset mt-3 divide-y divide-white/[0.04] px-3">
            <Row label="Entry" value={bs.entry} />
            <Row label={bs.signal === 'sell' ? 'Limit — buy back at' : 'Limit — sell at'} value={bs.limit} accent />
            <Row label="Stop" value={bs.stop_loss} danger />
          </dl>

          <BasedOn items={bs.based_on} />
          <Reason text={bs.reason} />
          <InvestmentPlan panel="spot" signal={bs} symbol={assetBase} onNavigate={onNavigate} />
        </section>

        {/* ---------------------------------------------------- leverage panel */}
        <section className="neu-card p-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold">Long / Short</h3>
              <p className="text-[11px] text-muted-foreground">Derivatives — conservative leverage</p>
            </div>
            <div className="flex items-center gap-2">
              <RiskBadge risk={ls.risk} confidence={ls.confidence} />
              {ls.leverage && ls.leverage !== '-' ? (
                <span className="neu-pill stat-value text-xs text-accent">{ls.leverage}</span>
              ) : null}
              <span
                className={`neu-inset-sm border px-2.5 py-1 text-xs font-bold ${
                  SIGNAL_STYLE[ls.signal] || SIGNAL_STYLE.no_trade
                }`}
              >
                {signalLabel(ls.signal)}
              </span>
            </div>
          </div>

          <dl className="neu-inset mt-3 divide-y divide-white/[0.04] px-3">
            <Row label="Entry" value={ls.entry} />
            <Row label="Stop" value={ls.stop_loss} danger />
          </dl>

          {Array.isArray(ls.targets) && ls.targets.length ? (
            <div className="neu-inset mt-3 overflow-hidden">
              <table className="w-full text-xs">
                <thead className="text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">TP</th>
                    <th className="px-3 py-2 text-right font-medium">Price</th>
                    <th className="px-3 py-2 text-right font-medium">Risk</th>
                  </tr>
                </thead>
                <tbody>
                  {ls.targets.map((t) => (
                    <tr key={t.tp} className="border-t border-white/[0.04]">
                      <td className="px-3 py-1.5 font-medium">TP{t.tp}</td>
                      <td className="stat-value px-3 py-1.5 text-right">{t.price}</td>
                      <td className={`stat-value px-3 py-1.5 text-right ${riskClass(t.risk_percent)}`}>
                        {t.risk_percent}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <ul className="space-y-1 border-t border-white/[0.04] p-2.5">
                {ls.targets.map((t) => (
                  <li key={`note-${t.tp}`} className="text-[11px] text-muted-foreground">
                    <span className={`font-medium ${riskClass(t.risk_percent)}`}>TP{t.tp}</span> — {t.risk_note}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <BasedOn items={ls.based_on} />
          <Reason text={ls.reason} />
          <InvestmentPlan panel="leverage" signal={ls} symbol={assetBase} onNavigate={onNavigate} />
        </section>
      </div>

      <PositionCalculator result={result} />

      <p className="text-[11px] text-muted-foreground">
        Built from your own reference library and live exchange candles. A signal is a plan with a defined
        loss, not a prediction — confirm the levels on the chart, size the position from the calculator, and
        run the 13-point checklist in 05-risk-and-position-sizing.md before you send the order.
      </p>
    </div>
  );
}

function Row({ label, value, accent = false, danger = false }) {
  return (
    <div className="flex items-center justify-between py-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd
        className={`stat-value text-sm ${danger ? 'text-loss' : accent ? 'text-primary-soft' : 'text-foreground'}`}
      >
        {value || '—'}
      </dd>
    </div>
  );
}

function BasedOn({ items }) {
  if (!Array.isArray(items) || !items.length) return null;
  return (
    <div className="mt-3">
      <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Analysis based on</p>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {items.map((item, i) => (
          <span key={`${item}-${i}`} className="neu-pill text-[11px] text-accent">
            {item}
          </span>
        ))}
      </div>
    </div>
  );
}

function Reason({ text }) {
  if (!text) return null;
  return (
    <details className="group neu-inset mt-3 p-2.5">
      <summary className="focus-ring inline-flex min-h-[24px] cursor-pointer items-center list-none text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        Reason
        <span className="ml-1 text-muted-foreground/60 group-open:hidden">— show</span>
      </summary>
      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{text}</p>
    </details>
  );
}

function riskClass(p) {
  const n = Number(p);
  if (!Number.isFinite(n)) return 'text-muted-foreground';
  if (n === 0) return 'text-gain';
  if (n <= 30) return 'text-secondary';
  return 'text-loss';
}
