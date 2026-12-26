import { mergeDraftCopies, readLocalDrafts, type DraftIdentity, type ManagementDraft } from "./managementDraftModel";

const pointerKey = (identity: DraftIdentity) => `cxc.v21.reload-draft:${JSON.stringify([identity.owner, identity.actor, identity.portfolio])}`;
const operationalFields = new Set(["supportNote", "operationalReviewChecks", "operationalReviewStatus", "dailyContactAttemptsByDate"]);
export function hasAutomaticDraftWork(row: ManagementDraft): boolean {
  const value = row.data.sections.workspace?.value as { changes?: Record<string, Array<{ path?: string[] }>>; contacts?: unknown[] } | undefined;
  return Boolean(Array.isArray(value?.contacts) && value.contacts.length || Object.values(value?.changes ?? {}).some(operations => Array.isArray(operations)
    && operations.some(operation => Array.isArray(operation?.path) && operationalFields.has(operation.path[0]))));
}
export function rememberDraftForReload(row: ManagementDraft): void {
  try {
    if (!row.done) sessionStorage.setItem(pointerKey(row), JSON.stringify({ id: row.id }));
    else if (JSON.parse(sessionStorage.getItem(pointerKey(row)) ?? "null")?.id === row.id) sessionStorage.removeItem(pointerKey(row));
  } catch { /* The durable draft remains available through normal recovery. */ }
}

// Capture once before the new workspace can create a checkpoint. StrictMode's
// render replay reads the same snapshot; later portfolio changes do not replay it.
const accounts = new Set<string>(), snapshots = new Map<string, ManagementDraft | null>();
export function reloadDraftSnapshot(identity: DraftIdentity): ManagementDraft | null {
  const key = pointerKey(identity), account = JSON.stringify([identity.owner, identity.actor]);
  if (snapshots.has(key)) return snapshots.get(key) ?? null;
  let previous: { id?: string } | null = null;
  try { previous = JSON.parse(sessionStorage.getItem(key) ?? "null"); } catch { /* Older versions have no tab pointer. */ }
  const reloaded = performance.getEntriesByType("navigation").some(entry => (entry as PerformanceNavigationTiming).type === "reload");
  if ((!reloaded && !previous?.id) || accounts.has(account)) return null;
  accounts.add(account);
  let selected: ManagementDraft | null = null;
  try {
    const local = readLocalDrafts(identity), pending = mergeDraftCopies(local);
    const exact = previous?.id ? local.find(row => row.id === previous.id) : undefined;
    selected = exact ? pending.find(row => row.id === exact.id && hasAutomaticDraftWork(row)) ?? null
      : pending.find(hasAutomaticDraftWork) ?? null;
  } catch { /* Storage failure must not erase or replace pending work. */ }
  snapshots.set(key, selected); return selected;
}
export function consumeReloadSnapshot(identity: DraftIdentity): void { snapshots.set(pointerKey(identity), null); }
