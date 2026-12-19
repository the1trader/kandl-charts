import { intervalLabel, parseInterval } from "../pages/trading/intervals.ts";
import {
  formatCountdown,
  getCandleBucketTime,
  getCandleCloseTimeMs,
  type SessionAlignment,
} from "../pages/trading/utils.ts";

/**
 * Captures the active chart canvas and composites quiet Kandl branding:
 * a slim text-only header (symbol/timeframe/price, creator line, capture
 * time in the chart timezone), a small K-candle + Kandl mark ON the
 * canvas bottom-left, and — when live — a price tag on the price line
 * carrying the bar-close countdown. Total added height is the header
 * alone; the chart keeps its space. Either copies the PNG to the
 * clipboard or downloads it.
 *
 * Capture scope: `chart.takeScreenshot()` composites every pane canvas,
 * which includes series primitives — drawings (drawings-primitive.ts),
 * custom indicators and built-in plugins all render into the pane canvas.
 * HTML overlays (legend, alert bell markers, toolbars) are not part of
 * the screenshot; the header + overlay replace that context on the image.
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
  /** Last-price Y in source-canvas CSS px; anchors the price tag. */
  priceY?: number;
  /** Price-scale width in CSS px; sizes the price tag like the axis. */
  priceScaleWidth?: number;
  /** Which side the price scale sits on (default right). */
  scaleSide?: "right" | "left";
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
 * time). Deliberately slim (Thomas, 2026-12-19: the 64px header +
 * 46px footer version was overkill and stole chart space): one 36px
 * text-only header, no footer strip, branding mark on the canvas.
 */
export const SNAPSHOT_HEADER_HEIGHT = 36;
export const SNAPSHOT_HEADER_TITLE_PX = 14;
export const SNAPSHOT_OVERLAY_MARK_SIZE = 20;
export const SNAPSHOT_OVERLAY_WORDMARK_PX = 14;
/** Bottom offset of the on-canvas mark: clears the time-axis labels. */
export const SNAPSHOT_OVERLAY_BOTTOM_OFFSET = 40;

/** "@username · created with kandl.one", or kandl.one only signed out. */
export function snapshotCreatorLine(username: string | null | undefined): string {
  const label = snapshotUsernameLabel(username);
  return label ? `${label} · created with kandl.one` : "created with kandl.one";
}

/**
 * Countdown to the current bar's close at capture time, e.g. "7:33".
 * Intraday timeframes only — for D/W/M a countdown is noise in a shared
 * image, so it returns null and the price tag shows the price alone.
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

export interface SnapshotPriceTagLayout {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Price tag placement on the price line: flush to the scale edge,
 * centred on the last-price Y, clamped inside the chart area (below
 * the header, above the time axis) so it never leaves the image.
 */
export function snapshotPriceTagLayout(args: {
  outWidth: number;
  outHeight: number;
  headerHeight: number;
  /** Last-price Y in device px, already offset by the header. */
  priceY: number;
  scaleWidthCss: number | undefined;
  side: "right" | "left" | undefined;
  hasCountdown: boolean;
  scale: number;
}): SnapshotPriceTagLayout {
  const s = args.scale;
  const width = Math.min(
    Math.max(58, args.scaleWidthCss ?? 68) * s,
    args.outWidth * 0.3,
  );
  const height = (args.hasCountdown ? 30 : 18) * s;
  const minY = args.headerHeight + 4 * s;
  const maxY = args.outHeight - SNAPSHOT_OVERLAY_BOTTOM_OFFSET * s - height;
  const y = Math.min(Math.max(args.priceY - height / 2, minY), Math.max(minY, maxY));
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
  const headerH = Math.round(SNAPSHOT_HEADER_HEIGHT * s);
  const out = document.createElement("canvas");
  out.width = sourceCanvas.width;
  out.height = sourceCanvas.height + headerH;

  const ctx = out.getContext("2d");
  if (!ctx) return sourceCanvas;

  const bg = meta.isDark ? "#131722" : "#ffffff";
  const strip = meta.isDark ? "#171b26" : "#f8f9fd";
  const border = meta.isDark ? "#2a2e39" : "#e0e3eb";
  const fg = meta.isDark ? "#d1d4dc" : "#131722";
  const muted = meta.isDark ? "#787b86" : "#6a6d78";
  const ink = meta.isDark ? "#f5f7fa" : "#101418";
  const hairline = Math.max(1, Math.round(s));
  const font = (weight: number, px: number) =>
    `${weight} ${px * s}px -apple-system, BlinkMacSystemFont, 'Inter', sans-serif`;

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, out.width, out.height);

  // ── Slim text-only header ─────────────────────────────────────────
  ctx.fillStyle = strip;
  ctx.fillRect(0, 0, out.width, headerH);
  ctx.fillStyle = border;
  ctx.fillRect(0, headerH - hairline, out.width, hairline);
  ctx.textBaseline = "middle";
  const midY = headerH / 2 + 0.5 * s;
  const leftX = 14 * s;

  // Capture time in the chart timezone, right-aligned.
  const stamp = snapshotTimestampLabel(capturedAtMs, meta.timezone);
  ctx.font = font(500, 12);
  const stampWidth = ctx.measureText(stamp).width;
  const stampX = out.width - stampWidth - 14 * s;
  ctx.fillStyle = muted;
  ctx.fillText(stamp, stampX, midY);

  // Brand + symbol + timeframe + price, then the creator line muted
  // on the same row — one quiet line, no logo mark up top.
  const title = `KANDL  ·  ${meta.symbol}  ·  ${intervalLabel(meta.timeframe)}${meta.priceText ? `  ·  ${meta.priceText}` : ""}`;
  ctx.font = font(700, SNAPSHOT_HEADER_TITLE_PX);
  ctx.fillStyle = fg;
  ctx.fillText(title, leftX, midY);
  const creatorX = leftX + ctx.measureText(title).width + 14 * s;
  ctx.font = font(500, 12);
  ctx.fillStyle = muted;
  const creator = truncateToWidth(
    snapshotCreatorLine(meta.username),
    stampX - creatorX - 16 * s,
    (value) => ctx.measureText(value).width,
  );
  if (creator) ctx.fillText(creator, creatorX, midY);

  // ── Chart image (axis labels untouched) ───────────────────────────
  ctx.drawImage(sourceCanvas, 0, headerH);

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
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") {
    ctx.roundRect(overlay.x, overlay.y, overlay.width, overlay.height, 8 * s);
  } else {
    ctx.rect(overlay.x, overlay.y, overlay.width, overlay.height);
  }
  ctx.fill();
  ctx.restore();
  drawKandlMark(ctx, overlay.markX, overlay.markY, overlay.markSize, ink);
  ctx.fillStyle = fg;
  ctx.fillText("Kandl", overlay.wordmarkX, overlay.wordmarkY + 0.5 * s);

  // ── Price tag on the price line: price + bar-close countdown ────
  // The live signal lives here, on the line, like the on-chart badge —
  // not as header text. Non-live feed = no tag, no fake signal.
  if (meta.isLive && meta.priceText && meta.priceY != null && Number.isFinite(meta.priceY)) {
    const countdown = snapshotBarCloseCountdown(
      meta.timeframe,
      capturedAtMs,
      meta.sessionAlignment,
    );
    const tag = snapshotPriceTagLayout({
      outWidth: out.width,
      outHeight: out.height,
      headerHeight: headerH,
      priceY: headerH + meta.priceY * s,
      scaleWidthCss: meta.priceScaleWidth,
      side: meta.scaleSide,
      hasCountdown: Boolean(countdown),
      scale: s,
    });
    ctx.fillStyle = "#067a68";
    ctx.beginPath();
    if (typeof ctx.roundRect === "function") {
      const r = 3 * s;
      // Flush to the scale edge: round only the chart-facing corners.
      if (meta.scaleSide === "left") {
        ctx.roundRect(tag.x, tag.y, tag.width, tag.height, [0, r, r, 0]);
      } else {
        ctx.roundRect(tag.x, tag.y, tag.width, tag.height, [r, 0, 0, r]);
      }
    } else {
      ctx.rect(tag.x, tag.y, tag.width, tag.height);
    }
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "center";
    const tagCx = tag.x + tag.width / 2;
    if (countdown) {
      ctx.font = font(600, 11);
      ctx.fillText(meta.priceText, tagCx, tag.y + 9 * s);
      // Tiny live dot + countdown on the second line.
      ctx.font = font(500, 10);
      const cdWidth = ctx.measureText(countdown).width;
      const dotR = 2.5 * s;
      const cdY = tag.y + 21.5 * s;
      ctx.fillStyle = "#2ee6a8";
      ctx.beginPath();
      ctx.arc(tagCx - cdWidth / 2 - 8 * s, cdY, dotR, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.fillText(countdown, tagCx + 4 * s, cdY);
    } else {
      ctx.font = font(600, 11);
      ctx.fillText(meta.priceText, tagCx, tag.y + tag.height / 2 + 0.5 * s);
    }
    ctx.textAlign = "left";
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
