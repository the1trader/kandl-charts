# Kandl Charts — Mandatory Engineering, Candle Integrity & Safe Deploy Rules

> Applies automatically to EVERY AI coding session touching `kandl-charts/`.
> Owner directive (2026-12-17): follow this workflow every single time without asking.

## 1. Candle Accuracy & Zero-Regression Gate (Non-Negotiable)

Traders depend on Kandl Charts candles — candle graphics and OHLC aggregation must never ship broken.
Before ANY commit or deploy, run and verify ALL checks pass with 0 errors and 0 warnings:

```bash
cd /Users/myominkhant/Desktop/school-works/kandl-charts
npm --prefix apps/hub run typecheck
npm --prefix apps/hub run test
npm --prefix apps/web run typecheck
npm --prefix apps/web run lint -- --max-warnings=0
npm --prefix apps/web run test
npm --prefix apps/web run build
```

Critical invariants to preserve:
- `CANDLE_SESSION_ALIGNMENT=ny_close` (17:00 America/New_York with automatic US DST) across 4H, 1D, and 1W buckets (`apps/hub/src/services/barAggregator.ts` & `apps/web/src/pages/trading/utils.ts`).
- Forming `1W` candle healing from `1D` bars on ingest and startup.
- Clean `1D`/`1W` crosshair & X-axis dates (`chartFormatters.ts`).

## 2. Production Deploy Workflow (Every Time)

1. **Secrets audit:** Never commit `.env` or hardcode tokens (`CTRADER_*`, `TELEGRAM_*`, `ACCESS_TOKENS`, `BRIDGE_TOKEN`).
2. **Git push → Vercel Production:** Push to `origin/main`. Vercel project `thomas108s-projects/kandl-charts` (`https://kandl-charts.vercel.app`) auto-builds `apps/web/dist` with `VITE_HUB_URL=https://kandl-charts.fly.dev` and `VITE_ADAPTER=kandl`.
3. **Fly.io Hub deploy (whenever `apps/hub`, `deploy/Dockerfile`, or `fly.toml` changed):**
   ```bash
   ~/.fly/bin/flyctl deploy --ha=false --remote-only --yes
   ```
4. **Live post-deploy verification:**
   - Check `curl -sS https://kandl-charts.fly.dev/api/health` → confirm `"ok":true`, `"bridgeConnected":true`, `"telegramConfigured":true`, `"telegramBotUsername":"kandlchartsbot"`, and (on market days) `"staleCount":0`.
   - Confirm Vercel deployment reaches `● Ready` and CSP `connect-src` includes `https://kandl-charts.fly.dev` and `wss://kandl-charts.fly.dev`.

## 3. Hard Cost Guardrails (Keep Near \$0)

- **ALWAYS** pass `--ha=false` on `flyctl deploy` (keep strictly **1 machine** — never spawn a 2nd standby HA machine).
- **NEVER** allocate a dedicated IPv4 on Fly.io (\$2/mo extra). Keep shared IPv4 + IPv6 (\$0/mo).
- Keep VM at `shared-cpu-1x` (`256mb` + `256mb` swap) and `kandl_data` volume at `1gb`.
- Keep `TELEGRAM_POLL_ENABLED=0` in local `.env` and `TELEGRAM_POLL_ENABLED=1` in `fly.toml` so only the production Hub polls `@kandlchartsbot` (prevents HTTP 409 conflicts).

## 4. Telegram Bot Rules (`@kandlchartsbot`)

- Personal price & drawing alerts must ONLY be delivered to the alert owner's verified `chat_id` (`telegram_links`) — never broadcast alerts across users.
- Owner broadcasts (`POST /api/admin/telegram/broadcast` or `/broadcast`) must remain strictly admin-gated, respect `/promo off` and `/stop`, and soft-deactivate blocked chats (`403`).
