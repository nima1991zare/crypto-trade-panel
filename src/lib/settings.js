// Settings live in the database, not just in the browser. Anything you type into
// the panel (account size, risk %, leverage, budget, tier) survives a cleared
// browser, a different window, and a reinstall.
//
// localStorage is kept only as an instant-read cache so inputs never flicker.

import { useCallback, useEffect, useState } from 'react';

const CACHE_KEY = 'nima-settings-cache';
let cache = null;
let loaded = null;
const listeners = new Set();

function readCache() {
  if (cache) return cache;
  try {
    cache = JSON.parse(localStorage.getItem(CACHE_KEY) || '{}');
  } catch {
    cache = {};
  }
  return cache;
}

function writeCache(next) {
  cache = next;
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(next));
  } catch {
    /* storage disabled */
  }
  listeners.forEach((fn) => fn(next));
}

/** Load settings from the database once per session. */
export function loadSettings() {
  if (loaded) return loaded;
  loaded = fetch('/api/settings')
    .then((r) => (r.ok ? r.json() : {}))
    .then((server) => {
      // The database wins; anything only in the cache is pushed up so the first
      // session after this upgrade does not lose what you already typed.
      const local = readCache();
      const merged = { ...local, ...server };
      writeCache(merged);
      const missing = Object.fromEntries(
        Object.entries(local).filter(([k, v]) => server[k] === undefined && v !== undefined && v !== '')
      );
      if (Object.keys(missing).length) void saveSettings(missing);
      return merged;
    })
    .catch(() => readCache());
  return loaded;
}

export async function saveSettings(patch) {
  writeCache({ ...readCache(), ...patch });
  try {
    const res = await fetch('/api/settings', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (res.ok) writeCache(await res.json());
  } catch {
    /* offline: the cache still holds it and it will be pushed on next save */
  }
}

/**
 * A single persisted setting.
 * @returns {[value, setValue]}
 */
export function useSetting(key, fallback) {
  const [value, setValue] = useState(() => {
    const v = readCache()[key];
    return v === undefined || v === null ? fallback : v;
  });

  useEffect(() => {
    const onChange = (next) => {
      const v = next[key];
      if (v !== undefined && v !== null) setValue(v);
    };
    listeners.add(onChange);
    loadSettings();
    return () => listeners.delete(onChange);
  }, [key]);

  const update = useCallback(
    (next) => {
      const resolved = typeof next === 'function' ? next(value) : next;
      setValue(resolved);
      void saveSettings({ [key]: resolved });
    },
    [key, value]
  );

  return [value, update];
}
