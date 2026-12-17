# Kandl user system + hosting design (2026-12-18)

Thomas's direction: intuitive UX in our own way, professional feeling,
design the user-acceptance system properly instead of bolting a sign-up
form onto nothing.

## What is wrong today

- Production (`main`) needs Thomas's personal Fly.io access key to connect.
  That is an owner key, not a user system. Nobody else can be accepted.
- Preview (`kandl-integration`) has a real sign-up form + hub account code,
  but no hub behind the preview, so sign-up dead-ends at "hub unavailable".
- `main` and `kandl-integration` diverged in parallel (Telegram
  verification, Binance stream, Access Key login on main; settings/replay/
  logo/landing/auth on integration). They must merge deliberately with
  conflict review per file, then one branch becomes the product.

## Target architecture

```
Visitor ──► Vercel (static web: landing / + chart /chart)
              │  HTTPS + WSS, VITE_HUB_URL=https://hub.<domain>
              ▼
         Oracle Cloud VM (Thomas's account, always-free ARM if available)
              Caddy (auto-TLS) ──► kandl-hub (Docker, existing deploy/)
              ├─ One upstream feed (cTrader / MT5 bridge / Binance)
              ├─ Fan-out: one stream in, many users out (provider sees one)
              ├─ SQLite on persistent volume: users, sessions, drawings,
              │  templates, alerts, watchlists, prefs, telegram links
              ├─ Candle history cache (bar replay + fast first paint)
              └─ Telegram bot (@kandlchartsbot) alerts + verification
```

No Fly.io key for users. The access key stays as Thomas's owner path only.

## How users are accepted (the system, not just a form)

1. **Watch free, no account.** Live price, symbol/timeframe switching,
   pan/zoom. This is the funnel: the chart sells itself.
2. **Sign up when they want to do something** — draw, favorite, customize,
   alerts, templates, bar replay. Dialog opens with the reason, pending
   action resumes after sign-up. (Built; needs the hub live behind it.)
3. **Account = email + password** (scrypt, revocable 30-day sessions,
   rate-limited; built). Next: email verification + password reset.
   Cheaper first step for our audience: **Telegram verification** — main
   already has per-user Telegram verification; link account ↔ Telegram for
   alerts and recovery, email optional later.
4. **Owner path separate.** Thomas's access token / loopback never gated,
   never shown to users, never required for sign-up.
5. **Abuse controls:** registration/login rate limits (built), per-user
   tab limit + fan-out coalescing (built), plan tiers for limits
   (indicators/templates/tabs) when monetizing. Invite-only switch if
   open sign-up gets abused — one env flag, decide before launch.
6. **Data per user:** drawings/templates/alerts/watchlist/prefs keyed by
   account id in hub SQLite (built for drawings/templates/alerts);
   local prefs migrate copy-on-first-login so nobody loses their setup.
7. **Memory:** last symbol + recent symbols, timeframe per symbol,
   toolbar/drawing favorites, layout — restored on every device after
   sign-in; device-local before sign-in. (Symbol memory added 2026-12-18.)

## Oracle deployment plan

Prereqs from Thomas: Oracle console access (logged in on his Mac),
a domain/subdomain for the hub (e.g. `hub.kandlcharts.com` — decide),
feed credentials stay in hub `.env` on the VM, never in git/chat.

1. Provision VM (Ubuntu ARM, always-free shape if capacity; else smallest
   paid — Thomas approves any spend first). Open 80/443 only.
2. DNS A record hub subdomain → VM. Caddy auto-TLS (existing deploy/).
3. Docker compose up (existing `deploy/`), `.env` from Thomas's Mac values:
   FEED_MODE, cTrader/MT5/Binance, TELEGRAM_BOT_TOKEN, ACCESS_TOKENS
   (owner), ALLOWED_ORIGINS=https://kandl-charts.vercel.app (+ domain).
4. Vercel env `VITE_HUB_URL=https://hub.<domain>`, redeploy.
5. Verify end-to-end in Thomas's Chrome: anonymous watch → gated click →
   sign-up → draw → reload → drawing + symbol restored → second device
   same account → fan-out single upstream, tab limit behaviour.
6. Backups: nightly SQLite volume snapshot; uptime check on /api/health.

Bar replay storage: hub caches fetched candle history per symbol/timeframe
(SQLite) so replay start is instant and history survives feed gaps;
replay itself stays client-side on loaded candles.

## Top chrome — intuitive, ours, professional

Keep what works: timeframe row placement (fast cursor travel from symbol),
toolbar memory. Fix the feeling:

- One flat surface: toolbar/legend/axis share canvas colour, no seams,
  no raised panel. Chrome disappears, price is the loudest thing.
- Colour discipline: monochrome chrome; colour reserved for price,
  direction, and one brand accent. No green/red/teal/amber pill cluster.
- No pill-inside-pill: controls sit directly on the surface (alert sound
  row fixed 2026-12-18 as the pattern).
- Type: 13–14px regular, symbol medium, quiet gray secondary; legend in
  document-title style ("Gold Spot / U.S. Dollar · 15 · Kandl").
- Selected state = subtle gray, never saturated fill.
- Memory everywhere: symbol, timeframe per symbol, favorites, layout.

## Decisions for Thomas

1. Hub domain name.
2. Open sign-up vs invite-only at launch.
3. Telegram-first verification vs email verification first.
4. Oracle shape: always-free only, or small paid if no free capacity.
5. Merge order approval: main + kandl-integration → one product branch.
