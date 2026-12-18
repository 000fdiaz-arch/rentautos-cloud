import type { NavigationContext, NavigationEntry, NavigationSave } from "./navigationCloudData";
import { writeReceivablesViewValue } from "./receivablesViewStorage";

export type NavigationSyncStatus = "saved" | "saving" | "error" | "conflict";
export type NavigationAdapter = {
  read: (context: NavigationContext, signal: AbortSignal) => Promise<NavigationEntry[]>;
  save: (context: NavigationContext, key: string, value: unknown, revision: number) => Promise<NavigationSave>;
};

// Row membership may change when payments load. Only a changed cursor is a move.
function signature(value: unknown): string {
  const selection = value as { group?: unknown; rowId?: unknown; rowIds?: unknown } | null;
  return selection && Array.isArray(selection.rowIds)
    ? JSON.stringify([selection.group, selection.rowId]) : JSON.stringify(value);
}

export function createNavigationSync(context: NavigationContext, storageKey: string, adapter: NavigationAdapter,
  status: (value: NavigationSyncStatus) => void) {
  const known = new Map<string, NavigationEntry>(), pending = new Map<string, unknown>();
  let ready = false, stopped = false, running = false, conflicted = false;
  const localKey = (key: string) => key === "view" ? storageKey : `${storageKey}:${key}`;
  const pump = async () => {
    if (!ready || stopped || running) return;
    running = true;
    try {
      while (!stopped && pending.size) {
        const [key, value] = pending.entries().next().value!;
        pending.delete(key);
        const previous = known.get(key);
        if (previous && signature(previous.value) === signature(value)) continue;
        status("saving");
        try {
          const result = await adapter.save(context, key, value, previous?.revision ?? 0);
          if (stopped) return;
          known.set(key, result.row);
          if (!result.saved && signature(value) !== signature(result.row.value)) {
            // A stale device must not overwrite a newer position on another device.
            conflicted = true;
            writeReceivablesViewValue(localKey(key), result.row.value, false);
          }
        } catch {
          if (stopped) return;
          if (!pending.has(key)) pending.set(key, value);
          status("error"); return;
        }
      }
      if (!stopped) status(conflicted ? "conflict" : "saved");
    } finally { running = false; }
  };
  return {
    async start(signal: AbortSignal) {
      const rows = await adapter.read(context, signal);
      if (stopped || signal.aborted) return;
      for (const row of rows) {
        known.set(row.key, row);
        writeReceivablesViewValue(localKey(row.key), row.value, false);
      }
      ready = true;
    },
    changed(key: string, value: unknown) {
      if (!ready || stopped || key !== storageKey && !key.startsWith(`${storageKey}:selection:`)) return;
      const slot = key === storageKey ? "view" : key.slice(storageKey.length + 1);
      if (known.has(slot) && signature(known.get(slot)!.value) === signature(value) && !pending.has(slot)) return;
      pending.set(slot, value); void pump();
    },
    retry: () => { void pump(); },
    stop: () => { stopped = true; pending.clear(); }
  };
}
