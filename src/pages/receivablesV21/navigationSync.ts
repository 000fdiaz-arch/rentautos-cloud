import type { NavigationCompletion, NavigationCompleted, NavigationContext, NavigationEntry, NavigationSave } from "./navigationCloudData";
import { writeReceivablesViewValue } from "./receivablesViewStorage";
import { stableSerialize } from "../../stableSerialize";

export type NavigationSyncStatus = "saved" | "saving" | "error" | "conflict" | "deferred";
export type NavigationAdapter = {
  read: (context: NavigationContext, signal: AbortSignal) => Promise<NavigationEntry[]>;
  save: (context: NavigationContext, key: string, value: unknown, revision: number) => Promise<NavigationSave>;
  complete?: (context: NavigationContext, completion: NavigationCompletion) => Promise<NavigationCompleted>;
};

// Row membership may change when payments load. Only a changed cursor is a move.
function signature(value: unknown): string {
  const selection = value as { group?: unknown; rowId?: unknown; rowIds?: unknown } | null;
  return selection && Array.isArray(selection.rowIds)
    ? JSON.stringify([selection.group, selection.rowId]) : stableSerialize(value);
}

export function createNavigationSync(context: NavigationContext, storageKey: string, adapter: NavigationAdapter,
  status: (value: NavigationSyncStatus) => void,
  live?: { canApply: (rows: NavigationEntry[]) => boolean; canComplete?: () => boolean; apply: (rows: NavigationEntry[]) => void; completion?: () => NavigationCompletion | null; completed?: (id: string) => void }) {
  const known = new Map<string, NavigationEntry>(), pending = new Map<string, unknown>();
  const remote = new Map<string, NavigationEntry>();
  let ready = false, stopped = false, running = false, conflicted = false, refreshing = false, refreshQueued = false;
  let completion: NavigationCompletion | null = null, completionFailed = false;
  const completed = new Set<string>();
  const localKey = (key: string) => key === "view" ? storageKey : `${storageKey}:${key}`;
  const receive = (rows: NavigationEntry[]) => {
    for (const row of rows) {
      if (row.revision > (known.get(row.key)?.revision ?? 0) && row.revision > (remote.get(row.key)?.revision ?? 0)) remote.set(row.key, row);
    }
  };
  const resume = () => {
    if (!ready || stopped || running || !live) return;
    const finish = live.completion?.();
    if (finish && !completed.has(finish.id) && adapter.complete && (live.canComplete?.() ?? live.canApply([]))) {
      if (completion?.id !== finish.id) { completion = finish; completionFailed = false; }
      if (!completionFailed) void pump();
      return;
    }
    if (pending.size || completion) return;
    for (const [key, row] of remote) if (row.revision <= (known.get(key)?.revision ?? 0)) remote.delete(key);
    if (!remote.size) return;
    const rows = [...remote.values()];
    if (!live.canApply(rows)) { status("deferred"); return; }
    const changed = rows.some(row => signature(known.get(row.key)?.value) !== signature(row.value));
    remote.clear();
    for (const row of rows) { known.set(row.key, row); writeReceivablesViewValue(localKey(row.key), row.value, false); }
    conflicted = false;
    // Hydrate revisions before React applies the cursor, so rendering cannot echo it back.
    if (changed) live.apply(rows);
    status("saved");
  };
  const pump = async () => {
    if (!ready || stopped || running || completionFailed) return;
    running = true;
    try {
      while (!stopped && (completion || pending.size)) {
        if (completion && adapter.complete) {
          const finish = completion; status("saving");
          try {
            const result = await adapter.complete(context, finish);
            if (stopped) return;
            completed.add(finish.id); completion = null;
            if (result.applied) {
              for (const row of result.rows) { known.set(row.key, row); writeReceivablesViewValue(localKey(row.key), row.value, false); }
              conflicted = false;
            } else receive(result.rows);
            live?.completed?.(finish.id);
          } catch { if (!stopped) { completionFailed = true; status("error"); } return; }
          continue;
        }
        const [key, value] = pending.entries().next().value!;
        pending.delete(key);
        const previous = known.get(key);
        if (previous && signature(previous.value) === signature(value)) continue;
        status("saving");
        try {
          const result = await adapter.save(context, key, value, previous?.revision ?? 0);
          if (stopped) return;
          if (!result.saved && signature(value) !== signature(result.row.value)) {
            conflicted = true;
            if (live) receive([result.row]);
            else { known.set(key, result.row); writeReceivablesViewValue(localKey(key), result.row.value, false); }
          } else known.set(key, result.row);
        } catch {
          if (stopped) return;
          if (!pending.has(key)) pending.set(key, value);
          status("error"); return;
        }
      }
      if (!stopped) status(conflicted ? "conflict" : "saved");
    } finally { running = false; resume(); }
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
    async refresh(signal: AbortSignal) {
      if (!ready || stopped || signal.aborted) return;
      if (refreshing) { refreshQueued = true; return; }
      refreshing = true;
      try {
        do {
          refreshQueued = false;
          const rows = await adapter.read(context, signal);
          if (stopped || signal.aborted) return;
          receive(rows); resume();
        } while (refreshQueued && !stopped);
      } catch { /* Keep the current workspace on transient live-read failures. */ }
      finally { refreshing = false; }
    },
    resume,
    changed(key: string, value: unknown) {
      if (!ready || stopped || key !== storageKey && !key.startsWith(`${storageKey}:selection:`)) return;
      const slot = key === storageKey ? "view" : key.slice(storageKey.length + 1);
      if (known.has(slot) && signature(known.get(slot)!.value) === signature(value) && !pending.has(slot)) return;
      pending.set(slot, value); void pump();
    },
    retry: () => { completionFailed = false; void pump(); },
    stop: () => { stopped = true; pending.clear(); completion = null; }
  };
}
