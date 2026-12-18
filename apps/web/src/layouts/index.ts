import { useSyncExternalStore } from "react";
import {
  copyLink,
  createLayout,
  deleteLayout,
  duplicateLayout,
  getLayoutsSnapshot,
  renameLayout,
  subscribeLayouts,
  switchLayout,
  type LayoutsStatus,
} from "./store.ts";
import type { LayoutMeta } from "./api.ts";

export type { LayoutMeta, LayoutState, LayoutWithState } from "./api.ts";
export type { LayoutsStatus } from "./store.ts";
export { getCurrentLayoutId, initLayouts, subscribeLayouts } from "./store.ts";

export type UseLayoutsResult = UseLayouts;

export interface UseLayouts {
  status: LayoutsStatus;
  layouts: LayoutMeta[];
  currentId: string | null;
  currentName: string | null;
  limit: number | null;
  used: number;
  tier: string | null;
  switchLayout: (id: string) => Promise<void>;
  createLayout: (name?: string) => Promise<{ ok: boolean; error?: string }>;
  renameLayout: (id: string, name: string) => Promise<void>;
  duplicateLayout: (id: string) => Promise<{ ok: boolean; error?: string }>;
  deleteLayout: (id: string) => Promise<void>;
  copyLink: (id: string) => Promise<void>;
}

/**
 * Layout store hook for the toolbar menu. status:
 * - "loading"  resolving (chart already usable on singleton cache)
 * - "ready"    layout open, /chart/<id>, autosave via rev PUT
 * - "fallback" hub has no layouts API: singleton behaviour, bare /chart
 * - "anon"     signed out: local-only, bare /chart
 * create/duplicate open the new layout; delete of the open layout
 * moves to the last-opened remaining (or a recreated default).
 */
export function useLayouts(): UseLayouts {
  const snap = useSyncExternalStore(
    subscribeLayouts,
    getLayoutsSnapshot,
    getLayoutsSnapshot,
  );
  const current =
    snap.currentId != null
      ? snap.layouts.find((meta) => meta.id === snap.currentId)
      : undefined;
  return {
    status: snap.status,
    layouts: snap.layouts,
    currentId: snap.currentId,
    currentName: current?.name ?? null,
    limit: snap.limit,
    used: snap.used,
    tier: snap.tier,
    switchLayout,
    createLayout,
    renameLayout,
    duplicateLayout,
    deleteLayout,
    copyLink,
  };
}
