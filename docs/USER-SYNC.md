# Kandl user sync — proper system design

Goal (owner, 2026-12-18): every user has their own layout, chart
customizations and indicator settings; everything they do is saved to
their account, restored on log-out/log-in, and in sync across devices,
TradingView-style.

## Where we are today (audited 2026-12-18)

Already server-side, keyed by user id (`usr_…` account, owner token, or
loopback), in hub SQLite:

- Drawings per symbol, chart templates/layouts, journal entries,
  custom indicator scripts (incl. Sessions by ONE club) — via
  `kv_storage(user_id, key, value, updated_at)` + `/api/storage/:key`,
  with localStorage as write-through cache.
- Alerts (own table), Telegram links/preferences (own tables),
  users/sessions (own tables).

Still device-local only (localStorage, lost on another device):

- All 114 chart preferences (settings dialog).
- Indicator settings/overrides, active indicator set.
- Watchlist + favorites, favorite drawing tools.
- Last/recent symbol, timeframe per symbol, theme, alert sound.
- Drawing-tool defaults, panel positions.

Defects in the current sync:

1. **Cache is not scoped by user.** localStorage keys are global, and
   `storage.get` falls back to the local copy when the server has
   nothing. Log out, log in as someone else on the same browser → you
   inherit the previous user's cached drawings/prefs. Privacy bug.
2. **No revisions.** Whole-blob last-write-wins; two devices editing
   the same layout silently overwrite each other.
3. **No push.** Device B never learns device A changed something until
   reload/refetch.
4. **No retry.** A failed PUT is swallowed; the change exists only in
   that browser's cache and can be lost or later overwrite newer data.
5. **No size/validation limits** on KV values beyond the layout count.

## Design

Principle: **account is the source of truth, device is a cache.**
Local-first for speed (chart never waits on network), server-confirmed
for truth.

### Data model

Keep `kv_storage` for JSON blobs — it is the right shape at our scale —
and add a revision:

```sql
ALTER TABLE kv_storage ADD COLUMN rev INTEGER NOT NULL DEFAULT 1;
-- (user_id, key) primary key already; value JSON; updated_at
```

Keys (one entity = one key = one conflict unit):

| Key | Contents |
|---|---|
| `prefs:chart` | 114 chart preferences |
| `prefs:ui` | theme, alert sound, panel layout |
| `workspace:last` | last symbol, recents, timeframe per symbol |
| `watchlist:main` | symbols + favorites + order |
| `indicators:active` | active set + per-indicator settings/overrides |
| `drawings:<SYMBOL>` | existing, unchanged |
| `chart_templates` | saved chart templates (tier-limited: free 2, pro 5, premium 7) |
| `scripts:custom` | existing custom scripts |
| `tools:favorites` | favorite drawing tools + tool defaults |

Structured tables stay structured: users, sessions, alerts,
telegram_links. Alerts must stay server-side rows because the hub
fires them while the user is offline.

Later, named layouts become first-class: a layout = {name, symbol,
timeframe, chart prefs snapshot, indicators, drawings ref}. Chart
templates are tier-limited — free 2, pro 5, premium 7 — enforced by the
hub on the `chart_templates` storage key, not just in the UI.

### Sync engine (web)

One module, `src/sync/`:

- **Scoped cache:** every local key namespaced `kandl:u:<userId>:…`;
  anonymous = `kandl:u:anon:…`. Logout wipes the previous user's
  private cache. This fixes defect 1.
- **Write path:** change → cache immediately → mark dirty → debounced
  (800ms) PUT with `If-Match: <rev>`. Failures stay in a persistent
  dirty queue and retry with backoff (fixes defect 4).
- **Conflict:** server replies 409 + current value/rev when If-Match
  is stale. Policy: last-write-wins **per entity**, loser re-applies
  server copy and shows a quiet toast ("Layout updated on another
  device"). Drawings merge by drawing id (union + tombstones) instead
  of whole-list overwrite.
- **Read path:** login → fetch all keys in one `GET /api/sync`
  (bootstrap), apply, then live updates.
- **Push:** reuse the existing market WebSocket; hub sends
  `{type:"sync", key, rev}` to the user's other tabs/devices, which
  refetch that key and apply if clean (fixes defect 3). Tab limit
  (3/user) already bounds fan-out.
- **Anonymous → account:** on first sign-up, offer/perform
  copy-on-first-login: anon workspace uploads to the new account if
  the account is empty; if the account already has data, account wins
  and anon cache is discarded after a prompt.

### Hub changes

- `GET /api/sync` bootstrap (all keys + revs for the user).
- `PUT /api/storage/:key` honours `If-Match`, returns new rev, 409 on
  conflict; broadcasts sync event to the user's other sockets.
- Limits: max value size (e.g. 512KB/key), key allowlist pattern,
  per-user total quota by tier.
- Nightly SQLite backup already planned; sync data rides along.

### Rollout

1. **Phase 1 — scope + cover the gaps:** user-scoped cache, logout
   wipe, sync prefs/watchlist/indicators/workspace/tools through
   existing KV. No hub schema change. This alone delivers
   "log out, log back in, everything restored, any device."
2. **Phase 2 — correctness:** rev column, If-Match/409, dirty queue,
   WS push, drawings merge-by-id.
3. **Phase 3 — layouts as product:** named layouts, layout switcher,
   tier limits, share/export.

Capacity: blobs are KBs per user; 100–10,000 users is nothing for
SQLite + Fly. The fan-out tick stream remains the only hot path.
