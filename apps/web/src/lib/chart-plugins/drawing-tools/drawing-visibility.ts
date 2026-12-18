import type { DrawingLine } from "../../../pages/trading/constants";

/** TradingView visibility-tab timeframe classes. */
export type TfClass = "minutes" | "hours" | "days" | "weeks" | "months";

export const TF_CLASSES: ReadonlyArray<{ id: TfClass; label: string }> = [
  { id: "minutes", label: "Minutes" },
  { id: "hours", label: "Hours" },
  { id: "days", label: "Days" },
  { id: "weeks", label: "Weeks" },
  { id: "months", label: "Months" },
];

/** Class of a timeframe id (`15m` minutes, `4h` hours, `1d`/`1w`/`1M`…). */
export function tfClassOf(tf: string | undefined): TfClass | null {
  const m = /^(\d+)(m|h|d|w|M)$/.exec((tf ?? "").trim());
  if (!m) return null;
  switch (m[2]) {
    case "m":
      return "minutes";
    case "h":
      return "hours";
    case "d":
      return "days";
    case "w":
      return "weeks";
    default:
      return "months";
  }
}

/**
 * Whether a drawing shows on `tf`. The class list wins when set (empty =
 * hidden everywhere); otherwise the legacy all/only-created-tf scope.
 * Unknown timeframe ids never hide a drawing.
 */
export function isDrawingVisibleOnTf(
  d: Pick<DrawingLine, "visibility" | "visibilityClasses" | "createdTf">,
  tf: string,
): boolean {
  if (d.visibilityClasses) {
    const cls = tfClassOf(tf);
    return cls === null || d.visibilityClasses.includes(cls);
  }
  return d.visibility !== "tf" || d.createdTf === tf;
}

/** Checkbox state for the Visibility tab, derived from legacy scope. */
export function visibilityClassesOf(
  d: Pick<DrawingLine, "visibility" | "visibilityClasses" | "createdTf">,
  currentTf: string,
): TfClass[] {
  if (d.visibilityClasses) return [...d.visibilityClasses];
  if (d.visibility === "tf") {
    const cls = tfClassOf(d.createdTf ?? currentTf);
    return cls ? [cls] : TF_CLASSES.map((c) => c.id);
  }
  return TF_CLASSES.map((c) => c.id);
}

// ── Coordinates-tab datetime editing ────────────────────────────────────────

/** Epoch seconds → `datetime-local` input value (local time). */
export function epochToDatetimeLocal(epochSec: number): string {
  const d = new Date(epochSec * 1000);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}`
  );
}

/** `datetime-local` input value → epoch seconds, null when unparseable. */
export function datetimeLocalToEpoch(value: string): number | null {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}
