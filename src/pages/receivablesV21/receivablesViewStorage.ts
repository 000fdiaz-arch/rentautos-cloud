import type { UnitSelection } from "./singleUnitNavigation";

export const RECEIVABLES_VIEW_CHANGED = "rentautos:cxc-navigation-changed";
export const NAVIGATION_EPOCH = "1970-01-01";

export const receivablesViewKey = (owner: string | null | undefined, actor: string | undefined, email: string | undefined, portfolio: string, _date?: string) =>
  `cxc.v21.view.v2:${JSON.stringify([owner ?? "local", actor ?? "", email ?? "", portfolio])}`;
export const receivablesNavigationGroup = (owner: string | null | undefined, portfolio: string, search: string, filter: string) =>
  `${owner ?? "local"}:${portfolio}:${search}:${filter}`;

// Navigation survives calendar changes; clearing management explicitly resets it.
// Persist on this device across app closures, independently of management records.
export function readReceivablesViewValue(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    if (raw !== null) return JSON.parse(raw);
  } catch {
    // Fall back to the previous tab-only storage when persistence is unavailable.
  }
  try {
    const raw = sessionStorage.getItem(key);
    if (raw === null) return null;
    const value: unknown = JSON.parse(raw);
    // Keep the current day's place when upgrading from the tab-only version.
    try { localStorage.setItem(key, raw); sessionStorage.removeItem(key); } catch { /* Use the current session. */ }
    return value;
  } catch {
    return null;
  }
}

export function writeReceivablesViewValue(key: string, value: unknown, notify = true): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    sessionStorage.removeItem(key);
  } catch {
    try { sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* Navigation still works without browser storage. */ }
  }
  if (notify) window.dispatchEvent(new CustomEvent(RECEIVABLES_VIEW_CHANGED, { detail: { key, value } }));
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
