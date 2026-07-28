import { useEffect, useState } from 'react';
import Icon from './Icons.jsx';
import ConfirmDialog from './ConfirmDialog.jsx';
import {
  notificationState,
  removeAlert,
  requestNotificationPermission,
  resetAlert,
  useAlerts,
} from '../lib/alerts.js';
import { api, getJson, postJson } from '../lib/api.js';
import { money, timeAgo } from '../lib/format.js';
import { useActiveInterval } from '../lib/pageActive.js';

export default function AlertsPage() {
  const [alerts] = useAlerts();
  const [permission, setPermission] = useState(notificationState());
  const [prices, setPrices] = useState({});
  const [pendingDelete, setPendingDelete] = useState(null);

  const ids = [...new Set(alerts.map((a) => a.coinId))];

  const idsKey = ids.join(',');
  useActiveInterval(
    () => {
      api
        .prices(idsKey.split(','))
        .then((d) => setPrices(d || {}))
        .catch(() => {});
    },
    60000,
    { enabled: Boolean(idsKey) }
  );

  const active = alerts.filter((a) => !a.triggered);
  const triggered = alerts.filter((a) => a.triggered);

  return (
    <div className="space-y-5">
      <div className="neu-card p-4">
        <h2 className="text-sm font-semibold">Price alerts</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Checked every 60 seconds while the panel is open. For alerts that fire when Nima is closed, turn on
          the background watcher below — it runs as a hidden Windows task and raises native notifications.
        </p>

        <BackgroundWatcher />

        {permission !== 'granted' && permission !== 'unsupported' ? (
          <div className="mt-3 flex flex-wrap items-center gap-3 neu-inset border-primary/25 p-3">
            <Icon name="alerts" className="h-4 w-4 text-primary-soft" />
            <p className="flex-1 text-xs text-primary-soft">
              {permission === 'denied'
                ? 'Desktop notifications are blocked for this site — in-app toasts will still appear.'
                : 'Allow desktop notifications so alerts reach you even when the window is behind others.'}
            </p>
            {permission === 'default' ? (
              <button
                type="button"
                onClick={() => requestNotificationPermission().then(setPermission)}
                className="neu-btn-primary px-3 py-1.5 text-xs focus-ring"
              >
                Enable notifications
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      <Group title="Active" count={active.length}>
        {active.length ? (
          <ul className="space-y-2">
            {active.map((a) => (
              <AlertRow
                key={a.id}
                alert={a}
                price={prices?.[a.coinId]?.usd}
                onDelete={() => setPendingDelete(a)}
              />
            ))}
          </ul>
        ) : (
          <p className="neu-well p-6 text-center text-xs text-muted-foreground">
            No active alerts. Open a coin chart and press “Set alert” to add one.
          </p>
        )}
      </Group>

      <Group title="Triggered" count={triggered.length}>
        {triggered.length ? (
          <ul className="space-y-2">
            {triggered.map((a) => (
              <AlertRow
                key={a.id}
                alert={a}
                price={prices?.[a.coinId]?.usd}
                onDelete={() => setPendingDelete(a)}
                onReset={() => resetAlert(a.id)}
              />
            ))}
          </ul>
        ) : (
          <p className="neu-well p-6 text-center text-xs text-muted-foreground">
            Nothing has triggered yet.
          </p>
        )}
      </Group>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Delete this alert?"
        body={
          pendingDelete
            ? `${pendingDelete.symbol} ${pendingDelete.direction} ${pendingDelete.target} will stop being watched.`
            : ''
        }
        confirmLabel="Delete"
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          removeAlert(pendingDelete.id);
          setPendingDelete(null);
        }}
      />
    </div>
  );
}

/**
 * Installs a Windows Scheduled Task that checks alerts and raises native toasts
 * even when Nima is closed. Without it, alerts only fire while a window is open.
 */
function BackgroundWatcher() {
  const [info, setInfo] = useState(null);
  const [busy, setBusy] = useState(false);
  const [minutes, setMinutes] = useState('5');
  const [message, setMessage] = useState(null);

  const load = () =>
    getJson('/api/alert-watcher')
      .then(setInfo)
      .catch(() => setInfo({ installed: false, unavailable: true }));

  useEffect(() => {
    load();
  }, []);

  const act = async (action) => {
    setBusy(true);
    setMessage(null);
    try {
      const out = await postJson('/api/alert-watcher', { action, minutes: Number(minutes) });
      setMessage(out.message || 'Done');
      await load();
    } catch (err) {
      setMessage(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (!info) return null;

  return (
    <div className={`neu-inset mt-3 p-3 ${info.installed ? 'border-gain/30' : 'border-primary/25'}`}>
      <div className="flex flex-wrap items-center gap-2">
        <Icon name={info.installed ? 'check' : 'alerts'} className={`h-4 w-4 ${info.installed ? 'text-gain' : 'text-primary-soft'}`} />
        <p className={`text-xs font-semibold ${info.installed ? 'text-gain' : 'text-primary-soft'}`}>
          {info.installed
            ? `Background alerts are running (${info.state || 'Ready'})`
            : 'Background alerts are off — alerts only fire while this window is open'}
        </p>

        <div className="ml-auto flex items-center gap-2">
          {!info.installed ? (
            <>
              <label className="flex items-center gap-1 text-[11px] text-muted-foreground">
                every
                <input
                  type="number"
                  min="1"
                  max="60"
                  value={minutes}
                  onChange={(e) => setMinutes(e.target.value)}
                  className="neu-input stat-value w-14 px-2 py-1 text-[11px]"
                />
                min
              </label>
              <button
                type="button"
                onClick={() => act('install')}
                disabled={busy}
                className="neu-btn-primary focus-ring px-2.5 py-1 text-[11px]"
              >
                {busy ? 'Installing…' : 'Turn on'}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => act('uninstall')}
              disabled={busy}
              className="neu-btn focus-ring px-2.5 py-1 text-[11px]"
            >
              {busy ? 'Removing…' : 'Turn off'}
            </button>
          )}
        </div>
      </div>

      <p className="mt-1.5 text-[11px] text-muted-foreground">
        Runs as a hidden Windows Scheduled Task under your user account, polls the same alerts from{' '}
        <span className="font-mono">data/state.json</span>, and raises a native Windows notification. No admin
        rights, no console window.
        {info.installed && info.lastRun ? ` Last check: ${info.lastRun}.` : ''}
      </p>

      {message ? <p className="mt-1 text-[11px] text-accent">{message}</p> : null}

      {info.log?.length ? (
        <details className="mt-2">
          <summary className="focus-ring inline-flex min-h-[24px] cursor-pointer items-center text-[11px] text-muted-foreground">
            Watcher log ({info.log.length} recent lines)
          </summary>
          <pre className="mt-1.5 whitespace-pre-wrap font-mono text-[10px] leading-relaxed text-muted-foreground/80">
            {info.log.join('\n')}
          </pre>
        </details>
      ) : null}
    </div>
  );
}

function Group({ title, count, children }) {
  return (
    <section className="neu-card p-4">
      <div className="mb-3 flex items-center gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        <span className="neu-pill stat-value text-[11px] text-muted-foreground">
          {count}
        </span>
      </div>
      {children}
    </section>
  );
}

function AlertRow({ alert, price, onDelete, onReset }) {
  const distance =
    Number.isFinite(price) && Number.isFinite(Number(alert.target))
      ? ((Number(alert.target) - price) / price) * 100
      : null;

  return (
    <li className="flex flex-wrap items-center gap-3 neu-inset p-3">
      {alert.image ? (
        <img src={alert.image} alt="" className="h-7 w-7 rounded-full" />
      ) : (
        <div className="flex h-7 w-7 items-center justify-center rounded-full bg-surface text-[10px] shadow-neu-xs">
          {alert.symbol?.slice(0, 2)}
        </div>
      )}
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">
          {alert.symbol}{' '}
          <span className={alert.direction === 'above' ? 'text-gain' : 'text-loss'}>{alert.direction}</span>{' '}
          <span className="font-mono">{money(alert.target)}</span>
        </p>
        <p className="text-[11px] text-muted-foreground">
          {alert.triggered
            ? `Triggered ${timeAgo(alert.triggeredAt)}`
            : `Now ${money(price)}${
                distance === null ? '' : ` · ${distance > 0 ? '+' : ''}${distance.toFixed(2)}% away`
              }`}
          {alert.note ? ` · ${alert.note}` : ''}
        </p>
      </div>
      <div className="flex items-center gap-1.5">
        {onReset ? (
          <button
            type="button"
            onClick={onReset}
            className="neu-btn px-2 py-1 text-[11px] focus-ring"
          >
            Re-arm
          </button>
        ) : null}
        <button
          type="button"
          onClick={onDelete}
          aria-label="Delete alert"
          className="icon-btn-danger focus-ring"
        >
          <Icon name="trash" className="h-4 w-4" />
        </button>
      </div>
    </li>
  );
}
