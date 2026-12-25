# Crypto Trade Panel (Trade 2) — Anthropic

A local AI‑assisted crypto trading/analysis panel. A Node backend pulls market data,
computes indicators, runs an agent + backtester, stores state in SQLite, and an LLM
explains/scores setups; a Vite/React front end renders it.

## Built with
- **Frontend:** React 18 + Vite + Tailwind CSS 3.
- **Backend:** Node.js (ESM) in `server/` — `agent.js`, `backtest.js`, `indicators.js`, `candles.js`, `marketdata.js`, `dominance.js`, `learn.js`, `cache.js`, `db.js` (`better-sqlite3`), `routes/`; HTTP via `undici`.
- **AI:** `@anthropic-ai/sdk` (Anthropic Messages protocol).

## How to run
```bash
npm install
npm run dev            # Vite front end
# backend: start-nima.bat / launch-app.ps1 / launch-nima.vbs (Windows launchers)
```
Node ignores the Windows system proxy, so the AI calls are routed through `HTTPS_PROXY` (local VPN/proxy) or they return 403.

## How to change things
- UI: `src/`. Trading/analysis logic + API: `server/` (indicators, agent, backtest, routes).

## ⚠️ Do NOT touch / never commit
- `.env` — it holds a **live API key**. `data/` holds the SQLite DB + trade state.
- `node_modules/`, `dist/`.

## Handoff
- **Secrets:** `Desktop/ALL-SECRETS.md` §5 (live `sk-ant-` Anthropic key). **Backup:** `Desktop/_BACKUPS/Projects-Trade2_20261108.zip`.

---

### Built by Nima Zare

**Nima Zare** — Full-Stack Developer & Product Builder · Shiraz, Iran · remote worldwide

- Portfolio: [nimabuild.podu.dev](https://nimabuild.podu.dev/)
- GitHub: [@nima1991zare](https://github.com/nima1991zare)
- LinkedIn: [nima-zare-dev](https://www.linkedin.com/in/nima-zare-dev/)
- Email: nima1991zare@gmail.com
