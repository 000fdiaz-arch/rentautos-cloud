import { useEffect, useMemo, useSyncExternalStore } from "react";
import { draftUnloadBackup, saveManagementDraft } from "./managementDraftData";
import { draftScopeKey, parseManagementDraft, writeLocalDraft, type ManagementDraft } from "./managementDraftModel";

const prefix = "cxc.v21.draft.v1:";
const covers = (copy: ManagementDraft | undefined | null, row: ManagementDraft) => Boolean(copy &&
  (copy.sequence > row.sequence || copy.sequence === row.sequence && (copy.done || !row.done)));

function accountDrafts(owner: string, actor: string) {
  const rows: ManagementDraft[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i); if (!key?.startsWith(prefix)) continue;
    try {
      const raw = JSON.parse(localStorage.getItem(key) ?? "null");
      if (typeof raw?.portfolio !== "string") continue;
      const row = parseManagementDraft(raw, { owner, actor, portfolio: raw.portfolio });
      if (row && key === draftScopeKey(row) + row.id) rows.push(row);
    } catch { /* A damaged or foreign copy must not prevent this account's backup. */ }
  }
  return rows;
}

// Shared by the authenticated app and the recovery screen: one queue per account,
// independent of the visible page, selected portfolio, or decision to resume a form.
function createBackup(owner: string, actor: string) {
  const pending = new Map<string, ManagementDraft>(), acknowledged = new Map<string, ManagementDraft>(), listeners = new Set<() => void>();
  let references = 0, uploading = false, inFlight: ManagementDraft | null = null, error = false, revision = 0;
  let timer = 0, interval = 0, unload: ReturnType<typeof draftUnloadBackup> | null = null;
  const notify = () => { revision++; for (const listener of listeners) listener(); };
  const acknowledge = (row: ManagementDraft) => {
    if (row.owner !== owner || row.actor !== actor) return;
    if (!covers(acknowledged.get(row.id), row)) acknowledged.set(row.id, row);
    const queued = pending.get(row.id); if (queued && covers(row, queued)) pending.delete(row.id);
  };
  const enqueue = (row: ManagementDraft, schedule = true) => {
    if (row.owner !== owner || row.actor !== actor || covers(acknowledged.get(row.id), row) || covers(pending.get(row.id), row)
      || covers(inFlight?.id === row.id ? inFlight : null, row)) return;
    pending.set(row.id, row);
    if (schedule && references) { window.clearTimeout(timer); timer = window.setTimeout(pump, 500); }
  };
  const collect = () => {
    // Completion markers must also survive offline closure and resolve exact source versions.
    try { for (const row of accountDrafts(owner, actor)) enqueue(row, false); }
    catch { if (!error) { error = true; notify(); } }
  };
  async function pump() {
    if (uploading || !references || !pending.size) return;
    uploading = true;
    try {
      while (references && pending.size) {
        const row = pending.values().next().value!; pending.delete(row.id); inFlight = row;
        try {
          const saved = await saveManagementDraft(row); writeLocalDraft(saved); acknowledge(row); acknowledge(saved);
          error = false; notify();
        } catch {
          if (!covers(pending.get(row.id), row)) pending.set(row.id, row);
          error = true; notify(); break;
        } finally { inFlight = null; }
      }
    } finally { uploading = false; }
  }
  const wake = () => { collect(); void pump(); };
  const flush = () => {
    wake(); for (const row of pending.values()) unload?.send(row); if (inFlight) unload?.send(inFlight);
  };
  const visibility = () => { if (document.visibilityState === "hidden") flush(); else wake(); };
  return {
    enqueue, acknowledge, flush,
    get error() { return error; },
    revision: () => revision,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    acquire() {
      if (++references === 1) {
        unload = draftUnloadBackup();
        window.addEventListener("online", wake); window.addEventListener("focus", wake); window.addEventListener("pagehide", flush);
        document.addEventListener("visibilitychange", visibility); interval = window.setInterval(wake, 15_000); wake();
      }
      return () => {
        if (--references) return;
        flush(); window.clearTimeout(timer); window.clearInterval(interval);
        window.removeEventListener("online", wake); window.removeEventListener("focus", wake); window.removeEventListener("pagehide", flush);
        document.removeEventListener("visibilitychange", visibility); unload?.dispose(); unload = null;
      };
    },
  };
}

const accounts = new Map<string, ReturnType<typeof createBackup>>();
export function useAccountManagementDraftBackup(owner?: string | null, actor?: string, enabled = true) {
  const backup = useMemo(() => {
    if (!enabled || !owner || owner === "local" || !actor) return null;
    const key = JSON.stringify([owner, actor]); let value = accounts.get(key);
    if (!value) { value = createBackup(owner, actor); accounts.set(key, value); }
    return value;
  }, [owner, actor, enabled]);
  useEffect(() => backup?.acquire(), [backup]);
  return backup;
}
export function useManagementDraftBackup(owner: string, actor: string) {
  const backup = useAccountManagementDraftBackup(owner, actor);
  useSyncExternalStore(backup?.subscribe ?? (() => () => {}), backup?.revision ?? (() => 0));
  return backup;
}
