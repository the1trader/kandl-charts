# Kandl — Self-Hosted Live Market Terminal

Self-hosted real-time charting terminal built on TradingView Lightweight Charts™, driven by a single Exness MT5 socket bridge and fanned out to any browser or mobile device over WebSockets — with server-side synced drawings and 24/7 Telegram alerts.

## Architecture

1. **MT5 Bridge EA (`mt5/KandlBridge.mq5`)** — Runs inside MetaTrader 5 (Mac Wine for dev, Linux Wine+Xvfb or Windows x86 node for 24/7 prod). Auto-resolves broker suffixes (`XAUUSDz` on Exness Zero, `XAUUSDm`, etc.) and publishes ticks + historical bars for the Hub to read. It is **read-only** — it never calls any trade function, so it is safe on an **investor (read-only) login**.
2. **Fan-Out Hub (`apps/hub`)** — Node.js + TypeScript + built-in SQLite (`WAL`). Aggregates ticks into `1m`–`1w` OHLC candles, paginates history, fans out quotes/bars to N browser/mobile clients over `/ws/market`, persists drawings/templates via `/api/storage/*`, and fires 24/7 Telegram alerts whenever price crosses an alert-enabled chart drawing or price alert.
3. **Web Terminal (`apps/web`)** — Custom `OpenChartsAdapter` (`src/adapter/kandl-hub.ts`) wired into Lightweight Charts v4 with drawing tools, indicators, watchlist, and Telegram alert management.

### Bridge transports

Investor / read-only MT5 logins are **not allowed to call `Socket*`** — the
terminal returns `4014 ERR_FUNCTION_NOT_ALLOWED`. Two transports are supported:

| `BRIDGE_TRANSPORT` | How it works | Needs |
|---|---|---|
| `file` (default) | EA writes `kandl_status.txt`, `kandl_quotes.txt` and `kandl_hist_<SYM>_<TF>.csv` into `MQL5/Files`; the Hub tails them | Read-only login ✅ |
| `http` | Remote VPS Hub receives ticks/bars at `POST /api/bridge/ingest` from `npm --prefix apps/hub run relay` on your MT5 host | Read-only login + `BRIDGE_TOKEN` ✅ |
| `tcp` | EA opens a TCP socket to the Hub (`BRIDGE_PORT`) and streams NDJSON | Trading-enabled login + "Allow DLL imports" |

The file transport publishes:

```
kandl_status.txt           account / server / symbol mapping (rewritten periodically)
kandl_quotes.txt           SYMBOL|bid|ask|time_msc          (rewritten on every tick)
kandl_hist_<SYM>_<TF>.csv  time,open,high,low,close,volume   (oldest first)
kandl_symbols.txt          full broker symbol list (diagnostics)
```

The Hub locates `MQL5/Files` automatically inside the macOS Wine bottle; set
`BRIDGE_FILE_DIR` on a VPS / Windows host.


## Quick Start on Mac

1. Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```
   Set `BRIDGE_TOKEN` and (optionally) `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID`.
   For quick UI testing before MT5 is open, set `SIM_FALLBACK=1`.

2. Start the Hub + Web dev servers:
   ```bash
   npm run dev
   ```
   Open `http://localhost:5173`.

3. Attach `KandlBridge.mq5` in MetaTrader 5:
   - Open `/Applications/MetaTrader 5.app`, log into your Exness MT5 Zero server (`Exness-MT5Real8` — consider creating an **Investor / read-only password** for data-only terminals).
   - Open MetaEditor (`F4` in MT5), compile `Experts/KandlBridge.mq5`, and attach it to any chart (`XAUUSDz` M1) with **Algo Trading** enabled and `InpBridgeToken` matching `.env`.

## Deploying to a Free / Linux VPS (Oracle Cloud & ClawCloud)

- **What "free VPS with a GitHub account" usually refers to:**
  1. **ClawCloud Run** — GitHub accounts >180 days old get **$5/month free credit** (no card) for Docker containers (runs the Hub + SQLite volume 24/7).
  2. **GitHub Codespaces** — **120 core-hours/month** free, but auto-sleeps after 30 min idle (good for testing, *not* 24/7).
  3. **Oracle Cloud Always Free** — Up to **4 ARM Ampere OCPUs / 24 GB RAM** (or **2 AMD E2.1.Micro x86_64 1 GB** VMs) genuinely 24/7 free (card required for identity check; idle <20% CPU/network over 7 days can be reclaimed).
- **Split-node architecture (recommended for ARM64 / ClawCloud / Oracle Cloud):**
  - Run `docker compose up -d` (`BRIDGE_TRANSPORT=http`, strong `BRIDGE_TOKEN`, `ACCESS_TOKENS`, `ALLOWED_ORIGINS`) on **Oracle Cloud ARM** or **ClawCloud Run** to serve all browsers/phones + run 24/7 Telegram alerts.
  - Run Exness MT5 (with your **read-only Investor password**) on an x86_64 box or your Mac, and run the lightweight relay:
    ```bash
    REMOTE_HUB_URL=https://hub.yourdomain.com BRIDGE_TOKEN=your-secret npm --prefix apps/hub run relay
    ```
  - If your VPS is **x86_64 Ubuntu** (`VM.Standard.E2.1.Micro` or any KVM x86 VPS), you can run both Wine+Xvfb+MT5 and the Hub on the same box (`BRIDGE_TRANSPORT=file`).

## Attribution

Charting canvas is powered by TradingView Lightweight Charts™ (Apache 2.0). Keep `attributionLogo: true` and the `NOTICE` file intact if redistributing or hosting for community members.
