import type { ActiveRouteItem } from "../cloudData";
import type { Payment } from "../types";
import type { RoutePaymentReport } from "../cloud/routeReportCloudData";

const STORAGE_KEY = "cobrapp.route-search-preview.v1";
const MAX_AGE_MS = 5 * 60_000;

type RoutePreview = { version: 2; scope: string; savedAt: number; items: ActiveRouteItem[]; payments: Payment[]; reports: RoutePaymentReport[] };

// A short-lived display copy, never a source for confirming a payment or a change.
// Keep one copy per tab and require both the signed-in user and dataset to match.
export function readRouteSearchPreview(scope: string): RoutePreview | null {
  if (!scope) return null;
  try {
    const value = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "null") as RoutePreview | null;
    const age = Date.now() - (value?.savedAt ?? 0);
    if (!value || value.version !== 2 || value.scope !== scope || !Number.isFinite(value.savedAt) || age < 0 || age > MAX_AGE_MS
      || !Array.isArray(value.items) || !value.items.every(item => item && typeof item.clientId === "string"
        && typeof item.unitId === "string" && typeof item.clientName === "string"
        && typeof item.publishedAt === "string" && typeof item.routeStartedAt === "string"
        && [item.releaseAmount, item.pendingAmount, item.overdueBalance, item.rentAmount, item.daysLate].every(Number.isFinite))
      || !Array.isArray(value.payments) || !value.payments.every(payment => payment && typeof payment.clientId === "string"
        && typeof payment.dateApplied === "string" && typeof payment.createdAt === "string" && Number.isFinite(payment.appliedToRent))
      || !Array.isArray(value.reports) || !value.reports.every(report => report && typeof report.id === "string"
        && typeof report.client_id === "string" && typeof report.published_at === "string" && typeof report.status === "string"
        && report.snapshot && typeof report.snapshot.clientId === "string")) return null;
    return value;
  } catch {
    return null;
  }
}

export function saveRouteSearchPreview(scope: string, items: ActiveRouteItem[], savedAt: number, payments: Payment[], reports: RoutePaymentReport[]): void {
  if (!scope) return;
  try {
    const clients = new Set(items.filter(item => !item.removedAt).map(item => item.clientId));
    const routeKeys = new Set(items.filter(item => !item.removedAt).map(item => `${item.clientId}\u0000${item.publishedAt}`));
    const value = JSON.stringify({ version: 2, scope, items, savedAt,
      payments: payments.filter(payment => clients.has(payment.clientId)),
      reports: reports.filter(report => routeKeys.has(`${report.client_id}\u0000${report.published_at}`)) });
    // Quota or unavailable storage must never delay or fail a cloud read.
    if (value.length <= 500_000) sessionStorage.setItem(STORAGE_KEY, value);
    else sessionStorage.removeItem(STORAGE_KEY);
  } catch { /* The preview is optional. */ }
}
