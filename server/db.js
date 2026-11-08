// ============================================================================
//  Nima's database — embedded SQLite (better-sqlite3).
//
//  Everything you enter lives here: holdings, watch list, alerts, journal with
//  resolved outcomes, chart drawings, settings, news ratings, AI result cache and
//  spend history. One file, real transactions, WAL mode so the background alert
//  watcher can write while the app reads.
//
//  The flat JSON files from the earlier version are imported once on first run and
//  kept as .backup files — no data is discarded.
//
//  NIMA_DB overrides the database path. That is how tests run against a throwaway
//  file instead of your real data.
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

const ROOT = process.cwd();
const DATA_DIR = path.join(ROOT, 'data');

export const DB_PATH = process.env.NIMA_DB || path.join(DATA_DIR, 'nima.db');

let db = null;

// ------------------------------------------------------------------ schema
const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS holdings (
  id         TEXT PRIMARY KEY,
  coin_id    TEXT NOT NULL,
  name       TEXT,
  symbol     TEXT NOT NULL,
  image      TEXT,
  buy_price  REAL,
  amount     REAL,
  is_cash    INTEGER NOT NULL DEFAULT 0,
  -- which pot of money the position came from: investment | swing | leverage | cash
  sleeve     TEXT NOT NULL DEFAULT 'investment',
  added_at   TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS watchlist (
  coin_id  TEXT PRIMARY KEY,
  name     TEXT,
  symbol   TEXT,
  image    TEXT,
  position INTEGER NOT NULL DEFAULT 0,
  added_at TEXT
);

CREATE TABLE IF NOT EXISTS alerts (
  id           TEXT PRIMARY KEY,
  coin_id      TEXT NOT NULL,
  name         TEXT,
  symbol       TEXT,
  image        TEXT,
  target       REAL NOT NULL,
  direction    TEXT NOT NULL,
  note         TEXT,
  triggered    INTEGER NOT NULL DEFAULT 0,
  triggered_at TEXT,
  triggered_by TEXT,
  created_at   TEXT
);

CREATE TABLE IF NOT EXISTS journal (
  id             TEXT PRIMARY KEY,
  created_at     TEXT,
  updated_at     TEXT,
  source         TEXT,
  asset          TEXT,
  coin_id        TEXT,
  symbol         TEXT,
  timeframe      TEXT,
  warning        TEXT,
  buy_sell       TEXT,
  long_short     TEXT,
  outcome        TEXT,
  outcome_source TEXT,
  result_r       REAL,
  mae            REAL,
  mfe            REAL,
  resolution     TEXT,
  note           TEXT,
  pnl_usdt       REAL,
  balance_after  REAL,
  settled_at     TEXT
);

CREATE TABLE IF NOT EXISTS news_ratings (
  title     TEXT PRIMARY KEY,
  date      TEXT,
  source    TEXT,
  coin      TEXT,
  sentiment TEXT,
  reason    TEXT,
  rated_at  TEXT
);

CREATE TABLE IF NOT EXISTS ai_cache (
  key        TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  value      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS spend (
  day           TEXT NOT NULL,
  label         TEXT NOT NULL,
  model         TEXT,
  calls         INTEGER NOT NULL DEFAULT 0,
  input_tokens  INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  usd           REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (day, label)
);

CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      TEXT,
  updated_at TEXT
);

-- The assistant's conversation, so it survives navigation and restarts and the
-- agent can pick up where it left off.
CREATE TABLE IF NOT EXISTS chat_messages (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  thread     TEXT NOT NULL DEFAULT 'main',
  role       TEXT NOT NULL,
  content    TEXT NOT NULL,
  tools      TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chat_thread ON chat_messages(thread, id);

-- Equity history, so drawdown (and therefore the de-risking ladder in
-- 12-money-management) is measured rather than typed in by hand.
CREATE TABLE IF NOT EXISTS equity_snapshots (
  taken_at TEXT PRIMARY KEY,
  budget   REAL NOT NULL,
  deployed REAL NOT NULL,
  equity   REAL NOT NULL,
  pnl      REAL
);

CREATE TABLE IF NOT EXISTS drawings (
  id         TEXT PRIMARY KEY,
  symbol     TEXT NOT NULL,
  timeframe  TEXT NOT NULL,
  kind       TEXT NOT NULL,
  points     TEXT NOT NULL,
  style      TEXT,
  label      TEXT,
  created_at TEXT,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_drawings_chart ON drawings(symbol, timeframe);
CREATE INDEX IF NOT EXISTS idx_journal_created ON journal(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_alerts_triggered ON alerts(triggered);
`;

function j(value) {
  return value === undefined || value === null ? null : JSON.stringify(value);
}
function unj(text, fallback = null) {
  if (text === null || text === undefined) return fallback;
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}
const nowIso = () => new Date().toISOString();

/** Open (and if needed create) the database. Safe to call repeatedly. */
export function getDb() {
  if (db) return db;
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  db = new Database(DB_PATH);
  db.pragma('journal_mode = WAL'); // survives crashes, allows concurrent readers
  db.pragma('synchronous = NORMAL');
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);
  migrate();
  importLegacyJson();
  return db;
}

/** Additive migrations for databases created by an earlier version. */
function migrate() {
  const columns = db.prepare('PRAGMA table_info(holdings)').all().map((c) => c.name);
  if (!columns.includes('sleeve')) {
    // Which pot of money a holding belongs to (12-money-management §2). Existing
    // spot holdings are long-term investments unless told otherwise.
    db.exec("ALTER TABLE holdings ADD COLUMN sleeve TEXT NOT NULL DEFAULT 'investment'");
  }

  // Manual money settlement of a journal trade: realised P&L in USDT and the
  // exact wallet balance after fees, typed in by the trader when the position
  // actually closed on the exchange.
  const journalCols = db.prepare('PRAGMA table_info(journal)').all().map((c) => c.name);
  if (!journalCols.includes('pnl_usdt')) db.exec('ALTER TABLE journal ADD COLUMN pnl_usdt REAL');
  if (!journalCols.includes('balance_after')) db.exec('ALTER TABLE journal ADD COLUMN balance_after REAL');
  if (!journalCols.includes('settled_at')) db.exec('ALTER TABLE journal ADD COLUMN settled_at TEXT');
}

function metaGet(key) {
  return getDbRaw().prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value ?? null;
}
function metaSet(key, value) {
  getDbRaw()
    .prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, String(value));
}
// internal accessor that does not re-trigger the import
function getDbRaw() {
  return db;
}

// ------------------------------------------------- one-time JSON import
function readJsonFile(file, fallback) {
  try {
    let text = fs.readFileSync(file, 'utf8');
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); // BOM from Windows tools
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

function importLegacyJson() {
  if (metaGet('imported_json') === 'done') return;
  // A test database must never read, import or rename real data. NIMA_DB is only
  // ever set by tests, so treat its presence as "start empty".
  if (process.env.NIMA_DB) {
    metaSet('imported_json', 'skipped-test-db');
    return;
  }

  const files = {
    state: path.join(DATA_DIR, 'state.json'),
    journal: path.join(ROOT, 'journal.json'),
    news: path.join(ROOT, 'news-ratings.json'),
    spend: path.join(DATA_DIR, 'spend.json'),
    aiCache: path.join(DATA_DIR, 'ai-cache.json'),
  };

  const imported = { holdings: 0, watchlist: 0, alerts: 0, journal: 0, news: 0, spend: 0, aiCache: 0 };

  const run = db.transaction(() => {
    const state = readJsonFile(files.state, null);
    if (state) {
      (state.portfolio || []).forEach((h) => {
        upsertHoldingRow(h);
        imported.holdings++;
      });
      (state.watchlist || []).forEach((c, i) => {
        db.prepare(
          `INSERT INTO watchlist (coin_id, name, symbol, image, position, added_at)
           VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(coin_id) DO NOTHING`
        ).run(c.id, c.name ?? null, c.symbol ?? null, c.image ?? null, i, nowIso());
        imported.watchlist++;
      });
      (state.alerts || []).forEach((a) => {
        insertAlertRow(a);
        imported.alerts++;
      });
    }

    const journal = readJsonFile(files.journal, []);
    if (Array.isArray(journal)) {
      journal.forEach((e) => {
        insertJournalRow(e);
        imported.journal++;
      });
    }

    const news = readJsonFile(files.news, {});
    Object.values(news || {}).forEach((r) => {
      if (!r?.title) return;
      db.prepare(
        `INSERT INTO news_ratings (title, date, source, coin, sentiment, reason, rated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(title) DO NOTHING`
      ).run(r.title, r.date ?? null, r.source ?? null, r.coin ?? null, r.sentiment ?? null, r.reason ?? null, nowIso());
      imported.news++;
    });

    const spend = readJsonFile(files.spend, {});
    Object.entries(spend || {}).forEach(([day, entry]) => {
      Object.entries(entry.byLabel || {}).forEach(([label, v]) => {
        db.prepare(
          `INSERT INTO spend (day, label, calls, usd) VALUES (?, ?, ?, ?)
           ON CONFLICT(day, label) DO UPDATE SET calls = excluded.calls, usd = excluded.usd`
        ).run(day, label, v.calls || 0, v.usd || 0);
        imported.spend++;
      });
    });

    const aiCache = readJsonFile(files.aiCache, {});
    Object.entries(aiCache || {}).forEach(([key, v]) => {
      if (!v?.value) return;
      db.prepare(
        `INSERT INTO ai_cache (key, created_at, value) VALUES (?, ?, ?) ON CONFLICT(key) DO NOTHING`
      ).run(key, v.at || Date.now(), JSON.stringify(v.value));
      imported.aiCache++;
    });

    metaSet('imported_json', 'done');
    metaSet('imported_at', nowIso());
    metaSet('imported_counts', JSON.stringify(imported));
  });

  run();

  // Keep the originals as backups rather than deleting them.
  for (const file of Object.values(files)) {
    try {
      if (fs.existsSync(file)) fs.renameSync(file, `${file}.backup`);
    } catch {
      /* leave it in place if it cannot be renamed */
    }
  }

  const total = Object.values(imported).reduce((a, b) => a + b, 0);
  if (total > 0) {
    // eslint-disable-next-line no-console
    console.log(`[nima] imported ${total} records from the old JSON files into ${path.basename(DB_PATH)}`);
  }
}

// ------------------------------------------------------------- holdings
function upsertHoldingRow(h) {
  const cash = h.cash || h.is_cash ? 1 : 0;
  getDbRaw()
    .prepare(
      `INSERT INTO holdings (id, coin_id, name, symbol, image, buy_price, amount, is_cash, sleeve, added_at, updated_at)
       VALUES (@id, @coin_id, @name, @symbol, @image, @buy_price, @amount, @is_cash, @sleeve, @added_at, @updated_at)
       ON CONFLICT(id) DO UPDATE SET
         coin_id = excluded.coin_id, name = excluded.name, symbol = excluded.symbol, image = excluded.image,
         buy_price = excluded.buy_price, amount = excluded.amount, is_cash = excluded.is_cash,
         sleeve = excluded.sleeve, updated_at = excluded.updated_at`
    )
    .run({
      id: h.id || `${h.coinId || h.coin_id}-${Date.now()}`,
      coin_id: h.coinId || h.coin_id,
      name: h.name ?? null,
      symbol: (h.symbol || '').toUpperCase(),
      image: h.image ?? null,
      buy_price: Number.isFinite(Number(h.buyPrice ?? h.buy_price)) ? Number(h.buyPrice ?? h.buy_price) : null,
      amount: Number.isFinite(Number(h.amount)) ? Number(h.amount) : null,
      is_cash: cash,
      sleeve: cash ? 'cash' : h.sleeve || 'investment',
      added_at: h.addedAt || h.added_at || nowIso(),
      updated_at: nowIso(),
    });
}

function holdingToApi(row) {
  return {
    id: row.id,
    coinId: row.coin_id,
    name: row.name,
    symbol: row.symbol,
    image: row.image,
    buyPrice: row.buy_price,
    amount: row.amount,
    cash: Boolean(row.is_cash),
    sleeve: row.sleeve || (row.is_cash ? 'cash' : 'investment'),
    addedAt: row.added_at,
  };
}

// --------------------------------------------------------------- alerts
function insertAlertRow(a) {
  getDbRaw()
    .prepare(
      `INSERT INTO alerts (id, coin_id, name, symbol, image, target, direction, note, triggered, triggered_at, triggered_by, created_at)
       VALUES (@id, @coin_id, @name, @symbol, @image, @target, @direction, @note, @triggered, @triggered_at, @triggered_by, @created_at)
       ON CONFLICT(id) DO UPDATE SET
         target = excluded.target, direction = excluded.direction, note = excluded.note,
         triggered = excluded.triggered, triggered_at = excluded.triggered_at, triggered_by = excluded.triggered_by`
    )
    .run({
      id: a.id || `${a.coinId}-${Date.now()}`,
      coin_id: a.coinId || a.coin_id,
      name: a.name ?? null,
      symbol: (a.symbol || '').toUpperCase(),
      image: a.image ?? null,
      target: Number(a.target),
      direction: a.direction === 'below' ? 'below' : 'above',
      note: a.note ?? null,
      triggered: a.triggered ? 1 : 0,
      triggered_at: a.triggeredAt || a.triggered_at || null,
      triggered_by: a.triggeredBy || a.triggered_by || null,
      created_at: a.createdAt || a.created_at || nowIso(),
    });
}

function alertToApi(row) {
  return {
    id: row.id,
    coinId: row.coin_id,
    name: row.name,
    symbol: row.symbol,
    image: row.image,
    target: row.target,
    direction: row.direction,
    note: row.note,
    triggered: Boolean(row.triggered),
    triggeredAt: row.triggered_at,
    triggeredBy: row.triggered_by,
    createdAt: row.created_at,
  };
}

// -------------------------------------------------------------- journal
function insertJournalRow(e) {
  getDbRaw()
    .prepare(
      `INSERT INTO journal (id, created_at, updated_at, source, asset, coin_id, symbol, timeframe, warning,
                            buy_sell, long_short, outcome, outcome_source, result_r, mae, mfe, resolution, note,
                            pnl_usdt, balance_after, settled_at)
       VALUES (@id, @created_at, @updated_at, @source, @asset, @coin_id, @symbol, @timeframe, @warning,
               @buy_sell, @long_short, @outcome, @outcome_source, @result_r, @mae, @mfe, @resolution, @note,
               @pnl_usdt, @balance_after, @settled_at)
       ON CONFLICT(id) DO UPDATE SET
         updated_at = excluded.updated_at, outcome = excluded.outcome, outcome_source = excluded.outcome_source,
         result_r = excluded.result_r, mae = excluded.mae, mfe = excluded.mfe,
         resolution = excluded.resolution, note = excluded.note, warning = excluded.warning,
         buy_sell = excluded.buy_sell, long_short = excluded.long_short, created_at = excluded.created_at,
         pnl_usdt = excluded.pnl_usdt, balance_after = excluded.balance_after, settled_at = excluded.settled_at`
    )
    .run({
      id: String(e.id ?? Date.now()),
      created_at: e.createdAt || nowIso(),
      updated_at: e.updatedAt || nowIso(),
      source: e.source ?? null,
      asset: e.asset ?? null,
      coin_id: e.coinId ?? null,
      symbol: e.symbol ?? null,
      timeframe: e.timeframe ?? null,
      warning: e.warning ?? null,
      buy_sell: j(e.buy_sell),
      long_short: j(e.long_short),
      outcome: e.outcome ?? 'open',
      outcome_source: e.outcomeSource ?? null,
      result_r: Number.isFinite(Number(e.resultR)) ? Number(e.resultR) : null,
      mae: Number.isFinite(Number(e.mae)) ? Number(e.mae) : null,
      mfe: Number.isFinite(Number(e.mfe)) ? Number(e.mfe) : null,
      resolution: j(e.resolution),
      note: e.note ?? null,
      pnl_usdt: Number.isFinite(Number(e.pnlUsdt)) ? Number(e.pnlUsdt) : null,
      balance_after: Number.isFinite(Number(e.balanceAfter)) ? Number(e.balanceAfter) : null,
      settled_at: e.settledAt ?? null,
    });
}

function journalToApi(row) {
  return {
    id: row.id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    source: row.source,
    asset: row.asset,
    coinId: row.coin_id,
    symbol: row.symbol,
    timeframe: row.timeframe,
    warning: row.warning,
    buy_sell: unj(row.buy_sell),
    long_short: unj(row.long_short),
    outcome: row.outcome,
    outcomeSource: row.outcome_source,
    resultR: row.result_r,
    mae: row.mae,
    mfe: row.mfe,
    resolution: unj(row.resolution),
    note: row.note,
    pnlUsdt: row.pnl_usdt,
    balanceAfter: row.balance_after,
    settledAt: row.settled_at,
  };
}

// =============================================================== public API

export function ensureDb() {
  getDb();
  return { path: DB_PATH };
}

// ---- state (watch list / portfolio / alerts) --------------------------------
export function readState() {
  const d = getDb();
  return {
    watchlist: d
      .prepare('SELECT * FROM watchlist ORDER BY position ASC, added_at ASC')
      .all()
      .map((r) => ({ id: r.coin_id, name: r.name, symbol: r.symbol, image: r.image })),
    portfolio: d.prepare('SELECT * FROM holdings ORDER BY added_at ASC').all().map(holdingToApi),
    alerts: d.prepare('SELECT * FROM alerts ORDER BY created_at DESC').all().map(alertToApi),
    updatedAt: metaGet('state_updated_at'),
  };
}

/**
 * Replace one collection wholesale. The client sends the full array, which keeps
 * the existing sync contract while the DB stays the source of truth.
 */
export function writeStateKey(key, value) {
  const d = getDb();
  const list = Array.isArray(value) ? value : [];

  const tx = d.transaction(() => {
    if (key === 'watchlist') {
      d.prepare('DELETE FROM watchlist').run();
      list.forEach((c, i) => {
        d.prepare(
          `INSERT INTO watchlist (coin_id, name, symbol, image, position, added_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        ).run(c.id, c.name ?? null, (c.symbol || '').toUpperCase(), c.image ?? null, i, nowIso());
      });
    } else if (key === 'portfolio') {
      const keep = new Set(list.map((h) => h.id).filter(Boolean));
      for (const row of d.prepare('SELECT id FROM holdings').all()) {
        if (!keep.has(row.id)) d.prepare('DELETE FROM holdings WHERE id = ?').run(row.id);
      }
      list.forEach(upsertHoldingRow);
    } else if (key === 'alerts') {
      const keep = new Set(list.map((a) => a.id).filter(Boolean));
      for (const row of d.prepare('SELECT id FROM alerts').all()) {
        if (!keep.has(row.id)) d.prepare('DELETE FROM alerts WHERE id = ?').run(row.id);
      }
      list.forEach(insertAlertRow);
    } else {
      throw new Error(`unknown state key: ${key}`);
    }
    metaSet('state_updated_at', nowIso());
  });

  tx();
  return readState();
}

// ---- journal ---------------------------------------------------------------
export function listJournal() {
  return getDb().prepare('SELECT * FROM journal ORDER BY created_at DESC').all().map(journalToApi);
}

export function addJournalEntry(entry) {
  const id = String(Date.now());
  insertJournalRow({ ...entry, id, createdAt: nowIso() });
  return getJournalEntry(id);
}

export function getJournalEntry(id) {
  const row = getDb().prepare('SELECT * FROM journal WHERE id = ?').get(String(id));
  return row ? journalToApi(row) : null;
}

export function patchJournalEntry(id, patch) {
  const current = getJournalEntry(id);
  if (!current) return null;
  insertJournalRow({ ...current, ...patch, id: String(id), updatedAt: nowIso() });
  return getJournalEntry(id);
}

export function deleteJournalEntry(id) {
  getDb().prepare('DELETE FROM journal WHERE id = ?').run(String(id));
  return { deleted: String(id) };
}

// ---- news ratings ----------------------------------------------------------
export function getNewsRatings() {
  const rows = getDb().prepare('SELECT * FROM news_ratings').all();
  const map = {};
  for (const r of rows) {
    map[r.title] = { title: r.title, date: r.date, source: r.source, coin: r.coin, sentiment: r.sentiment, reason: r.reason };
  }
  return map;
}

export function putNewsRatings(ratings) {
  const d = getDb();
  const tx = d.transaction(() => {
    for (const r of ratings) {
      if (!r?.title) continue;
      d.prepare(
        `INSERT INTO news_ratings (title, date, source, coin, sentiment, reason, rated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(title) DO UPDATE SET coin = excluded.coin, sentiment = excluded.sentiment,
           reason = excluded.reason, rated_at = excluded.rated_at`
      ).run(r.title, r.date ?? null, r.source ?? null, r.coin ?? null, r.sentiment ?? null, r.reason ?? null, nowIso());
    }
    // keep the newest 800 headlines
    d.prepare(
      `DELETE FROM news_ratings WHERE title NOT IN (
         SELECT title FROM news_ratings ORDER BY date DESC LIMIT 800)`
    ).run();
  });
  tx();
}

// ---- AI result cache -------------------------------------------------------
export function aiCacheGet(key, ttlMs) {
  const row = getDb().prepare('SELECT created_at, value FROM ai_cache WHERE key = ?').get(key);
  if (!row) return null;
  if (Date.now() - row.created_at > ttlMs) return null;
  return { value: unj(row.value), at: row.created_at };
}

export function aiCacheSet(key, value) {
  getDb()
    .prepare(
      `INSERT INTO ai_cache (key, created_at, value) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET created_at = excluded.created_at, value = excluded.value`
    )
    .run(key, Date.now(), JSON.stringify(value));
  return value;
}

export function aiCacheDrop(prefix) {
  const info = getDb().prepare('DELETE FROM ai_cache WHERE key LIKE ?').run(`${prefix}%`);
  return info.changes;
}

// ---- spend -----------------------------------------------------------------
function rates() {
  return {
    input: Number(process.env.NIMA_USD_PER_MTOK_IN || 15),
    output: Number(process.env.NIMA_USD_PER_MTOK_OUT || 75),
    cheapInput: Number(process.env.NIMA_USD_PER_MTOK_IN_FAST || 1),
    cheapOutput: Number(process.env.NIMA_USD_PER_MTOK_OUT_FAST || 5),
  };
}

export function recordSpend({ label, model, usage, cheap = false }) {
  if (!usage) return null;
  const r = rates();
  const inTok =
    (usage.input_tokens || 0) +
    (usage.cache_creation_input_tokens || 0) +
    (usage.cache_read_input_tokens || 0) * 0.1;
  const outTok = usage.output_tokens || 0;
  const usd =
    (inTok / 1e6) * (cheap ? r.cheapInput : r.input) + (outTok / 1e6) * (cheap ? r.cheapOutput : r.output);
  const day = new Date().toISOString().slice(0, 10);

  getDb()
    .prepare(
      `INSERT INTO spend (day, label, model, calls, input_tokens, output_tokens, usd)
       VALUES (?, ?, ?, 1, ?, ?, ?)
       ON CONFLICT(day, label) DO UPDATE SET
         calls = calls + 1,
         input_tokens = input_tokens + excluded.input_tokens,
         output_tokens = output_tokens + excluded.output_tokens,
         usd = usd + excluded.usd,
         model = excluded.model`
    )
    .run(day, label || 'other', model || null, usage.input_tokens || 0, outTok, usd);

  return { usd: Number(usd.toFixed(4)), model, label };
}

export function readSpend() {
  const d = getDb();
  const day = new Date().toISOString().slice(0, 10);
  const month = day.slice(0, 7);

  const todayRows = d.prepare('SELECT label, calls, usd FROM spend WHERE day = ?').all(day);
  const byLabel = {};
  let todayUsd = 0;
  let todayCalls = 0;
  for (const r of todayRows) {
    byLabel[r.label] = { calls: r.calls, usd: Number(r.usd.toFixed(4)) };
    todayUsd += r.usd;
    todayCalls += r.calls;
  }

  const m = d
    .prepare('SELECT COALESCE(SUM(usd),0) usd, COALESCE(SUM(calls),0) calls FROM spend WHERE day LIKE ?')
    .get(`${month}%`);

  const history = d
    .prepare(
      'SELECT day, SUM(usd) usd, SUM(calls) calls FROM spend GROUP BY day ORDER BY day DESC LIMIT 14'
    )
    .all()
    .map((r) => ({ date: r.day, usd: Number(r.usd.toFixed(4)), calls: r.calls }));

  return {
    date: day,
    today: { calls: todayCalls, usd: Number(todayUsd.toFixed(4)), byLabel },
    month: { calls: m.calls, usd: Number(m.usd.toFixed(4)) },
    history,
  };
}

// ---- settings --------------------------------------------------------------
export function getSettings() {
  const rows = getDb().prepare('SELECT key, value FROM settings').all();
  const out = {};
  for (const r of rows) out[r.key] = unj(r.value, r.value);
  return out;
}

export function setSettings(patch) {
  const d = getDb();
  const tx = d.transaction(() => {
    for (const [key, value] of Object.entries(patch || {})) {
      d.prepare(
        `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      ).run(key, JSON.stringify(value), nowIso());
    }
  });
  tx();
  return getSettings();
}

// ---- chart drawings --------------------------------------------------------
export function listDrawings(symbol, timeframe) {
  const d = getDb();
  const rows = timeframe
    ? d.prepare('SELECT * FROM drawings WHERE symbol = ? AND timeframe = ? ORDER BY created_at ASC').all(symbol, timeframe)
    : d.prepare('SELECT * FROM drawings WHERE symbol = ? ORDER BY created_at ASC').all(symbol);
  return rows.map((r) => ({
    id: r.id,
    symbol: r.symbol,
    timeframe: r.timeframe,
    kind: r.kind,
    points: unj(r.points, []),
    style: unj(r.style, {}),
    label: r.label,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

const DRAWING_POINTS_REQUIRED = { trendline: 2, level: 1, channel: 3, rect: 2, fib: 2 };

export function saveDrawing(drawing) {
  // Validate geometry before it reaches the database. A drawing with a missing or
  // non-numeric coordinate would otherwise render at price 0 and wreck the chart's
  // price scale, so it is rejected at the door.
  // Note: Number(null) and Number('') are both 0, so a plain isFinite check would
  // accept empty coordinates and place the drawing at price 0.
  const numeric = (v) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
  const points = (drawing.points || [])
    .filter((p) => p && numeric(p.t) && numeric(p.p))
    .map((p) => ({ t: Number(p.t), p: Number(p.p) }));

  const need = DRAWING_POINTS_REQUIRED[drawing.kind];
  if (!need) throw new Error(`unknown drawing kind: ${drawing.kind}`);
  if (points.length < need) {
    throw new Error(`${drawing.kind} needs ${need} valid point(s), got ${points.length}`);
  }
  drawing = { ...drawing, points };

  const id = drawing.id || `d-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  getDb()
    .prepare(
      `INSERT INTO drawings (id, symbol, timeframe, kind, points, style, label, created_at, updated_at)
       VALUES (@id, @symbol, @timeframe, @kind, @points, @style, @label, @created_at, @updated_at)
       ON CONFLICT(id) DO UPDATE SET points = excluded.points, style = excluded.style,
         label = excluded.label, timeframe = excluded.timeframe, updated_at = excluded.updated_at`
    )
    .run({
      id,
      symbol: String(drawing.symbol || '').toUpperCase(),
      timeframe: drawing.timeframe || '4h',
      kind: drawing.kind,
      points: JSON.stringify(drawing.points || []),
      style: JSON.stringify(drawing.style || {}),
      label: drawing.label ?? null,
      created_at: drawing.createdAt || nowIso(),
      updated_at: nowIso(),
    });
  return id;
}

export function deleteDrawing(id) {
  getDb().prepare('DELETE FROM drawings WHERE id = ?').run(id);
  return { deleted: id };
}

export function clearDrawings(symbol, timeframe) {
  const info = timeframe
    ? getDb().prepare('DELETE FROM drawings WHERE symbol = ? AND timeframe = ?').run(symbol, timeframe)
    : getDb().prepare('DELETE FROM drawings WHERE symbol = ?').run(symbol);
  return { deleted: info.changes };
}

// ---- assistant conversation ------------------------------------------------
export function listChat(thread = 'main', limit = 200) {
  return getDb()
    .prepare('SELECT * FROM chat_messages WHERE thread = ? ORDER BY id ASC LIMIT ?')
    .all(thread, limit)
    .map((r) => ({
      id: r.id,
      role: r.role,
      content: r.content,
      tools: unj(r.tools, null),
      createdAt: r.created_at,
    }));
}

export function addChatMessage({ thread = 'main', role, content, tools = null }) {
  const info = getDb()
    .prepare('INSERT INTO chat_messages (thread, role, content, tools, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(thread, role, String(content ?? ''), tools ? JSON.stringify(tools) : null, nowIso());
  return { id: info.lastInsertRowid };
}

export function clearChat(thread = 'main') {
  const info = getDb().prepare('DELETE FROM chat_messages WHERE thread = ?').run(thread);
  return { deleted: info.changes };
}

// ---- equity history --------------------------------------------------------
/**
 * Record total equity (USDT budget + market value of holdings). One row per hour
 * is plenty; more frequent calls update the current hour instead of piling up.
 */
export function recordEquity({ budget, deployed, pnl }) {
  const b = Number(budget) || 0;
  const d = Number(deployed) || 0;
  const hour = new Date().toISOString().slice(0, 13); // yyyy-mm-ddThh
  getDb()
    .prepare(
      `INSERT INTO equity_snapshots (taken_at, budget, deployed, equity, pnl)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(taken_at) DO UPDATE SET budget = excluded.budget, deployed = excluded.deployed,
         equity = excluded.equity, pnl = excluded.pnl`
    )
    .run(hour, b, d, b + d, Number.isFinite(Number(pnl)) ? Number(pnl) : null);
  return equityStats();
}

/** Peak equity and the drawdown from it, used to drive the de-risking ladder. */
export function equityStats() {
  const d = getDb();
  const rows = d
    .prepare('SELECT taken_at, budget, deployed, equity, pnl FROM equity_snapshots ORDER BY taken_at ASC')
    .all();
  if (!rows.length) return { samples: 0, current: null, peak: null, drawdownPercent: 0, history: [] };

  let peak = 0;
  for (const r of rows) peak = Math.max(peak, r.equity);
  const current = rows[rows.length - 1];
  const drawdownPercent = peak > 0 ? ((peak - current.equity) / peak) * 100 : 0;

  return {
    samples: rows.length,
    current: { at: current.taken_at, equity: current.equity, budget: current.budget, deployed: current.deployed },
    peak,
    drawdownPercent: Number(drawdownPercent.toFixed(2)),
    history: rows.slice(-180).map((r) => ({ at: r.taken_at, equity: Number(r.equity.toFixed(2)) })),
  };
}

// ---- housekeeping ----------------------------------------------------------
export function dbInfo() {
  const d = getDb();
  const count = (table) => d.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n;
  let sizeBytes = 0;
  try {
    sizeBytes = fs.statSync(DB_PATH).size;
  } catch {
    /* ignore */
  }
  return {
    path: DB_PATH,
    sizeBytes,
    engine: `SQLite ${d.prepare('select sqlite_version() v').get().v} (better-sqlite3, WAL)`,
    importedFromJson: metaGet('imported_json') === 'done',
    importedAt: metaGet('imported_at'),
    importedCounts: unj(metaGet('imported_counts'), null),
    tables: {
      holdings: count('holdings'),
      watchlist: count('watchlist'),
      alerts: count('alerts'),
      journal: count('journal'),
      drawings: count('drawings'),
      news_ratings: count('news_ratings'),
      ai_cache: count('ai_cache'),
      settings: count('settings'),
      spend: count('spend'),
    },
  };
}

/** Simple file-copy backup, safe while WAL is active. */
export function backupDb() {
  const d = getDb();
  const dir = path.join(DATA_DIR, 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, `nima-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
  d.exec('VACUUM');
  fs.copyFileSync(DB_PATH, target);
  // keep the 10 most recent
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.db')).sort().reverse();
  files.slice(10).forEach((f) => {
    try {
      fs.unlinkSync(path.join(dir, f));
    } catch {
      /* ignore */
    }
  });
  return { backup: target };
}
