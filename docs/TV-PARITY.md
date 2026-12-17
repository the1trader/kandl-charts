# TradingView parity matrix (2026-12-17)

Source: live TradingView click-through audit in Thomas's Chrome + Kandl code inventory.
Kandl visual column still pending click-through on Vercel preview.

## Have (TV-equal or built)
- Drawings: trendline, ray, extended line, horizontal line, horizontal ray (Alt+J),
  vertical line (Alt+V), cross line, info line, trend angle, parallel channel,
  flat top/bottom channel, pitchfork, fib retracement, fib extension, rectangle,
  ellipse, triangle, arrow, brush (Alt+B), highlighter, path, arc, text (Alt+Shift+T),
  callout, price label, long position (Alt+L), short position (Alt+S), measure,
  date range, price range
- Placement & multi-select: single-click tools, click-move-click + drag-release two-point
  tools, magnet, Shift 45°, object snapping, undo/redo, Cmd/Ctrl+Drag marquee select +
  bulk toolbar edits/delete, copy/paste/duplicate, per-tool drawing templates with delete,
  auto-remembered style per tool, object tree, price-axis + alert
- Keyboard navigation: ↑/↓ watchlist symbol switch, type digits for Change Interval,
  type letters for Symbol Search, Alt+1..8 chart styles (Bars…Step line)
- Indicators: built-ins + custom script studio + templates incl. Sessions by ONE club
  (Asian 20:00-00:00, London 02:00-05:30, NY 07:30-11:00 America/New_York, fill 0.15),
  Market Sessions (Leviathan), and candle-following ICT Killzones
- Alerts: server-side hub alerts, Telegram, line alerts (horizontal + h-ray from start
  time + trendline), message placeholders ({{ticker}}, {{close}}, {{bid}}, {{ask}},
  {{target}}, {{time}}), 6 distinct synthesized alert sounds
- Chart: 10 candle/series styles, 7-tab TradingView settings (0 overflow), 10×7 color
  palette, floating & collapse state persistence, watchlist dividers/flags/search,
  multi-device fan-out (one upstream) + 3-tab hard limit + plan tiers

## Verified visually on localhost:3000
- Floating toolbar + 7-tab settings dialogs + 10×7 color picker + per-tool templates
- Alert message placeholders + 6 distinct alert sounds + price-axis + quick actions
- Chart-type shortcuts Alt+1..8, marquee Cmd/Ctrl+Drag, Watchlist ↑/↓, instant digit/letter typing

## Missing (exotic, build on demand)
- Gann tools, Schiff/inside pitchforks, Elliott/XABCD patterns, regression trend,
  disjoint channel, rotated rectangle, fib circles/spiral/fan/time zone,
  polyline/curve variants, note/pin/table/signpost, anchored text/VWAP tool,
  forecast/ghost feed

## Data path
Web (Vercel static) -> Hub (Node+SQLite+WS fan-out, public host required)
-> FEED_MODE=ctrader: wss://live|demo.ctraderapi.com:5036 (no Mac, no MT5)
or FEED_MODE=mt5: Exness MT5 bridge EA. Vercel alone = demo-data fallback.

## Settings + Bar Replay QA (2026-12-17, branch kandl-settings-replay-qa)

Live QA on Vercel preview + Thomas's TradingView layout confirmed the bug:
Scales and lines > Bid and ask = Hidden only hid chart lines/axis labels.
Toolbar bid/ask badges had NO off switch; status-line Bid/Ask/Spread row and
buy/sell buttons are separate toggles; closing Settings with X reverted the
change (only Ok committed). TradingView has no toolbar badges and no status
bid/ask option, so Hidden there leaves no bid/ask prices on screen.

Fixes:
- Hide bid/ask now hides chart lines/labels, toolbar badges, and the status
  row. Buy/sell buttons stay a separate toggle (TV behaviour, default off).
- Settings X / backdrop click commits like Ok; explicit Cancel / Esc reverts.
- Dead-settings audit: 114 prefs, 9 had no consumer — all wired:
  showLastDayChange (1D % in status line), lockPriceToBarRatio (disables
  independent price-axis drag/double-click scale; LWC has no true ratio lock),
  showIndicatorPriceLabels (built-in + custom series), navButtonsVisibility
  (new bottom-centre scroll/zoom/realtime cluster), showExecutionsOnChart
  (replay trade markers), enableSlTpDrag, positionPnlMode (money/pips/percent
  SL/TP labels), alertOnlyActiveLines (paused alerts draw dimmed when off),
  alertSoundType (single source of truth for line-alert sound).
  showGrid is a legacy alias synced to vert/horz grid, not dead.
- Spread: crypto/index symbols show price points, not "638.2 pips" for BTC.
- Settings dialog enlarged to 760px, nav widened (no "Scales and li…" cut).

Bar Replay (TV-style, new): toolbar Replay button arms click-a-bar start
(First bar / Random bar shortcuts), chart truncates at that bar, bottom bar
with step back/forward, play/pause, scrubber, 0.5/1/2/5/10x, exit.
Space/←/→/Esc keys. Works on loaded candles — demo, no account, no hub.
Live tick/badges suppressed while replaying; symbol/timeframe change exits.
Session replay (account-based) kept separate; its failures now surface
instead of being swallowed. Known gaps vs TV: no Date… picker, drawings
anchored in the future still render during replay, no update-interval mode.

Verification: typecheck clean, production build clean, 11 new tests
(bar replay logic/bar, PnL label modes). Full web suite 827 pass / 6 fail /
1 skip — the 6 are pre-existing demo-data/session-replay failures, unchanged.

## thefreechart.com reference (2026-12-17, singular domain)
Free signed-in account: replay free (click/date/random start, 0.5-15x,
sub-timeframe stepping 1m/5m inside 15m chart — worth copying), settings
tabs TV-familiar with instant preview + Cancel rollback, no bid/ask controls
at all, last-price label carries bar countdown, Live badge data-source
popover, Go to date (Alt+G). Ads are the product penalty: 55s ad walls,
invisible click-hijack iframe opening advertiser tabs, black strips —
exactly what Kandl must never do. Their model: everything free, $4.40/mo
removes ads. Kandl model differs by Thomas's call: free watch, sign-up to do.
Steal later: replay Date picker + sub-TF stepping + 15x, Live badge popover,
Go to date. Anonymous gating unverified (browser was signed in).
