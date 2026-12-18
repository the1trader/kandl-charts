export interface ParsedColorAlpha {
  hex: string;
  r: number;
  g: number;
  b: number;
  opacity: number;
}

/** Parse `#rgb`, `#rrggbb`, `#rrggbbaa`, or `rgb()/rgba()` into RGB + 0..100 opacity. */
export function parseColorWithAlpha(raw: string, fallback = "#2962ff"): ParsedColorAlpha {
  const c = (raw || "").trim();
  const rgba =
    /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(c);
  if (rgba) {
    const r = Math.min(255, Math.max(0, Number(rgba[1])));
    const g = Math.min(255, Math.max(0, Number(rgba[2])));
    const b = Math.min(255, Math.max(0, Number(rgba[3])));
    const a = rgba[4] !== undefined ? Math.min(1, Math.max(0, Number(rgba[4]))) : 1;
    const hex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
    return { hex, r, g, b, opacity: Math.round(a * 100) };
  }

  const clean = c.startsWith("#") ? c.slice(1) : c;
  if (/^[0-9a-f]{3}$/i.test(clean)) {
    const r = parseInt(clean[0]! + clean[0]!, 16);
    const g = parseInt(clean[1]! + clean[1]!, 16);
    const b = parseInt(clean[2]! + clean[2]!, 16);
    const hex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
    return { hex, r, g, b, opacity: 100 };
  }
  if (/^[0-9a-f]{6}$/i.test(clean)) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return { hex: `#${clean.toLowerCase()}`, r, g, b, opacity: 100 };
  }
  if (/^[0-9a-f]{8}$/i.test(clean)) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    const a = parseInt(clean.slice(6, 8), 16) / 255;
    return { hex: `#${clean.slice(0, 6).toLowerCase()}`, r, g, b, opacity: Math.round(a * 100) };
  }

  if (c !== fallback) return parseColorWithAlpha(fallback, "#2962ff");
  return { hex: "#2962ff", r: 41, g: 98, b: 255, opacity: 100 };
}

/** Format hex + 0..100 opacity as `#rrggbb` (when 100%) or `rgba(r, g, b, a)`. */
export function formatColorWithAlpha(hex: string, opacityPct: number): string {
  const parsed = parseColorWithAlpha(hex);
  const pct = Math.min(100, Math.max(0, Math.round(opacityPct)));
  if (pct >= 100) return parsed.hex;
  const alpha = Math.round((pct / 100) * 100) / 100;
  return `rgba(${parsed.r}, ${parsed.g}, ${parsed.b}, ${alpha})`;
}

/**
 * Apply an explicit 0..100 opacity on top of a color's own alpha (the
 * cursor-lines opacity slider over the picker color). 100 with an opaque
 * color returns the color unchanged.
 */
export function applyOpacity(color: string, opacityPct: number): string {
  const parsed = parseColorWithAlpha(color);
  const pct = Math.min(100, Math.max(0, Math.round(opacityPct)));
  const effective = Math.round((parsed.opacity * pct) / 100);
  if (effective >= 100) return parsed.hex;
  return formatColorWithAlpha(parsed.hex, effective);
}
