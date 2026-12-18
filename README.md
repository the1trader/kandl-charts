# Kandl Charts

Live market charting terminal at [kandl.one](https://kandl.one) — watch
for free, sign up to customize.

Kandl is built for traders who want a fast, quiet chart without the noise:
no cluttered chrome, colour only where it means something, and everything
you set up follows you across devices.

## What it does

- **Live charts** — real-time candles across forex, metals, indices and
  crypto, with bid/ask, countdown and session shading
  (Sessions by ONE club: Asian / London / New York).
- **Any timeframe** — 1m to monthly, including 2H and custom intervals.
  Star your favorites and they pin to the toolbar.
- **Split-screen layouts** — 2, 3 or 4 charts on one screen, each with its
  own symbol and timeframe. Symbol, interval and crosshair sync like
  TradingView; drawings follow the same symbol across panes.
- **Drawing tools** — trend lines, zones, Fibonacci, text and more, with
  magnet snapping, object tree and undo. Drawings sync to your account.
- **Indicators** — built-ins plus custom scripts, with settings that
  actually apply.
- **Alerts** — price and drawing-line alerts with sound and Telegram
  delivery, evaluated server-side around the clock.
- **Bar Replay** — click any bar and step or play forward to practice
  without hindsight.
- **Accounts & sync** — email-confirmed sign-up with your own username.
  Settings, watchlist, favorites, indicators, layouts and drawings restore
  on any device you log in from.
- **Mobile** — phone-first layout, single chart with pane switcher,
  installable as an app.

## How it's put together

Kandl is no longer a local-only tool. A central **hub** holds one upstream
market feed and fans it out to every connected browser and phone, so many
people can watch the same live stream at once. The hub also owns accounts,
per-user storage, alert evaluation and notifications. The web terminal is
a lightweight canvas client that renders what the hub streams.

```
upstream feed ──▶ hub (fan-out · accounts · alerts · storage)
                     │
                     ├──▶ desktop browser
                     ├──▶ phone
                     └──▶ any other signed-in device
```

Implementation and operations details are intentionally not documented
here.

## Attribution

Charting canvas powered by TradingView Lightweight Charts™ (Apache 2.0),
with attribution link in the terminal. TradingView® is a trademark of
TradingView, Inc. Kandl is not affiliated with TradingView.
