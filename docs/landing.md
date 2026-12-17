# Kandl Charts landing page

Public landing page at `/`; the terminal moved to `/chart` (functionally
unchanged). Implemented in `apps/web/src/landing/` + routing in
`apps/web/src/Root.tsx`.

## Routes

| Path | Renders |
|---|---|
| `/` | Landing page (`LandingPage`) |
| `/chart` (trailing slash ok) | Terminal — existing adapter choice logic (`StandardTerminal` / Hyperliquid) preserved verbatim |
| anything else | Landing page; URL normalized to `/` via `replaceState`, query + hash preserved |

- Browser back/forward works (`popstate` listener in `Root`).
- Plain CTA clicks navigate SPA-style (`pushState`); modifier/middle clicks
  and open-in-new-tab use the real `href`.
- Document title + `<meta name="description">` switch per route in `Root`
  (strings in `landing/route.ts`).
- Vercel: `vercel.json` rewrites everything except `api/` to `/index.html`
  so `/chart` deep links work. The `api/` exclusion is load-bearing: the
  terminal probes `/api/health` and falls back to demo data on a 404 — a
  catch-all rewrite would return `index.html` with 200 and break that.

## CTA contract (auth integration point)

Access model: watching is free with no account; drawing, favorites and
customization require sign-up.

- Primary CTA **"Open the chart"** → `/chart`
- Secondary CTA **"Create free account"** → `/chart?auth=signup`

The terminal/auth side owns what `?auth=signup` does (open the sign-up
dialog). The landing page builds no auth UI.

Query params the visitor arrived with are forwarded into both CTAs
(`landing/route.ts`), so existing personal links keep working:
`/?hub=…&token=…` → CTA href `/chart?hub=…&token=…`. Note for shared links
going forward: point people at `/chart?token=…` to skip the landing page.
An explicit `auth=signup` wins over a forwarded `auth` value.

## Copy notes

- No pricing, testimonials, user counts, performance claims or broker
  endorsements — none exist yet, so the page proves capability instead.
- Hero chart is an illustrative SVG (candles, Asia/London/New York session
  boxes, trend line, fib levels), captioned as illustrative — not a
  screenshot and not live prices.
- Bar replay is listed as a feature without detailed claims.
- Focus symbols named: XAUUSD, EURUSD, GBPUSD, EURJPY, GBPJPY.
- One primary CTA per screen (sticky header + hero at most); light-dominant,
  mobile-first, brand green `#089981`, logo via `KandlMark` import so a logo
  redesign flows in automatically.

## Recommended `index.html` meta (not edited here — logo agent owns it)

The static tags are what crawlers/social scrapers see before JS runs, so
they should describe the landing page, not the terminal:

- `<title>Kandl Charts — Live Forex & Metals Charting, Free to Watch</title>`
- description: "Kandl Charts is a professional charting terminal for forex
  and metals: live prices, a full drawing toolset, Sessions by ONE club
  session boxes, alerts and bar replay. Watch free — sign up to draw,
  favorite and customize."
- `og:title` / `og:description`: same as above.
- `theme-color`: `#f6f7f4` (landing background) instead of `#0a0a0a`.
- `apple-mobile-web-app-title`: "Kandl Charts".

`Root` already sets title/description per route at runtime; the static tags
only matter for first paint and scrapers.

## Tests

`apps/web/src/landing/__tests__/landing.test.tsx` — route decision
(`/` landing, `/chart` terminal mount, unknown-path normalization), query
passthrough (`hub`/`token`/`auth`), CTA hrefs, SPA click navigation.
