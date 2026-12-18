import { intervalLabel, parseInterval } from "../pages/trading/intervals.ts";
import {
  formatCountdown,
  getCandleBucketTime,
  getCandleCloseTimeMs,
  type SessionAlignment,
} from "../pages/trading/utils.ts";

/**
 * Captures the active chart canvas and composites Kandl branding around
 * it: a header (K-candle mark + symbol/timeframe/price, live bar-close
 * countdown, "@username · created with kandl.one" creator line, UTC
 * timestamp) and a footer strip below the time axis (mark + Kandl
 * wordmark). Either copies the PNG to the clipboard or downloads it.
 *
 * Capture scope: `chart.takeScreenshot()` composites every pane canvas,
 * which includes series primitives — drawings (drawings-primitive.ts),
 * custom indicators and built-in plugins all render into the pane canvas.
 * HTML overlays (legend, alert bell markers, toolbars) are not part of
 * the screenshot; the header + stamp replace that context on the image.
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
  /**
   * Pixel ratio the source canvas was rendered at (window.devicePixelRatio).
   * Header/stamp geometry is authored in CSS px and scaled by this so the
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
 * time). The mark is the real K-candle (components/KandlLogo.tsx,
 * 24-unit viewBox) — never a generic bars glyph — sized to read at a
 * glance in a shared image. Branding lives in a header above the chart
 * and a footer strip below the time axis; nothing overlays the axis
 * labels or the candles.
 */
export const SNAPSHOT_HEADER_HEIGHT = 64;
export const SNAPSHOT_HEADER_MARK_SIZE = 34;
export const SNAPSHOT_HEADER_TITLE_PX = 16;
export const SNAPSHOT_FOOTER_HEIGHT = 46;
export const SNAPSHOT_FOOTER_MARK_SIZE = 26;

/** "@username · created with kandl.one", or kandl.one only signed out. */
export function snapshotCreatorLine(username: string | null | undefined): string {
  const label = snapshotUsernameLabel(username);
  return label ? `${label} · created with kandl.one` : "created with kandl.one";
}

/**
 * Countdown to the current bar's close at capture time, e.g. "7:33".
 * Intraday timeframes only — for D/W/M a countdown is noise in a shared
 * image, so it returns null and the header shows the Live dot alone.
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
 * Live signal for the header: "Live · closes in 7:33" intraday, plain
 * "Live" on D/W/M, null when the feed isn't live (no fake signal).
 */
export function snapshotLiveLabel(
  timeframe: string,
  capturedAtMs: number,
  isLive: boolean | undefined,
  alignment: SessionAlignment = "ny_close",
): string | null {
  if (!isLive) return null;
  const countdown = snapshotBarCloseCountdown(timeframe, capturedAtMs, alignment);
  return countdown ? `Live · closes in ${countdown}` : "Live";
}

export interface SnapshotFooterLayout {
  /** Footer strip top edge in device px. */
  y: number;
  height: number;
  /** K-candle mark size in device px. */
  markSize: number;
  markX: number;
  wordmarkX: number;
}

/** Footer placement: strip below the chart, mark + wordmark bottom-left. */
export function snapshotFooterLayout(
  outHeight: number,
  scale: number,
): SnapshotFooterLayout {
  const height = Math.round(SNAPSHOT_FOOTER_HEIGHT * scale);
  const markSize = SNAPSHOT_FOOTER_MARK_SIZE * scale;
  const markX = Math.round(16 * scale);
  return {
    y: outHeight - height,
    height,
    markSize,
    markX,
    wordmarkX: markX + markSize + Math.round(10 * scale),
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
  const headerH = Math.round(SNAPSHOT_HEADER_HEIGHT * s);
  const footerH = Math.round(SNAPSHOT_FOOTER_HEIGHT * s);
  const out = document.createElement("canvas");
  out.width = sourceCanvas.width;
  out.height = sourceCanvas.height + headerH + footerH;

  const ctx = out.getContext("2d");
  if (!ctx) return sourceCanvas;

  const bg = meta.isDark ? "#131722" : "#ffffff";
  const strip = meta.isDark ? "#171b26" : "#f8f9fd";
  const border = meta.isDark ? "#2a2e39" : "#e0e3eb";
  const fg = meta.isDark ? "#d1d4dc" : "#131722";
  const muted = meta.isDark ? "#787b86" : "#6a6d78";
  const ink = meta.isDark ? "#f5f7fa" : "#101418";
  const hairline = Math.max(1, Math.round(s));

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, out.width, out.height);

  // ── Header strip ──────────────────────────────────────────────────
  ctx.fillStyle = strip;
  ctx.fillRect(0, 0, out.width, headerH);
  ctx.fillStyle = border;
  ctx.fillRect(0, headerH - hairline, out.width, hairline);

  // Real K-candle mark, sized to read at a glance in a shared image.
  const headerMark = SNAPSHOT_HEADER_MARK_SIZE * s;
  const headerMarkX = 16 * s;
  drawKandlMark(ctx, headerMarkX, (headerH - headerMark) / 2, headerMark, ink);
  const titleX = headerMarkX + headerMark + 12 * s;
  ctx.textBaseline = "middle";

  // Brand + symbol + timeframe + price (top row)
  ctx.font = `700 ${SNAPSHOT_HEADER_TITLE_PX * s}px -apple-system, BlinkMacSystemFont, 'Inter', sans-serif`;
  ctx.fillStyle = fg;
  const title = `KANDL  ·  ${meta.symbol}  ·  ${intervalLabel(meta.timeframe)}${meta.priceText ? `  ·  ${meta.priceText}` : ""}`;
  const titleY = 23 * s;
  ctx.fillText(title, titleX, titleY);
  const titleWidth = ctx.measureText(title).width;

  // Live signal: green dot + bar-close countdown at capture moment.
  const liveLabel = snapshotLiveLabel(
    meta.timeframe,
    capturedAtMs,
    meta.isLive,
    meta.sessionAlignment,
  );
  if (liveLabel) {
    const dotR = 4 * s;
    const dotX = titleX + titleWidth + 18 * s;
    ctx.fillStyle = "#089981";
    ctx.beginPath();
    ctx.arc(dotX, titleY, dotR, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = `600 ${13 * s}px -apple-system, BlinkMacSystemFont, 'Inter', sans-serif`;
    ctx.fillStyle = meta.isDark ? "#26c6a2" : "#067a68";
    ctx.fillText(liveLabel, dotX + dotR + 7 * s, titleY);
  }

  // Creator line (second row, quiet)
  ctx.font = `500 ${12.5 * s}px -apple-system, BlinkMacSystemFont, 'Inter', sans-serif`;
  ctx.fillStyle = muted;
  ctx.fillText(snapshotCreatorLine(meta.username), titleX, 45 * s);

  // Right-aligned timestamp
  const stamp = new Date(capturedAtMs).toISOString().replace("T", " ").slice(0, 19) + " UTC";
  ctx.font = `500 ${12 * s}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.fillStyle = muted;
  const stampWidth = ctx.measureText(stamp).width;
  ctx.fillText(stamp, Math.max(titleX, out.width - stampWidth - 16 * s), titleY);

  // ── Chart image (axis labels untouched) ───────────────────────────
  ctx.drawImage(sourceCanvas, 0, headerH);

  // ── Footer strip below the time axis ──────────────────────────────
  const footer = snapshotFooterLayout(out.height, s);
  ctx.fillStyle = strip;
  ctx.fillRect(0, footer.y, out.width, footer.height);
  ctx.fillStyle = border;
  ctx.fillRect(0, footer.y, out.width, hairline);
  drawKandlMark(
    ctx,
    footer.markX,
    footer.y + (footer.height - footer.markSize) / 2,
    footer.markSize,
    ink,
  );
  ctx.font = `700 ${16 * s}px -apple-system, BlinkMacSystemFont, 'Inter', sans-serif`;
  ctx.fillStyle = fg;
  ctx.fillText("Kandl", footer.wordmarkX, footer.y + footer.height / 2 + 0.5 * s);
  ctx.font = `500 ${12.5 * s}px -apple-system, BlinkMacSystemFont, 'Inter', sans-serif`;
  ctx.fillStyle = muted;
  const siteWidth = ctx.measureText("kandl.one").width;
  ctx.fillText(
    "kandl.one",
    Math.max(footer.wordmarkX, out.width - siteWidth - 16 * s),
    footer.y + footer.height / 2 + 0.5 * s,
  );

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
