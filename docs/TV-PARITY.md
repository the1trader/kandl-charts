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
- Placement: single-click tools, click-move-click + drag-release two-point tools,
  magnet, Shift 45°, object snapping, undo/redo, marquee select, copy/paste/duplicate,
  object tree, price-axis + alert
- Indicators: built-ins + custom script studio + templates incl. Sessions by ONE club
  (Asian 20:00-00:00, London 02:00-05:30, NY 07:30-11:00 America/New_York, fill 0.15)
- Alerts: server-side hub alerts, Telegram, line alerts (h-ray from start time)
- Chart: candle styles, canvas settings, watchlist, multi-device fan-out (one upstream)

## Partial / unverified visually
- Floating toolbar + settings dialogs (colour picker, width 1-4, style/text/coordinates/
  visibility tabs) vs TV spec
- Alert message editor placeholders parity
- Chart-type shortcuts Alt+1..8, typography/UI card cleanliness, touch click-feel
- Per-tool drawing templates (TV Templates pill)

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
