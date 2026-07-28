// Price alerts: { id, coinId, name, symbol, image, target, direction, triggered, triggeredAt, note }

import { readCollection, subscribeCollection, updateCollection, useCollection } from './syncstore.js';

export function readAlerts() {
  return readCollection('alerts');
}

export function useAlerts() {
  return useCollection('alerts');
}

export function subscribeAlerts(handler) {
  return subscribeCollection('alerts', handler);
}

export function addAlert({ coinId, name, symbol, image, target, direction, note = '' }) {
  const alert = {
    id: `${coinId}-${Date.now()}`,
    coinId,
    name,
    symbol: (symbol || '').toUpperCase(),
    image: image || null,
    target: Number(target),
    direction: direction === 'below' ? 'below' : 'above',
    note,
    triggered: false,
    triggeredAt: null,
    createdAt: new Date().toISOString(),
  };
  updateCollection('alerts', (list) => [alert, ...list]);
  return alert;
}

/** Create an alert only if an equivalent one does not already exist. */
export function addAlertOnce(spec) {
  const existing = readAlerts().find(
    (a) =>
      a.coinId === spec.coinId &&
      a.direction === (spec.direction === 'below' ? 'below' : 'above') &&
      Math.abs(Number(a.target) - Number(spec.target)) / Math.max(1e-9, Number(spec.target)) < 0.005
  );
  if (existing) return existing;
  return addAlert(spec);
}

export function removeAlert(id) {
  updateCollection('alerts', (list) => list.filter((a) => a.id !== id));
}

export function markTriggered(id) {
  updateCollection('alerts', (list) =>
    list.map((a) => (a.id === id ? { ...a, triggered: true, triggeredAt: new Date().toISOString() } : a))
  );
}

export function resetAlert(id) {
  updateCollection('alerts', (list) =>
    list.map((a) => (a.id === id ? { ...a, triggered: false, triggeredAt: null } : a))
  );
}

export function alertMessage(alert, price) {
  const dir = alert.direction === 'above' ? 'rose above' : 'fell below';
  return `${alert.symbol} ${dir} ${alert.target}. Now ${price}.`;
}

export async function requestNotificationPermission() {
  if (typeof Notification === 'undefined') return 'unsupported';
  if (Notification.permission !== 'default') return Notification.permission;
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export function notificationState() {
  if (typeof Notification === 'undefined') return 'unsupported';
  return Notification.permission;
}
