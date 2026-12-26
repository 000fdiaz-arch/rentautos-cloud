import { stableSerialize } from "../../stableSerialize";
import { mergeDraftCopies, newDraftId, readLocalDrafts, writeLocalDraft, type DraftIdentity, type DraftSection, type ManagementDraft } from "./managementDraftModel";
import type { ManagementGeneration } from "./managementActivityData";
import { rememberDraftForReload } from "./automaticDraftRecovery";

export function createManagementDraftStore(identity: DraftIdentity, changed: () => void, upload: (row: ManagementDraft) => void, initialAutomaticRecovery: ManagementDraft | null = null) {
  let id = newDraftId(), sequence = 0, enabled = false, restored: ManagementDraft | null = null;
  let sections: Record<string, DraftSection> = {}, sources: ManagementDraft["data"]["sources"] = [], generation: ManagementGeneration | null = null;
  let latest: ManagementDraft | null = null, storageError = "", recoveryError = "", revision = 0;
  let automaticRecovery = initialAutomaticRecovery, automaticRecoveryNotice = "";
  const applied = new Set<string>(), listeners = new Set<() => void>();
  const notify = () => { revision++; changed(); for (const listener of listeners) listener(); };
  const pending = () => Object.values(sections).some(v => v.pending);
  const persist = () => {
    if (!enabled || !pending() && (!latest || latest.done)) return;
    const row: ManagementDraft = { ...identity, id, sequence: ++sequence, done: !pending(), updatedAt: new Date().toISOString(),
      data: { version: 1, sections: { ...sections }, generation, sources } };
    latest = row;
    try { writeLocalDraft(row); rememberDraftForReload(row); storageError = ""; } catch { storageError = "No se pudo guardar el borrador en este equipo. Mantén esta pantalla abierta hasta confirmar el respaldo."; }
    upload(row); notify();
  };
  return {
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    revision: () => revision,
    enable: () => { enabled = !automaticRecovery; notify(); },
    get automaticRecovery() { return automaticRecovery; },
    get automaticRecoveryNotice() { return automaticRecoveryNotice; },
    deferAutomaticRecovery(message = "") { automaticRecovery = null; automaticRecoveryNotice = message; enabled = true; notify(); },
    get pending() { return pending(); }, get error() { return storageError; }, get recovery() { return restored; },
    get latest() { return latest; }, get sections() { return sections; },
    get recoveryError() { return recoveryError; },
    rejectRecovery(message: string) { if (recoveryError !== message) { recoveryError = message; notify(); } },
    deferRecovery() {
      // Leave the pending writer and its source versions intact for later review.
      id = newDraftId(); sequence = 0; restored = null; latest = null; sections = {}; sources = [];
      applied.clear(); recoveryError = ""; enabled = true; notify();
    },
    setGeneration: (value: ManagementGeneration | null) => { generation = value; },
    update(key: string, section: DraftSection) {
      if (!enabled || restored && !applied.has("workspace") && key !== "workspace") return;
      if (key !== "workspace" && !section.pending && !sections[key]) return;
      if (stableSerialize(sections[key]) === stableSerialize(section)) return;
      // Preserve sections that have not mounted during recovery.
      if (restored?.data.sections[key] && !applied.has(key)) return;
      sections = { ...sections, [key]: section };
      if (key !== "workspace" && !section.pending) delete sections[key];
      persist();
    },
    recover(value: ManagementDraft, currentGeneration: ManagementGeneration | null) {
      automaticRecovery = null; automaticRecoveryNotice = "";
      id = newDraftId(); sequence = 0; restored = value; applied.clear(); recoveryError = "";
      sections = JSON.parse(JSON.stringify(value.data.sections)); generation = currentGeneration;
      sources = [...new Map([...value.data.sources, { id: value.id, sequence: value.sequence }].map(v => [v.id, v])).values()].slice(-100);
      enabled = true; persist();
    },
    recovered(key: string) { applied.add(key); notify(); },
    hasRecovered: (key: string) => applied.has(key),
    flush: () => { if (latest) { try { writeLocalDraft(latest); } catch { /* The last successful checkpoint remains intact. */ } upload(latest); } },
    list: (remote: ManagementDraft[] = []) => mergeDraftCopies([...readLocalDrafts(identity), ...remote]).filter(v => v.id !== id),
    // Only restore operations explicitly acknowledged by the UI; no replay on server reads.
    injectSection(key: string, value: DraftSection) { sections = { ...sections, [key]: value }; if (restored) restored = { ...restored, data: { ...restored.data, sections: { ...restored.data.sections, [key]: value } } }; persist(); },
  };
}
export type ManagementDraftStore = ReturnType<typeof createManagementDraftStore>;
