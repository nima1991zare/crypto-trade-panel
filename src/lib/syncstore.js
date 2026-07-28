// Durable collections: localStorage for instant reads, data/state.json on disk
// for durability. Clearing browser data no longer wipes the watch list,
// portfolio or alerts, and the app-mode window sees the same data as a tab.

import { useEffect, useState } from 'react';

export const LOCAL_KEYS = {
  watchlist: 'nima-watchlist',
  portfolio: 'nima-portfolio',
  alerts: 'nima-alerts',
};

function eventName(name) {
  return `nima-${name}-changed`;
}

export function readCollection(name) {
  try {
    const raw = localStorage.getItem(LOCAL_KEYS[name]);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocal(name, items) {
  try {
    localStorage.setItem(LOCAL_KEYS[name], JSON.stringify(items));
  } catch {
    /* storage full / disabled */
  }
  window.dispatchEvent(new CustomEvent(eventName(name), { detail: items }));
}

const pushTimers = {};
function pushToServer(name, items) {
  clearTimeout(pushTimers[name]);
  pushTimers[name] = setTimeout(() => {
    fetch(`/api/state/${name}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ value: items }),
    }).catch(() => {
      /* offline backend: localStorage still holds the data */
    });
  }, 250);
}

export function writeCollection(name, items) {
  const list = Array.isArray(items) ? items : [];
  writeLocal(name, list);
  pushToServer(name, list);
  return list;
}

export function updateCollection(name, updater) {
  const next = updater(readCollection(name)) || [];
  return writeCollection(name, next);
}

export function subscribeCollection(name, handler) {
  const listener = () => handler(readCollection(name));
  window.addEventListener(eventName(name), listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener(eventName(name), listener);
    window.removeEventListener('storage', listener);
  };
}

/**
 * One-time hydration from disk on app start.
 * Disk wins when it has data (it is the durable copy); otherwise local data is
 * pushed up so the very first session is captured too.
 */
let hydrated = false;
export async function hydrateAll() {
  if (hydrated) return;
  hydrated = true;
  try {
    const res = await fetch('/api/state');
    if (!res.ok) return;
    const state = await res.json();
    for (const name of Object.keys(LOCAL_KEYS)) {
      const remote = Array.isArray(state?.[name]) ? state[name] : [];
      const local = readCollection(name);
      if (remote.length) {
        if (JSON.stringify(remote) !== JSON.stringify(local)) writeLocal(name, remote);
      } else if (local.length) {
        pushToServer(name, local);
      }
    }
  } catch {
    /* backend not reachable — run purely on localStorage */
  }
}

/**
 * Poll the database for changes made outside this window — the background alert
 * watcher marking an alert triggered, or a second window editing the portfolio.
 * The database is the source of truth; this keeps the open page honest.
 */
export function startStateSync(intervalMs = 20000) {
  let stopped = false;

  const pull = async () => {
    if (document.visibilityState !== 'visible') return;
    try {
      const res = await fetch('/api/state');
      if (!res.ok) return;
      const state = await res.json();
      for (const name of Object.keys(LOCAL_KEYS)) {
        const remote = Array.isArray(state?.[name]) ? state[name] : [];
        const local = readCollection(name);
        // Only adopt the server copy when it actually differs, so we do not
        // stomp on an edit the user is making right now.
        if (JSON.stringify(remote) !== JSON.stringify(local)) writeLocal(name, remote);
      }
    } catch {
      /* offline — keep showing the cached copy */
    }
  };

  const timer = setInterval(() => {
    if (!stopped) pull();
  }, intervalMs);
  document.addEventListener('visibilitychange', pull);

  return () => {
    stopped = true;
    clearInterval(timer);
    document.removeEventListener('visibilitychange', pull);
  };
}

/** React binding: [items, setItems] backed by localStorage + disk. */
export function useCollection(name) {
  const [items, setItems] = useState(() => readCollection(name));
  useEffect(() => subscribeCollection(name, setItems), [name]);
  const update = (next) =>
    writeCollection(name, typeof next === 'function' ? next(readCollection(name)) : next);
  return [items, update];
}
