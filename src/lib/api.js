// Thin fetch wrapper. Every market call goes through our own /api so the
// server-side cache and outbound request queue actually protect us from
// CoinGecko's rate limits.

async function request(url, options) {
  let res;
  try {
    res = await fetch(url, options);
  } catch {
    // A bare "Failed to fetch" means the connection died, not that the
    // analysis was wrong. Say something a human can act on.
    throw new Error(
      'Lost the connection to the local server. Check that the app is still running, then try again.'
    );
  }
  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    const message = data?.error || `Request failed (${res.status})`;
    const err = new Error(message);
    err.status = res.status;
    throw err;
  }
  // Long-running endpoints answer 200 immediately and stream heartbeats while
  // the AI works (see server/routes/http.js sendJsonHeartbeat); their failures
  // arrive in-body as { __error }.
  if (data && typeof data === 'object' && typeof data.__error === 'string') {
    throw new Error(data.__error);
  }
  return data;
}

export function getJson(url, opts = {}) {
  return request(url, { method: 'GET', ...opts });
}

export function postJson(url, body, opts = {}) {
  return request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
    ...opts,
  });
}

export function putJson(url, body) {
  return request(url, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
}

export function del(url) {
  return request(url, { method: 'DELETE' });
}

// -------------------------------------------------------------- market helpers
export const api = {
  markets: ({ ids, perPage = 20, sparkline = false } = {}) => {
    const p = new URLSearchParams();
    if (ids?.length) p.set('ids', ids.join(','));
    p.set('perPage', String(perPage));
    p.set('sparkline', String(sparkline));
    return getJson(`/api/markets?${p}`);
  },
  search: (q) => getJson(`/api/search?q=${encodeURIComponent(q)}`),
  prices: (ids) => getJson(`/api/prices?ids=${encodeURIComponent(ids.join(','))}`),
  chart: (coinId, days) => getJson(`/api/chart?coinId=${encodeURIComponent(coinId)}&days=${days}`),
  sentiment: (symbol) => getJson(`/api/sentiment${symbol ? `?symbol=${encodeURIComponent(symbol)}` : ''}`),
  news: () => getJson('/api/news'),
  newsRated: () => getJson('/api/news-rated'),
  spend: () => getJson('/api/spend'),
  dominance: () => getJson('/api/dominance'),

  analyzeCoin: (body) => postJson('/api/analyze-coin', body),
  analyzeImage: (body) => postJson('/api/analyze', body),
  quickSignals: (body) => postJson('/api/quick-signals', body),
  invest: (body) => postJson('/api/invest', body),
  assistant: (message) => postJson('/api/assistant', { message }),
  chat: () => getJson('/api/chat'),
  clearChat: () => del('/api/chat'),

  backtest: (body) => postJson('/api/backtest', body),
  journalResolve: () => postJson('/api/journal-resolve', {}),
  tvSymbol: (symbol, coinId) =>
    getJson(
      `/api/tv-symbol?symbol=${encodeURIComponent(symbol)}&coinId=${encodeURIComponent(coinId || '')}`
    ),

  journal: () => getJson('/api/journal'),
  journalAdd: (entry) => postJson('/api/journal', entry),
  journalPatch: (id, patch) => putJson(`/api/journal/${encodeURIComponent(id)}`, patch),
  journalDelete: (id) => del(`/api/journal/${encodeURIComponent(id)}`),

  references: () => getJson('/api/references'),
  referenceText: (name) => fetch(`/api/references/${encodeURIComponent(name)}`).then((r) => r.text()),
  referenceUpload: (name, body) =>
    fetch(`/api/references/${encodeURIComponent(name)}`, { method: 'POST', body }).then(async (r) => {
      if (!r.ok) throw new Error(`Upload failed (${r.status})`);
      return r.json();
    }),
  referenceDelete: (name) => del(`/api/references/${encodeURIComponent(name)}`),
};
