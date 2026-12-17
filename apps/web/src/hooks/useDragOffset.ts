import { useCallback, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { safeStorage } from "../lib/safe-storage.ts";

function clampOffset(x: number, y: number): { x: number; y: number } {
  if (typeof window === "undefined") return { x, y };
  const maxX = Math.max(240, window.innerWidth - 120);
  const maxY = Math.max(200, window.innerHeight - 100);
  return {
    x: Math.max(-maxX, Math.min(maxX, x)),
    y: Math.max(-maxY, Math.min(maxY, y)),
  };
}

function loadSavedOffset(storageKey?: string): { x: number; y: number } {
  if (!storageKey) return { x: 0, y: 0 };
  try {
    const raw = safeStorage.getItem(storageKey);
    if (!raw) return { x: 0, y: 0 };
    const parsed = JSON.parse(raw) as { x?: unknown; y?: unknown };
    if (typeof parsed.x === "number" && typeof parsed.y === "number") {
      return clampOffset(parsed.x, parsed.y);
    }
  } catch {
    // ignore corrupt storage
  }
  return { x: 0, y: 0 };
}

/**
 * Drag-to-move for floating dialogs/panels (TradingView-style).
 *
 * Attach `onPointerDown` to the drag handle (usually the dialog header) and
 * spread `style` onto the floating element. When `storageKey` is provided,
 * the dragged position persists across re-opens and page reloads.
 */
export function useDragOffset(storageKey?: string): {
  style: CSSProperties;
  onPointerDown: (e: PointerEvent<HTMLElement>) => void;
  reset: () => void;
} {
  const [offset, setOffset] = useState<{ x: number; y: number }>(() =>
    loadSavedOffset(storageKey),
  );
  const latestRef = useRef(offset);
  const dragRef = useRef<{ startX: number; startY: number; baseX: number; baseY: number } | null>(
    null,
  );

  const onPointerDown = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      // Ignore drags starting on interactive elements inside the handle.
      if ((e.target as HTMLElement).closest("button, input, select, textarea, a")) return;
      e.preventDefault();
      dragRef.current = { startX: e.clientX, startY: e.clientY, baseX: offset.x, baseY: offset.y };

      const onMove = (ev: globalThis.PointerEvent) => {
        const drag = dragRef.current;
        if (!drag) return;
        const next = clampOffset(
          drag.baseX + (ev.clientX - drag.startX),
          drag.baseY + (ev.clientY - drag.startY),
        );
        latestRef.current = next;
        setOffset(next);
      };
      const onUp = () => {
        dragRef.current = null;
        if (storageKey) {
          safeStorage.setItem(storageKey, JSON.stringify(latestRef.current));
        }
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [offset.x, offset.y, storageKey],
  );

  const reset = useCallback(() => {
    const zero = { x: 0, y: 0 };
    latestRef.current = zero;
    setOffset(zero);
    if (storageKey) safeStorage.removeItem(storageKey);
  }, [storageKey]);

  return {
    style:
      offset.x !== 0 || offset.y !== 0
        ? { transform: `translate(${offset.x}px, ${offset.y}px)` }
        : {},
    onPointerDown,
    reset,
  };
}
