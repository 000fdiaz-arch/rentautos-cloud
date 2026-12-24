import { readIndexedDb, readIndexedDbMany, writeIndexedDb } from "./indexedDbStorage";

// Collections mirrored from the cloud must not compete for localStorage's
// small quota. Keep the existing synchronous readers backed by a hydrated cache.
// Clients, payments, pending bank and assignment audit already have their own
// IndexedDB adapters and are intentionally not included here.
const KEYS = [
  "cobrapp.module2.pending_card.v1",
  "cobrapp.settings.bank_rules.v1",
  "cobrapp.module2.late_fee_ledger.v1",
  "cobrapp.module2.notified.v1",
  "cobrapp.module2.cash_closings.v1",
  "cobrapp.module2.cash_closing_audit.v1",
  "cobrapp.module2.charge_runs.v1",
  "cobrapp.settings.late_fee_settings.v1",
  "cobrapp.settings.other_charges_retention.v1",
  "cobrapp.module3.collection_closures.v1",
  "cobrapp.clients.daily_collection.v1",
  "cobrapp.clients.daily_collection_am_seals.v1",
  "cobrapp.clients.daily_collection_pm_seals.v1",
  "cobrapp.clients.daily_collection_close_seals.v1",
  "cobrapp.clients.daily_collection_promises.v1",
  "cobrapp.clients.daily_collection_street_actions.v1"
];
const managedKeys = new Set(KEYS);
const values = new Map<string, string>();
const writes = new Map<string, Promise<void>>();
const failedWrites = new Map<string, { value: string; error: unknown }>();
const listeners = new Set<(key: string, value: string) => void>();
let initialization: Promise<void> | undefined;

export function readStorageValue(key: string): string | null {
  if (managedKeys.has(key) && values.has(key)) return values.get(key)!;
  return localStorage.getItem(key);
}

function persistValue(key: string, value: string): Promise<void> {
  // Serialize writes to each key so a slow previous save cannot replace a
  // newer value. Keep failed payloads available for an explicit retry on flush.
  const previous = writes.get(key) ?? Promise.resolve();
  const pending = previous.catch(() => {}).then(async () => {
    const legacy = localStorage.getItem(key);
    if (legacy !== null) {
      const backupKey = `mirror.legacy-backup.v1:${key}`;
      if (await readIndexedDb(backupKey) === undefined) await writeIndexedDb(backupKey, legacy);
    }
    await writeIndexedDb(`mirror.v1:${key}`, value);
    failedWrites.delete(key);
    // Do not remove the legacy copy until the IndexedDB transaction commits.
    localStorage.removeItem(key);
  });
  writes.set(key, pending);
  void pending.catch(error => {
    failedWrites.set(key, { value, error });
  }).finally(() => {
    if (writes.get(key) === pending) writes.delete(key);
  });
  return pending;
}

export function writeStorageValue(key: string, value: string, notify = true): Promise<void> {
  if (!managedKeys.has(key)) {
    localStorage.setItem(key, value);
    if (notify) listeners.forEach(listener => listener(key, value));
    return Promise.resolve();
  }
  values.set(key, value);
  const pending = persistValue(key, value);
  if (notify) listeners.forEach(listener => listener(key, value));
  // Callers which must confirm durability await the returned promise. Legacy
  // synchronous callers are covered by flushMirrorStorage before cloud flush.
  return pending;
}

export function onMirrorStorageWrite(listener: (key: string, value: string) => void): void {
  listeners.add(listener);
}

export async function flushMirrorStorage(): Promise<void> {
  await Promise.all([...writes.values()]);
  const failures = [...failedWrites.entries()];
  await Promise.all(failures.map(([key, { value }]) => persistValue(key, value)));
}

export function initializeMirrorStorage(): Promise<void> {
  if (!initialization) {
    initialization = (async () => {
      const legacyValues = KEYS.map(key => localStorage.getItem(key));
      // One connection and one readonly transaction for the startup snapshot.
      const storedValues = await readIndexedDbMany(KEYS.map(key => `mirror.v1:${key}`));
      await Promise.all(KEYS.map(async (key, index) => {
        const legacy = legacyValues[index];
        const stored = storedValues[index];
        if (legacy !== null) {
          // Archive the complete original payload before hydration can replace
          // it, including local records which may not have reached the cloud.
          if (!values.has(key)) values.set(key, legacy);
          await persistValue(key, values.get(key)!);
        } else if (typeof stored === "string" && !values.has(key)) {
          values.set(key, stored);
        } else if (stored !== undefined && typeof stored !== "string") {
          throw new Error(`No se pudo leer la copia local de ${key}. No se modificaron sus datos.`);
        }
      }));
    })().catch(error => {
      initialization = undefined;
      throw error;
    });
  }
  return initialization;
}
