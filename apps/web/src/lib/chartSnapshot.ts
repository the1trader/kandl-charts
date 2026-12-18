import { intervalLabel } from "../pages/trading/intervals.ts";

/**
 * Captures the active chart canvas, composites a crisp Kandl header bar
 * (brand + symbol + timeframe + price + UTC timestamp), and either copies
 * the PNG directly to the clipboard or triggers a PNG download.
 */
export interface SnapshotMetadata {
  symbol: string;
  timeframe: string;
  priceText?: string;
  isDark: boolean;
}

function buildCompositeCanvas(
  sourceCanvas: HTMLCanvasElement,
  meta: SnapshotMetadata,
): HTMLCanvasElement {
  const headerH = 38;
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
  ctx.fillRect(0, headerH - 1, out.width, 1);

  // Kandl emblem (3 crisp bars)
  ctx.fillStyle = "#787b86";
  ctx.fillRect(14, 15, 3, 9);
  ctx.fillStyle = "#089981";
  ctx.fillRect(19, 10, 4, 16);
  ctx.fillStyle = fg;
  ctx.fillRect(25, 13, 3, 10);

  // Brand + Symbol + Timeframe + Price
  ctx.font = "700 13px -apple-system, BlinkMacSystemFont, 'Inter', sans-serif";
  ctx.fillStyle = fg;
  ctx.textBaseline = "middle";
  const title = `KANDL  ·  ${meta.symbol}  ·  ${intervalLabel(meta.timeframe)}${meta.priceText ? `  ·  ${meta.priceText}` : ""}`;
  ctx.fillText(title, 38, headerH / 2);

  // Right-aligned timestamp
  const stamp = new Date().toISOString().replace("T", " ").slice(0, 19) + " UTC";
  ctx.font = "500 11px ui-monospace, SFMono-Regular, Menlo, monospace";
  ctx.fillStyle = muted;
  const stampWidth = ctx.measureText(stamp).width;
  ctx.fillText(stamp, Math.max(38, out.width - stampWidth - 14), headerH / 2);

  // Chart image
  ctx.drawImage(sourceCanvas, 0, headerH);

  // Bottom-left Kandl stamp on the chart area
  ctx.fillStyle = meta.isDark ? "rgba(19,23,34,0.8)" : "rgba(255,255,255,0.85)";
  ctx.fillRect(12, out.height - 32, 74, 22);
  ctx.strokeStyle = border;
  ctx.strokeRect(12, out.height - 32, 74, 22);
  ctx.fillStyle = "#089981";
  ctx.fillRect(20, out.height - 27, 3, 12);
  ctx.font = "700 10px -apple-system, BlinkMacSystemFont, 'Inter', sans-serif";
  ctx.fillStyle = fg;
  ctx.fillText("KANDL", 29, out.height - 20);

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
