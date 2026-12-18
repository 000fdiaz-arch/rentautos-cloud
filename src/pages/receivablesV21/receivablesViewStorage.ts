import type { UnitSelection } from "./singleUnitNavigation";

// Keep each tab's place across refreshes, independently of management records.
export function readReceivablesViewValue(key: string): unknown {
  try {
    return JSON.parse(sessionStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}

export function writeReceivablesViewValue(key: string, value: unknown): void {
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Navigation must still work when browser storage is unavailable or full.
  }
}

export function receivablesSelectionKey(key: string, group: string): string {
  return `${key}:selection:${group}`;
}

export function readReceivablesSelection(key: string | undefined, group: string): UnitSelection | null {
  if (!key) return null;
  const value = readReceivablesViewValue(receivablesSelectionKey(key, group)) as Partial<UnitSelection> | null;
  if (!value || value.group !== group || typeof value.rowId !== "string" || !Array.isArray(value.rowIds)
    || !value.rowIds.every(id => typeof id === "string") || !value.rowIds.includes(value.rowId)) return null;
  return { group, rowId: value.rowId, rowIds: value.rowIds };
}
