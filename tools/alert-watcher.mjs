// Background alert watcher — runs from a Windows Scheduled Task so alerts fire
// even when Nima is closed.
//
// Reads and writes the same SQLite database the app uses (WAL mode makes that
// safe), so an alert triggered here shows as triggered in the UI and vice versa.
// Toasts are raised through a short PowerShell call because that is the only way
// to reach the Windows notification API.

import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(here);
process.chdir(root);

const dbPath = process.env.NIMA_DB || path.join(root, 'data', 'nima.db');
const logFile = path.join(root, 'data', 'alert-watcher.log');

function log(message) {
  const line = `${new Date().toISOString().replace('T', ' ').slice(0, 19)}  ${message}\n`;
  try {
    fs.appendFileSync(logFile, line);
    // keep the log small
    const text = fs.readFileSync(logFile, 'utf8').split('\n');
    if (text.length > 500) fs.writeFileSync(logFile, text.slice(-200).join('\n'));
  } catch {
    /* logging is best effort */
  }
}

function toast(title, message) {
  return new Promise((resolve) => {
    const ps = `
      [void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
      [void][Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom, ContentType = WindowsRuntime]
      $t = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)
      $x = $t.GetElementsByTagName('text')
      $x.Item(0).AppendChild($t.CreateTextNode(${JSON.stringify(title)})) | Out-Null
      $x.Item(1).AppendChild($t.CreateTextNode(${JSON.stringify(message)})) | Out-Null
      $id = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'
      [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($id).Show([Windows.UI.Notifications.ToastNotification]::new($t))
    `;
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps],
      { windowsHide: true, timeout: 20000 },
      (err) => {
        if (err) log(`toast failed: ${err.message.split('\n')[0]}`);
        resolve();
      }
    );
  });
}

async function fetchPrices(ids) {
  const url = `https://api.coingecko.com/api/v3/simple/price?ids=${ids.join(',')}&vs_currencies=usd`;
  const res = await fetch(url, {
    headers: { accept: 'application/json', 'user-agent': 'Nima-alert-watcher/1.0' },
  });
  if (!res.ok) throw new Error(`price fetch ${res.status}`);
  return res.json();
}

async function main() {
  if (!fs.existsSync(dbPath)) {
    log('database not found — open Nima once to create it');
    return;
  }

  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('busy_timeout = 4000'); // wait rather than fail if the app is writing

  try {
    const active = db.prepare('SELECT * FROM alerts WHERE triggered = 0').all();
    if (!active.length) return;

    const ids = [...new Set(active.map((a) => a.coin_id))];
    let prices;
    try {
      prices = await fetchPrices(ids);
    } catch (err) {
      log(`price fetch failed: ${err.message}`);
      return;
    }

    const mark = db.prepare(
      "UPDATE alerts SET triggered = 1, triggered_at = ?, triggered_by = 'background-watcher' WHERE id = ?"
    );

    for (const a of active) {
      const price = prices?.[a.coin_id]?.usd;
      if (!Number.isFinite(price)) continue;
      const hit = a.direction === 'below' ? price <= a.target : price >= a.target;
      if (!hit) continue;

      const verb = a.direction === 'below' ? 'fell below' : 'rose above';
      const message = `${a.symbol} ${verb} ${a.target}. Now ${Number(price.toPrecision(8))}.`;
      mark.run(new Date().toISOString(), a.id);
      log(`TRIGGERED ${message}`);
      // eslint-disable-next-line no-await-in-loop
      await toast(`Nima alert — ${a.symbol}`, message);
    }
  } finally {
    db.close();
  }
}

main().catch((err) => log(`watcher error: ${err.message}`));
