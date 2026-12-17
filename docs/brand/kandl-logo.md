# Kandl Charts — Logo

Preview: open `kandl-logo-preview.html` in this folder (self-contained, no external assets).

## Primary mark — "K-candle"

A bold geometric **K** built from candlesticks: the stem is a candle (rounded
body with its wick running through it), the upper arm breaks out into a small
bullish candle in brand green, and the lower leg is a plain diagonal. It says
the name (Kandl = candle with a K), reads as a K at favicon size, and is a
pure geometric icon — no mascot, no face (the ONE Journal lesson: a geometric
mark idles correctly on a chart; a character head does not). It replaces the
old three-generic-candlesticks mark, which any charting app could claim.

Geometry lives on a 24-unit grid and is identical in every deliverable:
`apps/web/src/components/KandlLogo.tsx` (`KandlMark`, ink = `currentColor`),
`apps/web/public/logo-mark.svg`, `logo.svg` (lockup), `favicon.svg` (tile),
and the PNG icon set in `apps/web/public/icons/`.

## Colors

| Role | Hex | Use |
|---|---|---|
| Ink (light surfaces) | `#101418` | Mark stem/arms, wordmark on light |
| Ink (dark surfaces) | `#F5F7FA` | Mark stem/arms, wordmark on dark |
| Brand green | `#089981` | Breakout candle only — never recolor, never expand to other parts |
| Tile / theme | `#0E1116` | App-icon tile, `theme-color`, manifest background/theme |

The stem wick is ink at 55% opacity. No gradients, no shadows, no outline
version.

## Wordmark

"Kandl" (product lockup: "Kandl Charts" where the full name is needed) set in
Inter / system stack (`Inter, system-ui, -apple-system, "Segoe UI", Roboto,
sans-serif`), weight 700, letter-spacing −0.02em, ink color, mark height =
cap height of the wordmark, gap ≈ 0.35× mark width. No webfont download.
Small caps lockup (chart canvas badge): weight 700, uppercase, tracking
0.14em — as shipped in `KandlCanvasBadge`.

## Clear space & minimum size

- Clear space on all sides: width of the stem candle body (≈ 20% of mark width).
- Minimum size: 16px (favicon). Below 16px use the tile favicon, not the bare mark.
- App icons: mark scaled to 78% inside the tile (maskable safe zone respected).

## Light / dark usage

- Light surface → ink `#101418` + green candle.
- Dark surface → ink `#F5F7FA` + green candle (green is unchanged on both).
- In the app, `KandlMark` inherits `currentColor`, so toolbar/badge contexts
  get the right ink automatically; only the green is hardcoded.
- Don't place the bare mark on the brand green or on busy chart areas — use
  the badge treatment (translucent panel) on canvas, as shipped.

## Files

- `apps/web/src/components/KandlLogo.tsx` — `KandlMark`, `KandlCanvasBadge` (API unchanged)
- `apps/web/public/logo-mark.svg` — mark only, light-surface ink
- `apps/web/public/logo.svg` — horizontal lockup, light-surface ink
- `apps/web/public/favicon.svg` — rounded near-black tile (browser favicon)
- `apps/web/public/icons/icon-{72,96,128,144,152,180,192,384,512}x*.png` — PWA/apple-touch set, full-bleed tile
- `apps/web/index.html`, `apps/web/public/manifest.json` — favicon links + theme `#0e1116`

## Alternates (for Thomas to react to — not shipped)

Shown in the preview, clearly marked alternate:

- **Alternate A — Split candle:** one large candle whose body is split by a
  rising diagonal, green above / ink below. Simpler, but no K, and closer to
  generic candle logos.
- **Alternate B — Ascending steps:** three bars rising like a signal, last one
  green. Clean, but reads "analytics" more than "Kandl" and loses the name.

Primary is the recommendation; alternates exist only so the choice is visible.
