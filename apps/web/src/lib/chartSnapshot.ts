import { intervalLabel, parseInterval } from "../pages/trading/intervals.ts";
import {
  formatCountdown,
  getCandleBucketTime,
  getCandleCloseTimeMs,
  type SessionAlignment,
} from "../pages/trading/utils.ts";

/**
 * Captures the active chart canvas and composites quiet Kandl branding
 * with ZERO added height — the image is exactly the chart canvas:
 * a floating glass pill top-left (symbol/timeframe/price, creator,
 * capture time in the chart timezone), a small K-candle + Kandl mark
 * bottom-left, and — when live — a compact countdown chip on the
 * price line. Either copies the PNG to the clipboard or downloads it.
 *
 * Capture scope: `chart.takeScreenshot()` composites every pane canvas,
 * which includes series primitives — drawings (drawings-primitive.ts),
 * custom indicators and built-in plugins all render into the pane canvas.
 * HTML overlays (legend, alert bell markers, toolbars) are not part of
 * the screenshot; the pill + overlay replace that context on the image.
 */
export interface SnapshotMetadata {
  symbol: string;
  timeframe: string;
  priceText?: string;
  isDark: boolean;
  /** Signed-in username for the creator line; omit when anonymous. */
  username?: string;
  /** Capture moment (ms epoch); defaults to now. Drives the countdown. */
  capturedAtMs?: number;
  /** True when the feed is live at capture; gates the Live signal. */
  isLive?: boolean;
  /** Bar-boundary alignment for the countdown (default NY close). */
  sessionAlignment?: SessionAlignment;
  /** Chart timezone pref ("local" or IANA name) for the capture stamp. */
  timezone?: string;
  /** Last-price Y in source-canvas CSS px; anchors the countdown chip. */
  priceY?: number;
  /** Price-scale width in CSS px (kept for caller compat; chip is compact). */
  priceScaleWidth?: number;
  /** Which side the price scale sits on (default right). */
  scaleSide?: "right" | "left";
  /**
   * Pixel ratio the source canvas was rendered at (window.devicePixelRatio).
   * Pill/stamp geometry is authored in CSS px and scaled by this so the
   * branding keeps its on-screen proportions on retina-sized canvases.
   */
  pixelRatio?: number;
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
 * Snapshot branding geometry (CSS px, scaled by pixel ratio at draw
 * time). Glass-pill design (Thomas, 2026-12-19: header strip still too
 * big, price highlight too huge, live dot unnecessary — the countdown
 * itself is the live status): no header, no added height, one floating
 * translucent pill top-left, compact countdown chip on the price line,
 * branding mark on the canvas bottom-left.
 */
export const SNAPSHOT_ADDED_HEIGHT = 0;
export const SNAPSHOT_PILL_INSET = 12;
export const SNAPSHOT_PILL_RADIUS = 11;
export const SNAPSHOT_PILL_TEXT_PX = 12.5;
export const SNAPSHOT_PILL_PAD_X = 12;
export const SNAPSHOT_PILL_PAD_Y = 7;
export const SNAPSHOT_CHIP_TEXT_PX = 11;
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
 * Glass-pill text: primary "XAUUSD · 15m · 3655.96" (no KANDL word —
 * the bottom-left logo already brands it), secondary muted
 * "@ThomasK · kandl.one · 19 Dec 02:43 ICT" in the chart timezone.
 */
export function snapshotPillText(meta: {
  symbol: string;
  timeframe: string;
  priceText?: string;
  username?: string;
  capturedAtMs: number;
  timezone?: string;
}): { primary: string; secondary: string } {
  const primary = `${meta.symbol} · ${intervalLabel(meta.timeframe)}${meta.priceText ? ` · ${meta.priceText}` : ""}`;
  const stamp = snapshotTimestampLabel(meta.capturedAtMs, meta.timezone).replace(
    / (\d{4}),/,
    "",
  );
  return {
    primary,
    secondary: `${snapshotCreatorLine(meta.username)} · ${stamp}`,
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
 * Countdown to the current bar's close at capture time, e.g. "7:33".
 * Intraday timeframes only — for D/W/M a countdown is noise in a shared
 * image, so it returns null and no countdown chip is drawn.
 * Boundaries follow the series session alignment (NY close default),
 * same math as the on-chart countdown.
 */
export function snapshotBarCloseCountdown(
  timeframe: string,
  capturedAtMs: number,
  alignment: SessionAlignment = "ny_close",
): string | null {
  const parsed = parseInterval(timeframe);
  if (!parsed || (parsed.unit !== "m" && parsed.unit !== "h")) return null;
  const bucketStartSec = getCandleBucketTime(capturedAtMs, timeframe, alignment);
  const closeMs = getCandleCloseTimeMs(bucketStartSec, timeframe, alignment);
  const remainingSec = Math.max(0, (closeMs - capturedAtMs) / 1000);
  return formatCountdown(remainingSec);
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

export interface SnapshotCountdownChipLayout {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Countdown chip placement: compact, flush to the scale edge, centred
 * on the last-price Y, clamped inside the canvas. Countdown only —
 * the axis already shows the price, and the countdown itself is the
 * live signal (no dot, no repeated price). Roughly half the area of
 * the old two-line price tag.
 */
export function snapshotCountdownChipLayout(args: {
  outWidth: number;
  outHeight: number;
  /** Last-price Y in device px. */
  priceY: number;
  /** Measured countdown text width in device px. */
  countdownWidth: number;
  side: "right" | "left" | undefined;
  scale: number;
}): SnapshotCountdownChipLayout {
  const s = args.scale;
  const width = Math.min(args.countdownWidth + 16 * s, args.outWidth * 0.3);
  const height = 20 * s;
  const minY = 8 * s;
  const maxY = args.outHeight - SNAPSHOT_OVERLAY_BOTTOM_OFFSET * s - height;
  const y = Math.min(
    Math.max(args.priceY - height / 2, minY),
    Math.max(minY, maxY),
  );
  return {
    x: args.side === "left" ? 0 : args.outWidth - width,
    y,
    width,
    height,
  };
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
  const mono = (weight: number, px: number) =>
    `${weight} ${px * s}px ui-monospace, 'SF Mono', Menlo, monospace`;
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
  const gap = 8 * s;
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
    ? "rgba(16,20,28,0.52)"
    : "rgba(255,255,255,0.55)";
  roundRectPath(pill.x, pill.y, pill.width, pill.height, pill.radius);
  ctx.fill();
  ctx.strokeStyle = meta.isDark
    ? "rgba(255,255,255,0.14)"
    : "rgba(16,20,24,0.10)";
  ctx.lineWidth = Math.max(1, s);
  ctx.stroke();
  // Subtle top highlight, clipped inside the pill.
  ctx.save();
  roundRectPath(pill.x, pill.y, pill.width, pill.height, pill.radius);
  ctx.clip();
  ctx.fillStyle = meta.isDark
    ? "rgba(255,255,255,0.10)"
    : "rgba(255,255,255,0.35)";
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

  // ── Countdown chip on the price line ─────────────────────────────
  // Countdown only: the axis already shows price, and the countdown
  // itself is the live status. Non-live / D/W/M = no chip.
  if (meta.isLive && meta.priceY != null && Number.isFinite(meta.priceY)) {
    const countdown = snapshotBarCloseCountdown(
      meta.timeframe,
      capturedAtMs,
      meta.sessionAlignment,
    );
    if (countdown) {
      ctx.font = mono(600, SNAPSHOT_CHIP_TEXT_PX);
      const chip = snapshotCountdownChipLayout({
        outWidth: out.width,
        outHeight: out.height,
        priceY: meta.priceY * s,
        countdownWidth: ctx.measureText(countdown).width,
        side: meta.scaleSide,
        scale: s,
      });
      ctx.fillStyle = meta.isDark
        ? "rgba(4,47,40,0.72)"
        : "rgba(6,122,104,0.88)";
      const r = 5 * s;
      roundRectPath(
        chip.x,
        chip.y,
        chip.width,
        chip.height,
        meta.scaleSide === "left" ? [0, r, r, 0] : [r, 0, 0, r],
      );
      ctx.fill();
      ctx.strokeStyle = "rgba(46,230,168,0.35)";
      ctx.lineWidth = Math.max(1, s);
      ctx.stroke();
      ctx.fillStyle = "#d9fff2";
      ctx.textAlign = "center";
      ctx.fillText(
        countdown,
        chip.x + chip.width / 2,
        chip.y + chip.height / 2 + 0.5 * s,
      );
      ctx.textAlign = "left";
    }
  }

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
