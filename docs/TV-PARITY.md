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
