# Auth / sign-up gating — integration guide

Branch `kandl-auth`. Product rule (Thomas, 2026-12-17): **watching is
free; doing requires an account.** Anonymous visitors watch price move,
switch symbol/timeframe, view the watchlist, pan/zoom/crosshair.
Drawing, favorites, and any customization require sign-up. Attempting a
gated action opens the sign-up dialog with a reason, and the pending
action resumes after auth without a reload.

This branch delivers the hub account system + the web auth module +
gate API. It deliberately does **not** edit TradingPage / ChartPanel /
ChartToolbar / settings / Root / landing — the wiring below is the
integration step. Line numbers are against base `e7d9987`; re-grep
before editing, parallel work will have moved things.

## What exists now

### Hub (`apps/hub`)

- `src/services/auth.ts` — `AuthService`: scrypt password hashing
  (N=16384, per-user salt, timing-safe compare, dummy-hash verify for
  unknown emails), random 30-day session tokens stored only as SHA-256
  hashes, in-memory rate limits (10 failed logins / 15 min per ip+email;
  20 registrations / hour per ip), email/password validation.
- `src/store/sqliteStore.ts` — new `users` + `auth_sessions` tables
  (created `IF NOT EXISTS`, safe on existing DBs) + CRUD.
- `src/server.ts` — `resolveIdentity()` replaces the old
  `resolveUserId` internals (same name kept as wrapper):
  1. Named `ACCESS_TOKENS` token → that identity (owner path first,
     never shadowed by a session).
  2. Session token (`ks1_…`) → account user id (`usr_<uuid>`), so
     `/api/storage/*`, alerts, plan limits and WS tab limits scope per
     account automatically. A session-shaped token that doesn't resolve
     **fails closed** — it never falls through to loopback-owner trust.
  3. `ACCESS_TOKENS` configured + no valid credential → `null` (401),
     exactly as before. **Anonymous market-data gating is unchanged.**
  4. No tokens configured → loopback-owner / `ALLOW_OPEN_ACCESS` as
     before. Thomas on his own machine is never locked out.

### API contract

All bodies JSON. Errors: `{ error: string, code: string }`
(+ `retryAfterSec` + `Retry-After` header on 429).

| Endpoint | Auth | Request | Success |
|---|---|---|---|
| `POST /api/auth/register` | public | `{ email, password, name? }` (also accepts `firstName`/`lastName`) | `201 { token, accessToken, tokenType:"Bearer", expiresAt, user }` |
| `POST /api/auth/login` | public | `{ email, password }` | `200` same shape |
| `GET /api/auth/me` | session / access-token / loopback | — | `200 { user, identity, via, expiresAt? }`; `user:null` for owner identities; `401` anonymous |
| `POST /api/auth/logout` | session bearer | `{}` | `200 { ok:true }`, idempotent |

`user` = `{ id, email, name, firstName, lastName, roles:["user"],
status:"active", createdAt: ISO }`.
Error codes: `INVALID_EMAIL`/`INVALID_PASSWORD`/`INVALID_NAME` (400),
`EMAIL_TAKEN` (409 — deliberate UX choice, see Risks),
`INVALID_CREDENTIALS` (401, identical for wrong password and unknown
email), `RATE_LIMITED` (429), `UNAUTHORIZED` (401 on `/me`).
Password rules: 8–128 chars. Email: shape-checked, lowercased, unique.

### Web (`apps/web/src/auth/`)

- `authClient.ts` — hub calls via existing `getHubBaseUrl()`
  (`?hub=` / `VITE_HUB_URL` / same-origin). Network failure or an HTML
  404/405 (static Vercel preview, no hub) → `AuthApiError` with
  `hubUnavailable: true` and plain copy: *"Accounts need a connection
  to the Kandl hub…"*. **No fake local account is ever created.**
- `authStore.ts` — zustand `useKandlAuthStore` (named to avoid the
  legacy demo `useAuthStore` in `services/store.tsx`).
  Status: `unknown | anonymous | authenticated | owner`.
  Session persists as `kandl_session_token` / `kandl_session_user`,
  separate from owner `kandl_access_token` so account logout can't
  clobber the owner's device link. `restore()` probes `/api/auth/me`
  (session token, else access token, else loopback detection);
  dispatches `kandl-auth-changed` window event on transitions.
  Exports `getSessionToken()` for adapter wiring.
- `AuthDialog.tsx` — sign-up/login dialog, semantic theme tokens
  (light+dark follow the app), accessible (labels, `aria-invalid`,
  `role=alert`, Esc/backdrop close, focus first field), show/hide
  password, login↔signup switch, `EMAIL_TAKEN` flips to login mode,
  hub-down notice + disabled submit + "Try connecting again".
  Wordmark is plain text — swap in `KandlLogo` during integration.
- `AuthGate.tsx` — `<AuthGateProvider>` + `useAuthGate()`:
  ```tsx
  const { requireAuth, openAuth, isAuthed, user, status, logout } = useAuthGate();
  requireAuth("Sign up to draw on the chart", () => setDrawingTool(t));
  ```
  Authed/owner → runs immediately. Anonymous → dialog opens with the
  label as reason; pending action resumes on auth, dropped on cancel.
  `status === "unknown"` (restore in flight) waits for the probe
  instead of flashing sign-up at a signed-in user.
  Non-React sites: `dispatchRequireAuth(label)` opens the dialog
  (no pending-action resume on that path).
- `services/api/auth.ts` shapes aligned to the hub contract
  (`token`/`accessToken`/`expiresAt`, `me()` added, fake
  refresh-token shape removed). Legacy MFA/device/reset entries remain
  as types only — **not implemented by the hub**.

## Integration steps (main agent)

1. **Mount the provider** — `apps/web/src/Root.tsx:66`:
   ```tsx
   <OpenChartsProvider adapter={adapter}>
     <AuthGateProvider>
       <Terminal />
     </AuthGateProvider>
   </OpenChartsProvider>
   ```
   (Also around the Hyperliquid app if it should gate the same way —
   decide; auth module is adapter-agnostic.)

2. **Send the session token to the hub** — `adapter/kandl-hub.ts`:
   `buildHeaders` (:201) and `buildWsUrl` (:216) currently send only
   `getAccessToken()`. Change credential resolution to
   `getAccessToken() || getSessionToken()` (owner token wins, matching
   hub precedence). Without this, a signed-up user on an
   `ACCESS_TOKENS` hub still gets 401s on candles/storage/WS.
   Also reconnect the WS + refetch plan/storage on
   `kandl-auth-changed` (login/logout) so identity switches apply
   without reload — check how adapter handles reconnect today.

3. **Gate call sites** (wrap, don't rewrite):
   | Action | Anchor (base e7d9987) | Label |
   |---|---|---|
   | Drawing tool select | `TradingPage.tsx:629` `onDrawingTool={setDrawingTool}`, `:678` `onDrawingToolSelect={setDrawingTool}` — wrap once: `const gatedSetDrawingTool = (t) => t === "none" ? setDrawingTool(t) : requireAuth("Sign up to draw on the chart", () => setDrawingTool(t))` | Sign up to draw on the chart |
   | Drawing placement/edit/delete (defense in depth; keyboard paths) | `TradingPage.tsx:674-676` `onAddDrawing/onUpdateDrawing/onRemoveDrawing` | Sign up to draw on the chart |
   | Drawing-tool favorite star | `ChartPanel.tsx:1748` `handleToggleFavoriteTool` (also `:3081`, `:3119` props) | Sign up to save favorite tools |
   | Watchlist favorite star | `WatchlistPanel.tsx:224` `toggleFavorite` (star button `:559`) | Sign up to save favorites |
   | Chart settings open | `kandl:open-settings` listener `ChartPanel.tsx:1967` `onOpenSettings` — gate there once, covers toolbar button (`ChartToolbar.tsx:695`), dock button (`TradingPage.tsx:952`) and ⌘, (`TradingPage.tsx:408`). Pending resume = `() => setShowChartSettings(true)` | Sign up to customize your chart |
   | Indicator add/customize | `TradingPage.tsx:569` `handleToggleIndicator` — gate only when `isAdding` (removing stays free); indicator settings modal open site (grep `IndicatorSettingsModal`) | Sign up to add indicators |
   | Alert create | `TradingPage.tsx:362` `openCreateAlert` — covers Alt+A (`:420`), toolbar (`:653`), axis (`:846`, `:855`) | Sign up to create alerts |
   | Templates save/apply/delete | `ChartTemplatesMenu.tsx:266` `applyTemplate`, `:290` `deleteTemplate`, save path in same file / `services/api/chart-templates.ts` | Sign up to save chart templates |
   | Layout/panel customization, magnet/stay-in-drawing toggles | `TradingPage.tsx:648-652` etc. — judgment call, see Decisions | Sign up to customize your layout |

   Keep free: symbol/timeframe switch, watchlist view/select,
   pan/zoom/crosshair, indicator *removal*, closing dialogs.

4. **Header account UI** — wherever the toolbar/header lands: anonymous
   → "Log in" / "Sign up" buttons (`openAuth("login")` /
   `openAuth("signup")`); authenticated → user name/email + Log out
   (`logout()`); owner → show nothing or "Owner". Landing page CTAs
   should call `openAuth("signup")` (needs provider mounted above
   landing too, or route into the terminal with `?auth=signup` —
   landing agent's call; flag the dependency).

5. **Local data migration on sign-up** — keep, don't wipe:
   - Trader prefs are already user-scoped:
     `hooks/useTraderPreferences.ts:11` key
     `…:<userId>` vs legacy unscoped key, but it reads the **legacy
     demo store's** user id (`useAuthStore` from `services/store.tsx`,
     :47). Point it at `useKandlAuthStore` user id / owner identity.
     On first sign-up, if scoped key is empty and legacy key exists,
     copy legacy → scoped (user keeps their current setup), then write
     scoped only.
   - Chart prefs (`hooks/useChartPreferences.ts`, favorite tools live
     there) and watchlist favorites (`WatchlistPanel.tsx:132`
     `watchlist_favorites`) are unscoped localStorage today. Same
     copy-on-first-login approach if they stay local; drawings already
     persist via hub `/api/storage/*` keyed by identity, so after
     step 2 a new account starts with empty hub drawings — consider
     one-time upload of local/demo drawings on first login if any
     exist locally. Do not merge silently on every login.
   - On logout, revert to anonymous defaults; do not delete the
     account's scoped local data (next login on this device restores).

6. **Demo-fallback behavior (Vercel preview)** — no hub → restore probe
   404s → `hubAvailable:false`, status `anonymous`. Gated click opens
   dialog with the hub-connection notice and disabled submit. Watching
   (demo data) unaffected. QA the copy on the preview URL; with
   `?hub=<reachable hub>` the full flow must work cross-origin (hub
   CORS already allows `Authorization`; set `ALLOWED_ORIGINS` to the
   Vercel origin in production instead of `*`).

## Env / config

- No new hub env vars. Optional future: session TTL, rate limits are
  constructor options in `AuthService` (not env-wired).
- Production hub must run behind HTTPS before real users sign up —
  session tokens are bearer credentials. Set `ALLOWED_ORIGINS`.
- `ACCESS_TOKENS` stays as-is for owner/fan-out hardening; public
  sign-up coexists with it. If Thomas wants invite-only instead of
  open sign-up, that's a new decision — currently anyone who can reach
  the hub can register (rate-limited).

## Decisions for main agent / Thomas

- **Theme toggle**: recommend NOT gated (watching comfort, TV allows
  it anonymously). Same for watchlist *viewing*; gating watchlist
  add/remove/reorder/flag is recommended (it's customization) —
  anchors `WatchlistPanel.tsx:220` `setPersistedItems`, `:234`
  `setSymbolFlag`.
- **Bar replay**: not in Thomas's list. TV-style would gate replay
  start. Main agent owns replay — decide there.
- **Dialog copy claim** "Save your drawings, favorites and chart
  settings" is only true once steps 2+5 land. Don't ship the dialog
  to users before that wiring.
- **`EMAIL_TAKEN` 409** reveals an email is registered (standard
  sign-up UX; TV does the same). Login errors leak nothing. If Thomas
  wants zero enumeration, register must become generic + email
  verification — out of scope here.

## Out of scope / follow-ups (do not fake)

- Email verification, password reset/change, MFA, OAuth/Google,
  account deletion, admin user management. A user who forgets their
  password currently needs hub DB intervention.
- CAPTCHA / bot defense beyond rate limits; breached-password checks.
- Session management UI (list/revoke other devices) — store supports
  it (`auth_sessions` per user), no endpoints yet.
- Plan/tier assignment for accounts: new users get
  `DEFAULT_PLAN_TIER` / `USER_TIERS` by `usr_<uuid>` id via existing
  entitlements. Billing/upgrade flow untouched.

## Tests

- Hub: `apps/hub/src/__tests__/auth.test.ts` (6 tests: hashing,
  register/login/me/logout, duplicate, enumeration-safe errors,
  expiry, lockout, session unlocks gated API+WS under
  `ACCESS_TOKENS`, owner + loopback paths, forged session fails
  closed). Full hub suite + typecheck green.
- Web: `apps/web/src/auth/__tests__/auth.test.tsx` (8 tests: gate
  blocks anonymous, pending resumes, cancel drops, validation,
  login↔signup + credential error, owner bypass, hub-down copy,
  session restore/logout). Web typecheck green.
