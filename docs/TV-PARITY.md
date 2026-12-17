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
