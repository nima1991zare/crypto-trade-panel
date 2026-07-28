// Server-side TTL cache + a single-file fetch queue.
//
// Why: CoinGecko's free tier throttles hard (HTTP 429) and several pages of the
// panel poll it. Every outbound request goes through one serialised queue with a
// minimum gap, and every response is cached for a short TTL. Also caches the
// expensive AI analyses so re-opening a coin is instant and free.

const store = new Map(); // key -> { value, expires }
const inflight = new Map(); // key -> Promise (dedupe concurrent identical calls)

export function cacheGet(key) {
  const hit = store.get(key);
  if (!hit) return undefined;
  if (hit.expires < Date.now()) {
    store.delete(key);
    return undefined;
  }
  return hit.value;
}

export function cacheSet(key, value, ttlMs) {
  store.set(key, { value, expires: Date.now() + ttlMs });
  if (store.size > 500) {
    const now = Date.now();
    for (const [k, v] of store) if (v.expires < now) store.delete(k);
  }
  return value;
}

export function cacheStats() {
  return { entries: store.size };
}

/** Run `fn` at most once per TTL per key; concurrent callers share one promise. */
/**
 * @param opts.staleOnError  When upstream fails, resolve with the last good
 *   value instead of throwing. Only for data where age is harmless (coin
 *   metadata). Never enable it for prices: a stale quote presented as live is
 *   worse than an honest error.
 * @param opts.maxStaleMs    How old the fallback may be.
 */
export async function cached(key, ttlMs, fn, { staleOnError = false, maxStaleMs = 6 * 3600e3 } = {}) {
  const hit = cacheGet(key);
  if (hit !== undefined) return hit;
  if (inflight.has(key)) return inflight.get(key);
  const p = (async () => {
    try {
      const value = await fn();
      cacheSet(key, value, ttlMs);
      if (staleOnError) staleSet(key, { value, at: Date.now() });
      return value;
    } catch (err) {
      const prev = staleOnError ? staleGet(key) : undefined;
      if (prev && Date.now() - prev.at <= maxStaleMs) return prev.value;
      throw err;
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, p);
  return p;
}

// Stale value even if expired — used as a fallback when upstream 429s.
const stale = new Map();
export function staleGet(key) {
  return stale.get(key);
}
export function staleSet(key, value) {
  stale.set(key, value);
  return value;
}

// ---------------------------------------------------------------- fetch queue
let chain = Promise.resolve();
let lastAt = 0;
const MIN_GAP_MS = 1200; // be a polite CoinGecko citizen

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/** Serialise an async task with a minimum gap between task starts. */
export function queued(task) {
  const run = chain.then(async () => {
    const wait = MIN_GAP_MS - (Date.now() - lastAt);
    if (wait > 0) await sleep(wait);
    lastAt = Date.now();
    return task();
  });
  // keep the chain alive regardless of individual failures
  chain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

/**
 * Queued + retrying JSON fetch with 429 backoff.
 * Falls back to the last known-good payload for the same URL when possible.
 */
export async function fetchJson(url, { retries = 2, headers = {}, timeoutMs = 20000 } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await queued(async () => {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), timeoutMs);
        try {
          const res = await fetch(url, {
            signal: ctrl.signal,
            headers: { accept: 'application/json', 'user-agent': 'Nima/0.1 (local panel)', ...headers },
          });
          if (res.status === 429) throw new Error('rate-limited (429)');
          if (!res.ok) throw new Error(`upstream ${res.status}`);
          const json = await res.json();
          staleSet(url, json);
          return json;
        } finally {
          clearTimeout(timer);
        }
      });
    } catch (err) {
      lastErr = err;
      if (attempt < retries) await sleep(900 * (attempt + 1) ** 2);
    }
  }
  const fallback = staleGet(url);
  if (fallback !== undefined) return fallback;
  throw lastErr;
}

/** Queued text fetch (RSS). */
export async function fetchText(url, { headers = {}, timeoutMs = 20000 } = {}) {
  return queued(async () => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        signal: ctrl.signal,
        headers: { 'user-agent': 'Mozilla/5.0 (compatible; Nima/0.1)', ...headers },
      });
      if (!res.ok) throw new Error(`upstream ${res.status}`);
      return res.text();
    } finally {
      clearTimeout(timer);
    }
  });
}
