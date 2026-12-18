import { intervalLabel } from "../pages/trading/intervals.ts";

/**
 * Captures the active chart canvas, composites a crisp Kandl header bar
 * (brand + symbol + timeframe + price + UTC timestamp) and a bottom-left
 * Kandl stamp carrying the signed-in user's "@username" watermark (logo
 * only when signed out), and either copies the PNG directly to the
 * clipboard or triggers a PNG download.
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
  /** Signed-in username for the "@username" watermark; omit when anonymous. */
  username?: string;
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
 * Bottom-left stamp box width in device px: left pad + emblem bar + gap +
 * "KANDL" + optional gap + "@username" + right pad. All inputs except the
 * measured text widths are CSS px scaled by `scale`.
 */
export function snapshotStampWidth(
  brandTextWidth: number,
  usernameTextWidth: number,
  scale: number,
): number {
  const pad = 8 * scale;
  const bar = 3 * scale;
  const gap = 6 * scale;
  const userPart = usernameTextWidth > 0 ? gap + usernameTextWidth : 0;
  return Math.ceil(pad + bar + gap + brandTextWidth + userPart + pad);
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
  const headerH = Math.round(38 * s);
  const out = document.createElement("canvas");
  out.width = sourceCanvas.width;
  out.height = sourceCanvas.height + headerH;

  const ctx = out.getContext("2d");
  if (!ctx) return sourceCanvas;

  const bg = meta.isDark ? "#131722" : "#ffffff";
  const border = meta.isDark ? "#2a2e39" : "#e0e3eb";
  const fg = meta.isDark ? "#d1d4dc" : "#131722";
  const muted = meta.isDark ? "#787b86" : "#6a6d78";

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, out.width, out.height);

  // Header strip
  ctx.fillStyle = meta.isDark ? "#171b26" : "#f8f9fd";
  ctx.fillRect(0, 0, out.width, headerH);
  ctx.fillStyle = border;
  ctx.fillRect(0, headerH - Math.max(1, Math.round(s)), out.width, Math.max(1, Math.round(s)));

  // Kandl emblem (3 crisp bars)
  ctx.fillStyle = "#787b86";
  ctx.fillRect(14 * s, 15 * s, 3 * s, 9 * s);
  ctx.fillStyle = "#089981";
  ctx.fillRect(19 * s, 10 * s, 4 * s, 16 * s);
  ctx.fillStyle = fg;
  ctx.fillRect(25 * s, 13 * s, 3 * s, 10 * s);

  // Brand + Symbol + Timeframe + Price
  ctx.font = `700 ${13 * s}px -apple-system, BlinkMacSystemFont, 'Inter', sans-serif`;
  ctx.fillStyle = fg;
  ctx.textBaseline = "middle";
  const title = `KANDL  ·  ${meta.symbol}  ·  ${intervalLabel(meta.timeframe)}${meta.priceText ? `  ·  ${meta.priceText}` : ""}`;
  ctx.fillText(title, 38 * s, headerH / 2);

  // Right-aligned timestamp
  const stamp = new Date().toISOString().replace("T", " ").slice(0, 19) + " UTC";
  ctx.font = `500 ${11 * s}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.fillStyle = muted;
  const stampWidth = ctx.measureText(stamp).width;
  ctx.fillText(stamp, Math.max(38 * s, out.width - stampWidth - 14 * s), headerH / 2);

  // Chart image
  ctx.drawImage(sourceCanvas, 0, headerH);

  // Bottom-left Kandl stamp on the chart area, with "@username" watermark
  // for signed-in users (logo only when anonymous).
  const brandFont = `700 ${10 * s}px -apple-system, BlinkMacSystemFont, 'Inter', sans-serif`;
  const userFont = `600 ${10 * s}px -apple-system, BlinkMacSystemFont, 'Inter', sans-serif`;
  ctx.font = brandFont;
  const brandWidth = ctx.measureText("KANDL").width;
  let userLabel = snapshotUsernameLabel(meta.username);
  let userWidth = 0;
  if (userLabel) {
    ctx.font = userFont;
    // Keep the stamp inside the chart: username gets at most ~45% width.
    const maxUserWidth = Math.max(0, out.width * 0.45 - snapshotStampWidth(brandWidth, 0, s));
    userLabel = truncateToWidth(userLabel, maxUserWidth, (v) => ctx.measureText(v).width);
    userWidth = userLabel ? ctx.measureText(userLabel).width : 0;
    if (!userLabel) userLabel = null;
  }
  const boxW = snapshotStampWidth(brandWidth, userWidth, s);
  const boxH = Math.round(22 * s);
  const boxX = Math.round(12 * s);
  const boxY = out.height - Math.round(10 * s) - boxH;
  ctx.fillStyle = meta.isDark ? "rgba(19,23,34,0.8)" : "rgba(255,255,255,0.85)";
  ctx.fillRect(boxX, boxY, boxW, boxH);
  ctx.strokeStyle = border;
  ctx.lineWidth = Math.max(1, Math.round(s));
  ctx.strokeRect(boxX, boxY, boxW, boxH);
  ctx.fillStyle = "#089981";
  ctx.fillRect(boxX + 8 * s, boxY + 5 * s, 3 * s, 12 * s);
  ctx.textBaseline = "middle";
  ctx.font = brandFont;
  ctx.fillStyle = fg;
  const textY = boxY + boxH / 2 + 0.5 * s;
  ctx.fillText("KANDL", boxX + 17 * s, textY);
  if (userLabel) {
    ctx.font = userFont;
    ctx.fillStyle = muted;
    ctx.fillText(userLabel, boxX + 17 * s + brandWidth + 6 * s, textY);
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
