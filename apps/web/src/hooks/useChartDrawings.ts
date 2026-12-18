import { useCallback, useEffect, useRef, useState } from "react";
import type { DrawingLine } from "../pages/trading/constants";
import { api } from "../services/api";

// One reversible mutation for the undo/redo stacks.
type HistoryOp =
  | { kind: "add"; drawing: DrawingLine }
  | { kind: "update"; before: DrawingLine; after: DrawingLine }
  | { kind: "remove"; drawing: DrawingLine }
  | { kind: "clear"; drawings: DrawingLine[] };

const HISTORY_LIMIT = 100;

// Render order: lower zIndex first (drawn underneath). Stable for ties, so
// drawings without an explicit zIndex keep creation order.
function sortByZ(list: DrawingLine[]): DrawingLine[] {
  return [...list].sort((a, b) => (a.zIndex ?? 0) - (b.zIndex ?? 0));
}

const NO_DRAWINGS: DrawingLine[] = [];

/**
 * Split-screen: several panes can show the same symbol, each with its
 * own hook instance. Mutations broadcast the new list so every pane of
 * that symbol re-renders the same drawings immediately (TradingView
 * "sync drawings in layout"). The list travels in the event because the
 * server save is async — refetching would race it.
 */
export const DRAWINGS_CHANGED_EVENT = "kandl-drawings-changed";
let drawingsInstanceSeq = 0;

export function useChartDrawings(symbol: string, timeframe: string) {
  // State is tagged with the symbol it belongs to. Switching symbols therefore
  // needs no reset: drawings loaded for the previous symbol simply stop
  // matching and render as empty until the new set arrives. (The old code
  // cleared state from an effect, which cost an extra render and briefly
  // showed the wrong symbol's drawings.)
  const [loaded, setLoaded] = useState<{ symbol: string; list: DrawingLine[] }>({
    symbol,
    list: NO_DRAWINGS,
  });
  const drawings = loaded.symbol === symbol ? loaded.list : NO_DRAWINGS;
  const setDrawings = useCallback(
    (list: DrawingLine[]) => setLoaded({ symbol, list }),
    [symbol],
  );
  // Mirror of `drawings` so mutators can read current state synchronously
  // (needed to capture `before` snapshots for undo without stale closures).
  // Only ever touched from event handlers and async callbacks, never render.
  const drawingsRef = useRef<DrawingLine[]>([]);
  const instanceIdRef = useRef(++drawingsInstanceSeq);
  const broadcastDrawings = useCallback(
    (list: DrawingLine[]) => {
      if (typeof window === "undefined") return;
      window.dispatchEvent(
        new CustomEvent(DRAWINGS_CHANGED_EVENT, {
          detail: { symbol, list, source: instanceIdRef.current },
        }),
      );
    },
    [symbol],
  );
  // Receive other panes' mutations for the same symbol. No history
  // entry: undo stays owned by the pane that made the edit.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onChanged = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{ symbol: string; list: DrawingLine[]; source: number }>
      ).detail;
      if (!detail || detail.symbol !== symbol || detail.source === instanceIdRef.current) return;
      drawingsRef.current = detail.list;
      setLoaded({ symbol, list: detail.list });
    };
    window.addEventListener(DRAWINGS_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(DRAWINGS_CHANGED_EVENT, onChanged);
  }, [symbol]);
  const undoStackRef = useRef<HistoryOp[]>([]);
  const redoStackRef = useRef<HistoryOp[]>([]);

  const [authEpoch, setAuthEpoch] = useState(0);

  // Reload drawings immediately on sign-in / sign-out so synced drawings appear
  // across devices and clear cleanly on logout without a full page refresh.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onAuthChanged = () => setAuthEpoch((n) => n + 1);
    window.addEventListener("kandl-auth-changed", onAuthChanged);
    return () => window.removeEventListener("kandl-auth-changed", onAuthChanged);
  }, []);

  // Drawings load per symbol and are shared across timeframes (TradingView
  // behavior) — switching TF keeps them in place with no refetch.
  useEffect(() => {
    let cancelled = false;
    // Everything is swapped when the new symbol's drawings land, so the effect
    // body itself stays free of state and ref mutation. Until then the tagged
    // state below renders as empty rather than showing the old symbol's work.
    api.chartDrawings
      .list(symbol)
      .then((data) => {
        if (cancelled) return;
        const sorted = sortByZ(data ?? []);
        drawingsRef.current = sorted;
        undoStackRef.current = [];
        redoStackRef.current = [];
        setLoaded({ symbol, list: sorted });
      })
      .catch(() => {
        if (cancelled) return;
        drawingsRef.current = [];
        undoStackRef.current = [];
        redoStackRef.current = [];
        setLoaded({ symbol, list: NO_DRAWINGS });
      });
    return () => {
      cancelled = true;
    };
  }, [symbol, authEpoch]);

  // ── Primitive applies (state + ref mirror + server, no history) ──

  const applyAdd = useCallback((d: DrawingLine) => {
    drawingsRef.current = sortByZ([...drawingsRef.current, d]);
    setDrawings(drawingsRef.current);
    broadcastDrawings(drawingsRef.current);
    api.chartDrawings.save(symbol, timeframe, d).catch(() => {});
  }, [setDrawings, symbol, timeframe, broadcastDrawings]);

  // The drawings POST endpoint upserts by drawingId, so edits reuse save().
  const applyUpdate = useCallback((d: DrawingLine) => {
    drawingsRef.current = sortByZ(drawingsRef.current.map((x) => (x.id === d.id ? d : x)));
    setDrawings(drawingsRef.current);
    broadcastDrawings(drawingsRef.current);
    api.chartDrawings.save(symbol, timeframe, d).catch(() => {});
  }, [setDrawings, symbol, timeframe, broadcastDrawings]);

  const applyRemove = useCallback((id: string) => {
    drawingsRef.current = drawingsRef.current.filter((x) => x.id !== id);
    setDrawings(drawingsRef.current);
    broadcastDrawings(drawingsRef.current);
    api.chartDrawings.remove(id).catch(() => {});
  }, [setDrawings, broadcastDrawings]);

  const pushHistory = useCallback((op: HistoryOp) => {
    undoStackRef.current.push(op);
    if (undoStackRef.current.length > HISTORY_LIMIT) undoStackRef.current.shift();
    redoStackRef.current = [];
  }, []);

  // ── Public mutators (record history) ──

  const addDrawing = useCallback(
    (d: DrawingLine) => {
      pushHistory({ kind: "add", drawing: d });
      applyAdd(d);
    },
    [pushHistory, applyAdd],
  );

  const updateDrawing = useCallback(
    (d: DrawingLine) => {
      const before = drawingsRef.current.find((x) => x.id === d.id);
      if (before) pushHistory({ kind: "update", before, after: d });
      applyUpdate(d);
    },
    [pushHistory, applyUpdate],
  );

  const removeDrawing = useCallback(
    (id: string) => {
      const drawing = drawingsRef.current.find((x) => x.id === id);
      if (drawing) pushHistory({ kind: "remove", drawing });
      applyRemove(id);
    },
    [pushHistory, applyRemove],
  );

  const clearDrawings = useCallback(() => {
    if (drawingsRef.current.length > 0) {
      pushHistory({ kind: "clear", drawings: drawingsRef.current });
    }
    drawingsRef.current = [];
    setDrawings([]);
    broadcastDrawings([]);
    api.chartDrawings.clear(symbol).catch(() => {});
  }, [pushHistory, setDrawings, symbol, broadcastDrawings]);

  // ── Undo / redo ──

  const revertOp = useCallback(
    (op: HistoryOp) => {
      if (op.kind === "add") applyRemove(op.drawing.id);
      else if (op.kind === "update") applyUpdate(op.before);
      else if (op.kind === "remove") applyAdd(op.drawing);
      else for (const d of op.drawings) applyAdd(d);
    },
    [applyAdd, applyUpdate, applyRemove],
  );

  const replayOp = useCallback(
    (op: HistoryOp) => {
      if (op.kind === "add") applyAdd(op.drawing);
      else if (op.kind === "update") applyUpdate(op.after);
      else if (op.kind === "remove") applyRemove(op.drawing.id);
      else for (const d of op.drawings) applyRemove(d.id);
    },
    [applyAdd, applyUpdate, applyRemove],
  );

  const undo = useCallback(() => {
    const op = undoStackRef.current.pop();
    if (!op) return;
    revertOp(op);
    redoStackRef.current.push(op);
  }, [revertOp]);

  const redo = useCallback(() => {
    const op = redoStackRef.current.pop();
    if (!op) return;
    replayOp(op);
    undoStackRef.current.push(op);
  }, [replayOp]);

  return { drawings, addDrawing, updateDrawing, removeDrawing, clearDrawings, undo, redo };
}
