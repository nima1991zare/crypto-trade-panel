import { useEffect, useState } from 'react';
import Icon, { Spinner } from './Icons.jsx';
import { addAlert, notificationState, requestNotificationPermission } from '../lib/alerts.js';
import { api } from '../lib/api.js';
import { money } from '../lib/format.js';

export default function AlertModal({ coin, onClose, defaultTarget = '' }) {
  const [price, setPrice] = useState(null);
  const [target, setTarget] = useState(String(defaultTarget || ''));
  const [direction, setDirection] = useState('above');
  const [note, setNote] = useState('');
  const [saved, setSaved] = useState(false);
  const [permission, setPermission] = useState(notificationState());

  useEffect(() => {
    let alive = true;
    api
      .prices([coin.id])
      .then((d) => {
        const p = d?.[coin.id]?.usd;
        if (alive && Number.isFinite(p)) {
          setPrice(p);
          if (!defaultTarget) setTarget(String(Number(p.toPrecision(6))));
        }
      })
      .catch(() => {});
    requestNotificationPermission().then((p) => alive && setPermission(p));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coin.id]);

  // direction follows the target automatically
  useEffect(() => {
    const t = Number(target);
    if (Number.isFinite(t) && Number.isFinite(price) && t !== price) {
      setDirection(t > price ? 'above' : 'below');
    }
  }, [target, price]);

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const save = () => {
    const t = Number(target);
    if (!Number.isFinite(t) || t <= 0) return;
    addAlert({
      coinId: coin.id,
      name: coin.name,
      symbol: coin.symbol,
      image: coin.image,
      target: t,
      direction,
      note,
    });
    setSaved(true);
    setTimeout(onClose, 700);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-scrim/80 backdrop-blur-sm p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Set a price alert for ${coin.name}`}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm neu-card p-5"
      >
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-2.5">
            {coin.image ? <img src={coin.image} alt="" className="h-8 w-8 rounded-full" /> : null}
            <div>
              <p className="text-sm font-semibold">{coin.name}</p>
              <p className="font-mono text-[11px] text-muted-foreground">
                {price === null ? <Spinner className="h-3 w-3" /> : `now ${money(price)}`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="neu-btn p-1 focus-ring"
          >
            <Icon name="close" className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 text-xs">
          <span className="mb-1 block text-muted-foreground">Alert me when the price is…</span>
          <div className="flex gap-2">
            {['above', 'below'].map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDirection(d)}
                aria-pressed={direction === d}
                className={`flex-1 rounded-lg border px-3 py-2 text-xs font-medium capitalize focus-ring ${
                  direction === d
                    ? d === 'above'
                      ? 'border-gain bg-gain/10 text-gain'
                      : 'border-loss bg-loss/10 text-loss'
                    : 'border-border text-muted-foreground hover:bg-muted'
                }`}
              >
                {d}
              </button>
            ))}
          </div>
        </div>

        <label className="mt-3 block text-xs">
          <span className="mb-1 block text-muted-foreground">Target price (USD)</span>
          <input
            type="number"
            inputMode="decimal"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            className="neu-input stat-value text-sm focus-ring"
          />
        </label>

        <label className="mt-3 block text-xs">
          <span className="mb-1 block text-muted-foreground">Note (optional)</span>
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. weekly resistance retest"
            className="neu-input text-sm focus-ring"
          />
        </label>

        {permission === 'denied' ? (
          <p className="mt-3 neu-inset p-2 text-[11px] text-secondary">
            Browser notifications are blocked, so alerts will only appear as a toast inside the panel.
          </p>
        ) : null}

        <button
          type="button"
          onClick={save}
          disabled={saved}
          className="mt-4 flex w-full items-center justify-center gap-2 neu-btn-primary px-4 py-2 text-sm focus-ring"
        >
          <Icon name={saved ? 'check' : 'alerts'} className="h-4 w-4" />
          {saved ? 'Alert set' : 'Set alert'}
        </button>
        <p className="mt-2 text-center text-[11px] text-muted-foreground">
          Alerts are checked every minute while Nima is open.
        </p>
      </div>
    </div>
  );
}
