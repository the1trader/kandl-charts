import { intervalLabel, parseInterval } from "../pages/trading/intervals.ts";
import {
  barCloseCountdownText,
  type SessionAlignment,
} from "../pages/trading/utils.ts";

/**
 * Captures the active chart canvas and composites quiet Kandl branding
 * with ZERO added height — the image is exactly the chart canvas: a
 * small floating glass pill top-left (symbol/timeframe, creator,
 * capture time in the chart timezone) and a small K-candle + Kandl
 * mark bottom-left. Either copies the PNG to the clipboard or
 * downloads it.
 *
 * No restructuring for the photo (Thomas, 2026-12-19): price and bar
 * countdown appear exactly as the chart renders them, honouring user
 * settings — hidden on chart means hidden in the image. The only
 * additions are chart time, username and brand identity.
 *
 * Capture scope: `chart.takeScreenshot()` composites every pane canvas,
 * which includes series primitives — drawings (drawings-primitive.ts),
 * custom indicators and built-in plugins all render into the pane
 * canvas, as do the price/time axes and the native last-price label.
 * HTML overlays (legend, alert bell markers, toolbars) are not part of
 * the screenshot. One exception matters: the unified price+countdown
 * axis badge is an HTML overlay AND suppresses the native series label
 * while shown, so without help the photo would lose both. When (and
 * only when) that badge is actually rendered on chart, the caller
 * passes it as `axisBadge` and it is replicated here as-is — same
 * scale position, size and colours, not a new graphic element.
 */
export interface SnapshotMetadata {
  symbol: string;
  timeframe: string;
  isDark: boolean;
  /** Signed-in username for the creator line; omit when anonymous. */
  username?: string;
  /** Capture moment (ms epoch); defaults to now. */
  capturedAtMs?: number;
  /** Chart timezone pref ("local" or IANA name) for the capture stamp. */
  timezone?: string;
  /**
   * The on-chart unified price+countdown axis badge, ONLY when it is
   * actually rendered (countdown-on-scale pref on, countdown text
   * present, price on screen). Null/omitted = badge hidden by user
   * settings, so the photo adds nothing — the native axis capture
   * (or its absence) stands exactly as the user configured it.
   */
  axisBadge?: SnapshotAxisBadge | null;
  /**
   * Pixel ratio the source canvas was rendered at (window.devicePixelRatio).
   * Pill/stamp geometry is authored in CSS px and scaled by this so the
   * branding keeps its on-screen proportions on retina-sized canvases.
   */
  pixelRatio?: number;
}

/** On-chart axis badge state, mirrored verbatim into the snapshot. */
export interface SnapshotAxisBadge {
  /** Badge anchor Y (last-price coordinate) in source-canvas CSS px. */
  y: number;
  /**
   * Price line text, present only when the user shows the symbol
   * last-price label; omitted = countdown-only badge, as on chart.
   */
  priceText?: string;
  /** Bar-close countdown text exactly as rendered on chart. */
  countdownText: string;
  /** Badge background colour (live candle colour) as rendered. */
  color: string;
  /** Price-scale width in CSS px, as rendered. */
  scaleWidth?: number;
  /** Which side the price scale sits on (default right). */
  side?: "right" | "left";
}

/** Minimal user shape needed to pick the watermark name. */
export interface SnapshotUser {
  username?: string | null;
  name?: string | null;
  email?: string | null;
}

/**
 * Watermark name for a signed-in user: username first, then display name,
 * then the email local part. Undefined for anonymous / empty users so the
 * stamp renders logo-only instead of a fake name.
 */
export function resolveSnapshotUsername(
  user: SnapshotUser | null | undefined,
): string | undefined {
  if (!user) return undefined;
  const candidates = [user.username, user.name, user.email?.split("@")[0]];
  for (const candidate of candidates) {
    const clean = normalizeSnapshotUsername(candidate);
    if (clean) return clean;
  }
  return undefined;
}

/** Trim, drop a leading "@", collapse whitespace; empty -> undefined. */
export function normalizeSnapshotUsername(
  raw: string | null | undefined,
): string | undefined {
  const clean = raw?.trim().replace(/^@+/, "").replace(/\s+/g, " ").trim();
  return clean ? clean : undefined;
}

/** "@username" label for the stamp, or null when there is no user. */
export function snapshotUsernameLabel(
  username: string | null | undefined,
): string | null {
  const clean = normalizeSnapshotUsername(username);
  return clean ? `@${clean}` : null;
}

/** Clamp the authored-geometry scale to a sane range. */
export function snapshotScale(pixelRatio: number | null | undefined): number {
  if (!pixelRatio || !Number.isFinite(pixelRatio)) return 1;
  return Math.min(3, Math.max(1, pixelRatio));
}

/**
 * True device-px-per-CSS-px of a captured canvas, derived from the
 * canvas itself vs the chart element's CSS width — never assumed from
 * window.devicePixelRatio. If takeScreenshot ever returns a CSS-sized
 * canvas on a retina display, assuming DPR would draw every overlay
 * (badge, pill, logo) at double size; deriving it cannot. Falls back
 * to the supplied ratio when widths are unavailable.
 */
export function snapshotPixelRatio(
  canvasWidth: number,
  cssWidth: number,
  fallback?: number,
): number {
  if (canvasWidth > 0 && cssWidth > 0) return canvasWidth / cssWidth;
  return fallback && Number.isFinite(fallback) && fallback > 0 ? fallback : 1;
}

/**
 * On-chart axis badge geometry (CSS px), mirroring
 * PriceAxisCountdownBadge in ChartOverlayWidgets.tsx exactly:
 * min-w-[58px], stacked py-[2px] + 11px/14 price + 10px/12 countdown
 * = 30px, countdown-only py-[1px] + 10px/14 = 16px, rounded-[2px]
 * inner corner. Single source for the snapshot replication; the
 * parity test pins these numbers to the overlay's classes.
 */
export const AXIS_BADGE_MIN_WIDTH = 58;
export const AXIS_BADGE_STACKED_HEIGHT = 30;
export const AXIS_BADGE_COUNTDOWN_HEIGHT = 16;
export const AXIS_BADGE_RADIUS = 2;
export const AXIS_BADGE_PRICE_PX = 11;
export const AXIS_BADGE_COUNTDOWN_PX = 10;

/**
 * Snapshot branding geometry (CSS px, scaled by pixel ratio at draw
 * time). Fine-tuned glass pill (Thomas, 2026-12-19 v4: v3 pill a bit
 * too big/ugly — smaller, lighter glass, no price in the pill since
 * the axis carries it; TV's tiny muted top text in quiet glass): no
 * header, no added height, one small floating translucent pill
 * top-left, branding mark on the canvas bottom-left.
 */
export const SNAPSHOT_ADDED_HEIGHT = 0;
export const SNAPSHOT_PILL_INSET = 10;
export const SNAPSHOT_PILL_RADIUS = 8;
export const SNAPSHOT_PILL_TEXT_PX = 11;
export const SNAPSHOT_PILL_PAD_X = 9;
export const SNAPSHOT_PILL_PAD_Y = 5;
export const SNAPSHOT_OVERLAY_MARK_SIZE = 20;
export const SNAPSHOT_OVERLAY_WORDMARK_PX = 14;
/** Bottom offset of the on-canvas mark: clears the time-axis labels. */
export const SNAPSHOT_OVERLAY_BOTTOM_OFFSET = 40;

/** "@username · kandl.one", or kandl.one only signed out. */
export function snapshotCreatorLine(username: string | null | undefined): string {
  const label = snapshotUsernameLabel(username);
  return label ? `${label} · kandl.one` : "kandl.one";
}

/**
 * Glass-pill text: primary "XAUUSD 15m" (no price — the axis carries
 * it; no KANDL word — the bottom-left logo already brands it),
 * secondary muted "· @ThomasK · kandl.one · 19 Dec 02:43 ICT" in the
 * chart timezone.
 */
/**
 * Bar-close countdown for a snapshot capture moment, via the shared
 * marketHours-aware helper: null when the market is closed (no forming
 * bar to count to — e.g. Saturday D), intraday only (D/W/M snapshots
 * show no countdown, as on chart badge rules). The rendered snapshot
 * badge itself mirrors the on-chart axisBadge verbatim.
 */
export function snapshotBarCloseCountdown(
  timeframe: string,
  capturedAtMs: number,
  alignment: SessionAlignment = "ny_close",
  marketOpen = true,
): string | null {
  const parsed = parseInterval(timeframe);
  if (!parsed || (parsed.unit !== "m" && parsed.unit !== "h")) return null;
  return barCloseCountdownText(capturedAtMs, timeframe, alignment, marketOpen);
}

export function snapshotPillText(meta: {
  symbol: string;
  timeframe: string;
  username?: string;
  capturedAtMs: number;
  timezone?: string;
}): { primary: string; secondary: string } {
  const primary = `${meta.symbol} ${intervalLabel(meta.timeframe)}`;
  const stamp = snapshotTimestampLabel(meta.capturedAtMs, meta.timezone).replace(
    / (\d{4}),/,
    "",
  );
  return {
    primary,
    secondary: `· ${snapshotCreatorLine(meta.username)} · ${stamp}`,
  };
}

export interface SnapshotPillLayout {
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
}

/** Floating glass pill placement: inset top-left, clamped to canvas. */
export function snapshotPillLayout(args: {
  outWidth: number;
  scale: number;
  /** Measured primary+secondary text width in device px. */
  textWidth: number;
}): SnapshotPillLayout {
  const s = args.scale;
  const inset = SNAPSHOT_PILL_INSET * s;
  const width = Math.min(
    args.textWidth + SNAPSHOT_PILL_PAD_X * 2 * s,
    Math.max(0, args.outWidth - inset * 2),
  );
  return {
    x: inset,
    y: inset,
    width,
    height: (SNAPSHOT_PILL_TEXT_PX + SNAPSHOT_PILL_PAD_Y * 2) * s,
    radius: SNAPSHOT_PILL_RADIUS * s,
  };
}

/**
 * Capture stamp in the chart's timezone, e.g. "19 Dec 2026, 02:43 ICT".
 * "local" / invalid zones fall back to the viewer's local zone — the
 * time the trader actually saw on the chart, never a bare UTC stamp
 * (unless the chart itself is set to UTC).
 */
export function snapshotTimestampLabel(
  capturedAtMs: number,
  timezone: string | undefined,
): string {
  const zone =
    timezone && timezone !== "local" ? timezone : undefined;
  // Intl renders these as "GMT+7" etc.; traders read the abbreviation.
  const abbreviations: Record<string, string> = {
    "Asia/Bangkok": "ICT",
    "Asia/Ho_Chi_Minh": "ICT",
    "Asia/Jakarta": "WIB",
    "Asia/Yangon": "MMT",
    "Asia/Singapore": "SGT",
    "Asia/Hong_Kong": "HKT",
    "Asia/Shanghai": "CST",
    "Asia/Taipei": "CST",
    "Asia/Tokyo": "JST",
    "Asia/Seoul": "KST",
    "Asia/Kolkata": "IST",
    "Asia/Karachi": "PKT",
    "Asia/Dubai": "GST",
    "Asia/Riyadh": "AST",
    "Europe/Istanbul": "TRT",
    "Africa/Johannesburg": "SAST",
    "America/Sao_Paulo": "BRT",
  };
  const format = (timeZone: string | undefined) => {
    const parts = new Intl.DateTimeFormat("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZoneName: "short",
      ...(timeZone ? { timeZone } : {}),
    }).formatToParts(new Date(capturedAtMs));
    const get = (type: string) =>
      parts.find((part) => part.type === type)?.value ?? "";
    const hour = get("hour") === "24" ? "00" : get("hour");
    const resolved =
      timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    // en-US gives real abbreviations (EST) where en-GB gives GMT-5.
    const zoneName =
      abbreviations[resolved] ??
      new Intl.DateTimeFormat("en-US", {
        timeZoneName: "short",
        ...(timeZone ? { timeZone } : {}),
      })
        .formatToParts(new Date(capturedAtMs))
        .find((part) => part.type === "timeZoneName")?.value ??
      get("timeZoneName");
    return `${get("day")} ${get("month")} ${get("year")}, ${hour}:${get("minute")} ${zoneName}`;
  };
  try {
    return format(zone);
  } catch {
    return format(undefined);
  }
}

export interface SnapshotOverlayLayout {
  /** Backing pill bounds in device px. */
  x: number;
  y: number;
  width: number;
  height: number;
  markSize: number;
  markX: number;
  markY: number;
  wordmarkX: number;
  wordmarkY: number;
}

/**
 * On-canvas branding placement: K-candle mark + "Kandl" bottom-left,
 * sitting above the time axis (bottom offset clears its labels) on a
 * subtle backing pill so it reads over candles without a footer strip.
 */
export function snapshotOverlayLayout(
  outHeight: number,
  scale: number,
  wordmarkWidth: number,
): SnapshotOverlayLayout {
  const markSize = SNAPSHOT_OVERLAY_MARK_SIZE * scale;
  const padX = 10 * scale;
  const gap = 8 * scale;
  const height = markSize + 12 * scale;
  const width = padX * 2 + markSize + gap + wordmarkWidth;
  const x = Math.round(12 * scale);
  const y = Math.round(
    outHeight - SNAPSHOT_OVERLAY_BOTTOM_OFFSET * scale - height,
  );
  return {
    x,
    y,
    width,
    height,
    markSize,
    markX: x + padX,
    markY: y + (height - markSize) / 2,
    wordmarkX: x + padX + markSize + gap,
    wordmarkY: y + height / 2,
  };
}

export interface SnapshotAxisBadgeLayout {
  x: number;
  y: number;
  width: number;
  height: number;
  /** True = stacked price+countdown; false = countdown-only. */
  hasPrice: boolean;
}

/**
 * Axis badge placement, replicating PriceAxisCountdownBadge exactly
 * (ChartOverlayWidgets.tsx): flush to the scale edge, width = price
 * scale width (min 58), stacked variant 30px tall with top at
 * max(4, y-10), countdown-only variant 16px tall with top at
 * max(12, y+9). Returns null when the badge is not rendered on chart
 * (hidden by user settings) — the photo then adds nothing.
 * Geometry in CSS px; scale at draw time.
 */
export function snapshotAxisBadgeLayout(
  badge: SnapshotAxisBadge | null | undefined,
  outWidthCss: number,
): SnapshotAxisBadgeLayout | null {
  if (!badge || !badge.countdownText || !Number.isFinite(badge.y)) return null;
  const width =
    badge.scaleWidth && badge.scaleWidth >= 46
      ? Math.round(badge.scaleWidth)
      : AXIS_BADGE_MIN_WIDTH;
  const hasPrice = Boolean(badge.priceText);
  return {
    x: badge.side === "left" ? 0 : outWidthCss - width,
    y: hasPrice
      ? Math.max(4, Math.round(badge.y - 10))
      : Math.max(12, Math.round(badge.y + 9)),
    width,
    height: hasPrice ? AXIS_BADGE_STACKED_HEIGHT : AXIS_BADGE_COUNTDOWN_HEIGHT,
    hasPrice,
  };
}

/** Opaque version of a CSS colour, as the on-chart badge renders it. */
function opaqueBadgeColor(color: string): string {
  const hex = color.match(/^#([0-9a-f]{6}|[0-9a-f]{8})$/i);
  if (hex?.[1]) return `#${hex[1].slice(0, 6)}`;
  const rgb = color.match(/rgba?\(\s*(\d+)\D+(\d+)\D+(\d+)/);
  if (rgb) return `rgb(${rgb[1]}, ${rgb[2]}, ${rgb[3]})`;
  return color || "#363a45";
}

/** Badge text colour: dark on light backgrounds, white otherwise. */
function badgeTextColor(bg: string): string {
  const hex = bg.match(/^#([0-9a-f]{6})$/i);
  const hexDigits = hex?.[1];
  const rgb = hexDigits
    ? [0, 2, 4].map((i) => parseInt(hexDigits.slice(i, i + 2), 16))
    : bg.match(/rgb\((\d+), (\d+), (\d+)\)/)?.slice(1).map(Number);
  const [r = 0, g = 0, b = 0] = rgb ?? [];
  if (!rgb) return "#ffffff";
  const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return luminance > 0.62 ? "#131722" : "#ffffff";
}

/**
 * Draw the axis badge exactly as rendered on chart: solid candle-
 * colour rectangle flush to the scale, 2px inner corner radius,
 * centred tabular text — price 11px/14 semibold over countdown
 * 10px/12 medium at 90% opacity, or countdown-only 10px/14 semibold.
 * No-op when the badge is hidden by user settings.
 */
export function drawSnapshotAxisBadge(
  ctx: CanvasRenderingContext2D,
  badge: SnapshotAxisBadge | null | undefined,
  outWidth: number,
  scale: number,
): void {
  const layout = snapshotAxisBadgeLayout(badge, outWidth / scale);
  if (!layout || !badge) return;
  const s = scale;
  const x = layout.x * s;
  const y = layout.y * s;
  const width = layout.width * s;
  const height = layout.height * s;
  const r = AXIS_BADGE_RADIUS * s;
  const bg = opaqueBadgeColor(badge.color || "#363a45");
  ctx.save();
  ctx.fillStyle = bg;
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") {
    ctx.roundRect(
      x,
      y,
      width,
      height,
      badge.side === "left" ? [0, r, r, 0] : [r, 0, 0, r],
    );
  } else {
    ctx.rect(x, y, width, height);
  }
  ctx.fill();
  ctx.fillStyle = badgeTextColor(bg);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const font = (weight: number, px: number) =>
    `${weight} ${px * s}px -apple-system, BlinkMacSystemFont, 'Inter', sans-serif`;
  const centreX = x + width / 2;
  if (layout.hasPrice) {
    // py-[2px]: price line 14px, countdown line 12px.
    ctx.font = font(600, AXIS_BADGE_PRICE_PX);
    ctx.fillText(badge.priceText as string, centreX, y + (2 + 7) * s);
    ctx.globalAlpha = 0.9;
    ctx.font = font(500, AXIS_BADGE_COUNTDOWN_PX);
    ctx.fillText(badge.countdownText, centreX, y + (2 + 14 + 6) * s);
  } else {
    ctx.font = font(600, AXIS_BADGE_COUNTDOWN_PX);
    ctx.fillText(badge.countdownText, centreX, y + height / 2);
  }
  ctx.restore();
}

/**
 * Draw the K-candle mark (same geometry as KandlMark / logo-mark.svg:
 * stem candle + wick, K arms, green breakout candle at the upper tip)
 * into a `size` x `size` box at (x, y). Ink adapts to the surface; the
 * breakout candle always stays brand green #089981.
 */
export function drawKandlMark(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  ink: string,
): void {
  const u = size / 24; // viewBox units -> device px
  const px = (v: number) => x + v * u;
  const py = (v: number) => y + v * u;
  const line = (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    width: number,
    color: string,
    alpha = 1,
  ) => {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = width * u;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(px(x1), py(y1));
    ctx.lineTo(px(x2), py(y2));
    ctx.stroke();
    ctx.restore();
  };
  const rect = (rx: number, ry: number, w: number, h: number, r: number, color: string) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    if (typeof ctx.roundRect === "function") {
      ctx.roundRect(px(rx), py(ry), w * u, h * u, r * u);
    } else {
      ctx.rect(px(rx), py(ry), w * u, h * u);
    }
    ctx.fill();
  };
  // Stem wick (behind the candle body), K arms, stem body, breakout candle.
  line(6, 2, 6, 22, 1.8, ink, 0.55);
  line(8, 11.5, 14.8, 5.8, 3.4, ink);
  line(8.2, 12.8, 16.5, 20.5, 3.4, ink);
  rect(3.5, 6, 5, 12, 1.4, ink);
  line(18.3, 1.6, 18.3, 9.6, 1.5, "#089981");
  rect(16.3, 3.4, 4, 4.8, 1, "#089981");
}

/** Truncate `text` with an ellipsis so it fits `maxWidth` per `measure`. */
export function truncateToWidth(
  text: string,
  maxWidth: number,
  measure: (value: string) => number,
): string {
  if (maxWidth <= 0) return "";
  if (measure(text) <= maxWidth) return text;
  let end = text.length;
  while (end > 1 && measure(`${text.slice(0, end)}…`) > maxWidth) end -= 1;
  return `${text.slice(0, end)}…`;
}

function buildCompositeCanvas(
  sourceCanvas: HTMLCanvasElement,
  meta: SnapshotMetadata,
): HTMLCanvasElement {
  const s = snapshotScale(meta.pixelRatio);
  const capturedAtMs = meta.capturedAtMs ?? Date.now();
  const out = document.createElement("canvas");
  // Zero added height: image is exactly the chart canvas proportions.
  out.width = sourceCanvas.width;
  out.height = sourceCanvas.height + SNAPSHOT_ADDED_HEIGHT * s;

  const ctx = out.getContext("2d");
  if (!ctx) return sourceCanvas;

  const bg = meta.isDark ? "#131722" : "#ffffff";
  const fg = meta.isDark ? "#ffffff" : "#101418";
  const muted = meta.isDark
    ? "rgba(255,255,255,0.62)"
    : "rgba(16,20,24,0.60)";
  const ink = meta.isDark ? "#f5f7fa" : "#101418";
  const font = (weight: number, px: number) =>
    `${weight} ${px * s}px -apple-system, BlinkMacSystemFont, 'Inter', sans-serif`;
  const roundRectPath = (
    x: number,
    y: number,
    w: number,
    h: number,
    r: number | number[],
  ) => {
    ctx.beginPath();
    if (typeof ctx.roundRect === "function") ctx.roundRect(x, y, w, h, r);
    else ctx.rect(x, y, w, h);
  };

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(sourceCanvas, 0, 0);
  ctx.textBaseline = "middle";

  // ── Floating glass pill, top-left on canvas ──────────────────────
  // Translucent fill + hairline border + top highlight reads as Apple
  // glass over the candles; alpha compositing lets price action show
  // through faintly, so the chart stays unobstructed.
  const pillText = snapshotPillText({ ...meta, capturedAtMs });
  ctx.font = font(600, SNAPSHOT_PILL_TEXT_PX);
  const primaryWidth = ctx.measureText(pillText.primary).width;
  ctx.font = font(500, SNAPSHOT_PILL_TEXT_PX);
  const gap = 6 * s;
  const maxTextWidth =
    out.width - (SNAPSHOT_PILL_INSET * 2 + SNAPSHOT_PILL_PAD_X * 2) * s;
  const secondary = truncateToWidth(
    pillText.secondary,
    maxTextWidth - primaryWidth - gap,
    (value) => ctx.measureText(value).width,
  );
  const secondaryWidth = secondary ? ctx.measureText(secondary).width : 0;
  const pill = snapshotPillLayout({
    outWidth: out.width,
    scale: s,
    textWidth: primaryWidth + (secondary ? gap + secondaryWidth : 0),
  });
  ctx.fillStyle = meta.isDark
    ? "rgba(16,20,28,0.38)"
    : "rgba(255,255,255,0.38)";
  roundRectPath(pill.x, pill.y, pill.width, pill.height, pill.radius);
  ctx.fill();
  ctx.strokeStyle = meta.isDark
    ? "rgba(255,255,255,0.10)"
    : "rgba(16,20,24,0.10)";
  ctx.lineWidth = Math.max(1, s);
  ctx.stroke();
  // Subtle top highlight, clipped inside the pill.
  ctx.save();
  roundRectPath(pill.x, pill.y, pill.width, pill.height, pill.radius);
  ctx.clip();
  ctx.fillStyle = meta.isDark
    ? "rgba(255,255,255,0.07)"
    : "rgba(255,255,255,0.25)";
  ctx.fillRect(pill.x, pill.y, pill.width, Math.max(1, s));
  ctx.restore();
  const pillMidY = pill.y + pill.height / 2 + 0.5 * s;
  const pillTextX = pill.x + SNAPSHOT_PILL_PAD_X * s;
  ctx.font = font(600, SNAPSHOT_PILL_TEXT_PX);
  ctx.fillStyle = fg;
  ctx.fillText(pillText.primary, pillTextX, pillMidY);
  if (secondary) {
    ctx.font = font(500, SNAPSHOT_PILL_TEXT_PX);
    ctx.fillStyle = muted;
    ctx.fillText(secondary, pillTextX + primaryWidth + gap, pillMidY);
  }

  // ── On-canvas branding, bottom-left above the time axis ──────────
  ctx.font = font(700, SNAPSHOT_OVERLAY_WORDMARK_PX);
  const overlay = snapshotOverlayLayout(
    out.height,
    s,
    ctx.measureText("Kandl").width,
  );
  ctx.save();
  ctx.globalAlpha = meta.isDark ? 0.55 : 0.75;
  ctx.fillStyle = meta.isDark ? "#0b0e14" : "#ffffff";
  roundRectPath(overlay.x, overlay.y, overlay.width, overlay.height, 8 * s);
  ctx.fill();
  ctx.restore();
  drawKandlMark(ctx, overlay.markX, overlay.markY, overlay.markSize, ink);
  ctx.fillStyle = meta.isDark ? "#d1d4dc" : "#131722";
  ctx.fillText("Kandl", overlay.wordmarkX, overlay.wordmarkY + 0.5 * s);

  // ── Axis badge, exactly as rendered on chart ─────────────────────
  // Only when the caller says it is actually shown (user settings);
  // hidden on chart = absent here, native axis capture stands.
  drawSnapshotAxisBadge(ctx, meta.axisBadge, out.width, s);

  return out;
}

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Could not encode PNG snapshot"));
    }, "image/png");
  });
}

export async function copyChartSnapshotToClipboard(
  sourceCanvas: HTMLCanvasElement,
  meta: SnapshotMetadata,
): Promise<"copied" | "downloaded"> {
  const composite = buildCompositeCanvas(sourceCanvas, meta);
  const blob = await canvasToBlob(composite);

  if (typeof navigator !== "undefined" && navigator.clipboard && typeof ClipboardItem !== "undefined") {
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      return "copied";
    } catch {
      // Fallback to direct download if clipboard permission is unavailable
    }
  }
  triggerBlobDownload(blob, meta);
  return "downloaded";
}

export async function downloadChartSnapshot(
  sourceCanvas: HTMLCanvasElement,
  meta: SnapshotMetadata,
): Promise<void> {
  const composite = buildCompositeCanvas(sourceCanvas, meta);
  const blob = await canvasToBlob(composite);
  triggerBlobDownload(blob, meta);
}

function triggerBlobDownload(blob: Blob, meta: SnapshotMetadata): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const dateStr = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `Kandl_${meta.symbol}_${meta.timeframe}_${dateStr}.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
