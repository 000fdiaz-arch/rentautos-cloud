import type { ActiveRouteItem } from "../cloudData";

const STORAGE_KEY = "cobrapp.route-search-preview.v1";
const MAX_AGE_MS = 5 * 60_000;

type RoutePreview = { scope: string; savedAt: number; items: ActiveRouteItem[] };

// A short-lived display copy, never a source for confirming a payment or a change.
// Keep one copy per tab and require both the signed-in user and dataset to match.
export function readRouteSearchPreview(scope: string): RoutePreview | null {
  if (!scope) return null;
  try {
    const value = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "null") as RoutePreview | null;
    const age = Date.now() - (value?.savedAt ?? 0);
    if (!value || value.scope !== scope || !Number.isFinite(value.savedAt) || age < 0 || age > MAX_AGE_MS
      || !Array.isArray(value.items) || !value.items.every(item => item && typeof item.clientId === "string"
        && typeof item.unitId === "string" && typeof item.clientName === "string"
        && typeof item.publishedAt === "string" && typeof item.routeStartedAt === "string"
        && [item.releaseAmount, item.pendingAmount, item.overdueBalance, item.rentAmount, item.daysLate].every(Number.isFinite))) return null;
    return value;
  } catch {
    return null;
  }
}

export function saveRouteSearchPreview(scope: string, items: ActiveRouteItem[], savedAt: number): void {
  if (!scope) return;
  try {
    const value = JSON.stringify({ scope, items, savedAt });
    // Quota or unavailable storage must never delay or fail a cloud read.
    if (value.length <= 500_000) sessionStorage.setItem(STORAGE_KEY, value);
    else sessionStorage.removeItem(STORAGE_KEY);
  } catch { /* The preview is optional. */ }
}
