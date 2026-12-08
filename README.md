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

## Deploying to Linux VPS / Oracle Cloud

- **Important architecture note for Oracle Cloud:** MetaTrader 5 under Wine requires **x86_64**.
  - If your Oracle Cloud VM is **x86_64 (AMD/Intel)**, you can run both `docker compose up -d` (Hub + Caddy HTTPS) and Wine+Xvfb+MT5 on the same server.
  - If your Oracle Cloud VM is **ARM (`aarch64` Ampere)**, run `docker compose up -d` on Oracle Cloud for the Hub + multi-device fan-out, and run MT5 on any x86 machine/Mac connected to `BRIDGE_PORT` (`18080`) over an SSH tunnel or WireGuard.

## Attribution

Charting canvas is powered by TradingView Lightweight Charts™ (Apache 2.0). Keep `attributionLogo: true` and the `NOTICE` file intact if redistributing or hosting for community members.
