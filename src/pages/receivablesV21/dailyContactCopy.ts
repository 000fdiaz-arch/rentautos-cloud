import {
  loadCloudDailyContactAttempts as loadSource,
  loadCloudStreetManagement,
  saveCloudDailyContactAttempt as saveSource,
  clearCloudDailyContactAttempts as clearSource,
  cloudDailyContactAttemptFromRow,
  type CloudDailyContactAttempt
} from "../../cloudData";
import { isLocalContactCopy } from "./contactCopyMode";
export { isLocalContactCopy } from "./contactCopyMode";

// This prototype's contact checks are independent from the operational screen.
export const CONTACT_COPY_CHANGED = "rentautos:cxc-v21-contact-copy";
type Snapshot = { version: 1; owner: string; date: string; copiedAt: string; revision: number; attempts: CloudDailyContactAttempt[]; localChanges?: string[] };
const keyFor = (owner: string, date: string) => `rentautos.cxc-v21.contact-copy.v1:${owner}:${date}`;
const pending = new Map<string, Promise<Snapshot>>();
const identity = (row: CloudDailyContactAttempt) => `${row.clientId}:${row.shift}`;

export function readContactCopy(owner: string, date: string): Snapshot | null {
  const raw = localStorage.getItem(keyFor(owner, date));
  if (!raw) return null;
  const value = JSON.parse(raw);
  if (value.version !== 1 || value.owner !== owner || value.date !== date || !Number.isSafeInteger(value.revision)
    || value.revision < 1 || typeof value.copiedAt !== "string" || !Array.isArray(value.attempts)) throw new Error("La copia local de contactos no es válida. Vuelve a copiar los checks del original.");
  const attempts = value.attempts.map((row: CloudDailyContactAttempt) => cloudDailyContactAttemptFromRow({
    user_id: row.userId, client_id: row.clientId, contact_date: row.contactDate, shift: row.shift, result: row.result, updated_at: row.updatedAt
  }));
  if (attempts.some((row: CloudDailyContactAttempt | null) => !row || row.userId !== owner || row.contactDate !== date)
    || new Set(attempts.map(identity)).size !== attempts.length) throw new Error("La copia local de contactos no es válida.");
  if (value.localChanges !== undefined && (!Array.isArray(value.localChanges) || value.localChanges.some((id: unknown) => typeof id !== "string"))) throw new Error("Las marcas locales de la copia no son válidas.");
  // Older snapshots did not record edited keys. Their locally saved timestamps
  // are later than the source copy; retain these edits during the upgrade.
  const localChanges = value.localChanges ?? attempts.filter((row: CloudDailyContactAttempt) => Date.parse(row.updatedAt) > Date.parse(value.copiedAt)).map(identity);
  return { ...value, attempts, localChanges };
}
function persist(snapshot: Snapshot) {
  localStorage.setItem(keyFor(snapshot.owner, snapshot.date), JSON.stringify(snapshot));
  window.dispatchEvent(new CustomEvent(CONTACT_COPY_CHANGED, { detail: { owner: snapshot.owner, date: snapshot.date } }));
}

export async function copyContactsFromOriginal(owner: string, date: string, replace = false, refresh = false): Promise<Snapshot> {
  const key = keyFor(owner, date);
  let existing: Snapshot | null;
  try { existing = readContactCopy(owner, date); } catch (error) { if (!replace) throw error; existing = null; }
  if (existing && !replace && !refresh) return existing;
  const running = pending.get(key);
  if (running) {
    if (!replace) return running;
    await running;
    return copyContactsFromOriginal(owner, date, true);
  }
  const expectedRaw = localStorage.getItem(key);
  const task = (async () => {
    // Read both original formats: legacy checks and the current per-turn table.
    const [modern, records] = await Promise.all([loadSource(owner, date), loadCloudStreetManagement(owner)]);
    const attempts = new Map<string, CloudDailyContactAttempt>();
    for (const [clientId, record] of Object.entries(records)) {
      const values = (record as { dailyContactAttemptsByDate?: Record<string, Record<string, { result?: string; updatedAt?: string }>> } | null)?.dailyContactAttemptsByDate?.[date];
      for (const shift of ["morning", "afternoon", "night"] as const) {
        const attempt = values?.[shift];
        if (attempt?.result !== "contacted" || !attempt.updatedAt) continue;
        const row = { userId: owner, clientId, contactDate: date, shift, result: "contacted" as const, updatedAt: attempt.updatedAt };
        attempts.set(identity(row), row);
      }
    }
    // Explicit pending rows override old checked legacy values.
    for (const row of modern) if (row.userId === owner && row.contactDate === date) attempts.set(identity(row), row);
    if (replace && localStorage.getItem(key) !== expectedRaw) throw new Error("La copia cambió mientras se cargaba. Tus cambios se conservaron; vuelve a intentarlo.");
    const current = replace ? existing : readContactCopy(owner, date);
    const localChanges = replace ? [] : current?.localChanges ?? [];
    const edited = new Set(localChanges);
    if (!replace) for (const row of current?.attempts ?? []) if (edited.has(identity(row))) attempts.set(identity(row), row);
    const merged = [...attempts.values()];
    // Do not dispatch another local-change event for identical source reads.
    if (!replace && current && JSON.stringify([...current.attempts].sort((a,b) => identity(a).localeCompare(identity(b)))) === JSON.stringify([...merged].sort((a,b) => identity(a).localeCompare(identity(b))))) return current;
    const snapshot: Snapshot = { version: 1, owner, date, copiedAt: new Date().toISOString(), revision: (current?.revision ?? 0) + 1, attempts: merged, localChanges };
    persist(snapshot);
    return snapshot;
  })();
  pending.set(key, task);
  try { return await task; } finally { if (pending.get(key) === task) pending.delete(key); }
}
export async function loadDailyContactAttempts(owner: string, date: string, refresh = false): Promise<CloudDailyContactAttempt[]> {
  return isLocalContactCopy() ? (await copyContactsFromOriginal(owner, date, false, refresh)).attempts : loadSource(owner, date);
}
export async function saveDailyContactAttempt(owner: string, clientId: string, date: string, shift: CloudDailyContactAttempt["shift"], result: CloudDailyContactAttempt["result"]): Promise<CloudDailyContactAttempt> {
  if (!isLocalContactCopy()) return saveSource(owner, clientId, date, shift, result);
  await copyContactsFromOriginal(owner, date);
  const snapshot = readContactCopy(owner, date)!;
  const attempt = { userId: owner, clientId, contactDate: date, shift, result, updatedAt: new Date().toISOString() };
  persist({ ...snapshot, revision: snapshot.revision + 1, localChanges: [...new Set([...(snapshot.localChanges ?? []), identity(attempt)])], attempts: [...snapshot.attempts.filter(row => identity(row) !== identity(attempt)), attempt] });
  return attempt;
}
export async function clearDailyContactAttempts(owner: string, date: string, clientIds?: ReadonlySet<string>): Promise<void> {
  if (!isLocalContactCopy()) {
    if (clientIds) throw new Error("La limpieza de cartera debe guardarse con la operación de gestión.");
    return clearSource(owner, date);
  }
  await copyContactsFromOriginal(owner, date);
  const snapshot = readContactCopy(owner, date)!;
  const attempts = [...snapshot.attempts];
  // Clearing is an explicit override, including shifts absent from the source.
  for (const clientId of new Set(attempts.map(row => row.clientId).filter(id => !clientIds || clientIds.has(id)))) for (const shift of ["morning", "afternoon", "night"] as const) {
    if (!attempts.some(row => row.clientId === clientId && row.shift === shift)) attempts.push({ userId: owner, clientId, contactDate: date, shift, result: "pending", updatedAt: new Date().toISOString() });
  }
  const changed = attempts.filter(row => !clientIds || clientIds.has(row.clientId));
  persist({ ...snapshot, revision: snapshot.revision + 1, localChanges: [...new Set([...(snapshot.localChanges ?? []), ...changed.map(identity)])], attempts: attempts.map(row => clientIds && !clientIds.has(row.clientId) ? row : ({ ...row, result: "pending", updatedAt: new Date().toISOString() })) });
}
