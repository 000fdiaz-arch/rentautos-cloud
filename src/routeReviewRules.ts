import type { ActiveRouteItem } from "./cloudData";
import type { Payment } from "./types";
import type { RoutePaymentReport } from "./cloud/routeReportCloudData";

const routeBusinessDateFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Panama", year: "numeric", month: "2-digit", day: "2-digit"
});

function routeReportBusinessDateKey(value: string): string | null {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const parts = routeBusinessDateFormatter.formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

// Visual confirmation has no receipt allocation yet. Its fractional dollars
// belong to savings; settled receipts continue using their actual appliedToRent.
export function routeVisualBankRentAmount(report: Pick<RoutePaymentReport, "confirmed_bank_amount">): number {
  const amount = report.confirmed_bank_amount;
  return Number.isFinite(amount) ? Math.trunc(Math.round(Math.max(0, amount) * 100) / 100) : 0;
}

export function isPendingCashRouteReport(report?: RoutePaymentReport): boolean {
  // Un reporte mixto sigue pendiente mientras falte el recibo de cualquiera de sus partes.
  return report?.status === "review" && report.cash_amount > report.confirmed_cash_amount;
}

export type RouteReviewIndex = {
  paymentsByClient?: Map<string, Payment[]>;
  paymentsByClientAndDate: Map<string, Payment[]>;
  reportsByRouteItem: Map<string, RoutePaymentReport[]>;
};

function paymentIndexKey(clientId: string, dateKey: string): string {
  return `${clientId}\u0000${dateKey}`;
}

function routeItemIndexKey(clientId: string, publishedAt: string): string {
  return `${clientId}\u0000${publishedAt}`;
}

export function buildRouteReviewIndex(payments: Payment[], reports: RoutePaymentReport[] = []): RouteReviewIndex {
  const paymentsByClient = new Map<string, Payment[]>();
  const paymentsByClientAndDate = new Map<string, Payment[]>();
  for (const payment of payments) {
    const clientPayments = paymentsByClient.get(payment.clientId);
    if (clientPayments) clientPayments.push(payment);
    else paymentsByClient.set(payment.clientId, [payment]);
    const key = paymentIndexKey(payment.clientId, payment.dateApplied);
    const current = paymentsByClientAndDate.get(key);
    if (current) current.push(payment);
    else paymentsByClientAndDate.set(key, [payment]);
  }
  const reportsByRouteItem = new Map<string, RoutePaymentReport[]>();
  for (const report of reports) {
    const key = routeItemIndexKey(report.client_id, report.published_at);
    const current = reportsByRouteItem.get(key);
    if (current) current.push(report);
    else reportsByRouteItem.set(key, [report]);
  }
  return { paymentsByClient, paymentsByClientAndDate, reportsByRouteItem };
}

export function routeRentAmountForDay(
  payments: Payment[],
  item: Pick<ActiveRouteItem, "clientId"> & Partial<Pick<ActiveRouteItem, "routeStartedAt" | "publishedAt">>,
  dateKey: string,
  index?: RouteReviewIndex
): number {
  const routeStartedAt = item.routeStartedAt ? Date.parse(item.routeStartedAt) : Number.NaN;
  const candidatePayments = index?.paymentsByClientAndDate.get(paymentIndexKey(item.clientId, dateKey)) ?? payments;
  const paymentTotal = candidatePayments
    .filter((payment) => {
      if (!(payment.clientId === item.clientId && payment.dateApplied === dateKey)) return false;
      if (!Number.isFinite(routeStartedAt)) return true;
      const paymentCreatedAt = Date.parse(payment.createdAt);
      return !Number.isFinite(paymentCreatedAt) || paymentCreatedAt >= routeStartedAt;
    })
    .reduce((sum, payment) => sum + Math.max(0, payment.appliedToRent), 0);
  const visualBankTotal = (index && item.publishedAt
    ? index.reportsByRouteItem.get(routeItemIndexKey(item.clientId, item.publishedAt)) ?? []
    : [])
    .filter((report) => report.bank_confirmed_visually_at
      && !report.bank_settled_payment_id
      && routeReportBusinessDateKey(report.bank_confirmed_visually_at) === dateKey)
    .reduce((sum, report) => sum + routeVisualBankRentAmount(report), 0);
  const total = paymentTotal + visualBankTotal;
  return Math.round(total * 100) / 100;
}

// Compare a prior decision with the rent that was known when it was made.
// A reviewed visual transfer retains its identity when its linked receipt is
// issued later. Only this comparison uses the estimate; balances and release
// amounts always continue using the receipt's actual appliedToRent.
function routeRentAmountAtDecision(payments: Payment[], item: ActiveRouteItem, dateKey: string, confirmedRentAmount: number, index?: RouteReviewIndex): number {
  const decidedAt = Date.parse(item.partialDecisionAt ?? "");
  if (!Number.isFinite(decidedAt) || routeReportBusinessDateKey(item.partialDecisionAt!) !== dateKey) return confirmedRentAmount;
  const reports = index?.reportsByRouteItem.get(routeItemIndexKey(item.clientId, item.publishedAt)) ?? [];
  const candidates = index?.paymentsByClientAndDate.get(paymentIndexKey(item.clientId, dateKey)) ?? payments;
  const routeStartedAt = Date.parse(item.routeStartedAt);
  const matched = new Set<string>();
  let adjustment = 0;
  for (const report of reports) {
    if (!report.bank_settled_payment_id || !report.bank_confirmed_visually_at || report.status !== "confirmed") continue;
    const confirmedAt = Date.parse(report.bank_confirmed_visually_at);
    const settledAt = Date.parse(report.bank_settled_at ?? "");
    if (!(confirmedAt <= decidedAt && settledAt > decidedAt)
      || routeReportBusinessDateKey(report.bank_confirmed_visually_at) !== dateKey) continue;
    const receipt = candidates.find(payment => payment.id === report.bank_settled_payment_id
      && payment.clientId === item.clientId && payment.dateApplied === dateKey
      && (!payment.clientUnit || payment.clientUnit === item.unitId)
      && (!Number.isFinite(routeStartedAt) || !Number.isFinite(Date.parse(payment.createdAt)) || Date.parse(payment.createdAt) >= routeStartedAt)
      && payment.paymentMethod !== "Descuento");
    if (!receipt || matched.has(receipt.id)) continue;
    const received = report.confirmed_bank_received_amount > 0 ? report.confirmed_bank_received_amount : report.confirmed_bank_amount;
    if (Math.abs(receipt.amountReceived - received) >= 0.005) continue;
    matched.add(receipt.id);
    adjustment += routeVisualBankRentAmount(report) - Math.max(0, receipt.appliedToRent);
  }
  return Math.round((confirmedRentAmount + adjustment) * 100) / 100;
}

// A new confirmed payment also needs a decision when none of it pays rent.
// A later receipt for an already-reviewed bank transfer is the same event.
function hasUnreviewedRoutePayment(payments: Payment[], item: ActiveRouteItem, index?: RouteReviewIndex): boolean {
  const decidedAt = Date.parse(item.partialDecisionAt ?? "");
  if (!Number.isFinite(decidedAt) && typeof item.partialDecisionRentAmount === "number") return false;
  const startedAt = Date.parse(item.routeStartedAt || item.publishedAt);
  const isNew = (value: string | null | undefined) => {
    const at = Date.parse(value ?? "");
    return Number.isFinite(at) && (!Number.isFinite(startedAt) || at >= startedAt)
      && (!Number.isFinite(decidedAt) || at > decidedAt);
  };
  const reports = index?.reportsByRouteItem.get(routeItemIndexKey(item.clientId, item.publishedAt)) ?? [];
  const candidates = index?.paymentsByClient?.get(item.clientId) ?? payments;
  if (candidates.some(payment => {
    if (payment.clientId !== item.clientId || payment.amountReceived <= 0 || payment.paymentMethod === "Descuento"
      || payment.clientUnit && payment.clientUnit !== item.unitId || !isNew(payment.createdAt)) return false;
    return !reports.some(report => {
      if (report.bank_settled_payment_id !== payment.id || !report.bank_confirmed_visually_at
        || !(Date.parse(report.bank_confirmed_visually_at) <= decidedAt)) return false;
      const received = report.confirmed_bank_received_amount > 0 ? report.confirmed_bank_received_amount : report.confirmed_bank_amount;
      return Math.abs(received - payment.amountReceived) < 0.005;
    });
  })) return true;
  return reports.some(report => report.confirmed_bank_amount > 0
    && isNew(report.bank_confirmed_visually_at || report.confirmed_at)
    || report.confirmed_cash_amount > 0 && isNew(report.confirmed_at || report.reported_at));
}

export function hasPendingPartialRouteDecision(payments: Payment[], item: ActiveRouteItem, dateKey: string, index?: RouteReviewIndex): boolean {
  const confirmedRentAmount = routeRentAmountForDay(payments, item, dateKey, index);
  if (item.releaseAmount > 0 && confirmedRentAmount >= item.releaseAmount) return false;
  if (hasUnreviewedRoutePayment(payments, item, index)) return true;
  if (confirmedRentAmount <= 0) return false;
  return typeof item.partialDecisionRentAmount !== "number"
    || Math.abs(item.partialDecisionRentAmount - routeRentAmountAtDecision(payments, item, dateKey, confirmedRentAmount, index)) >= 0.005;
}

export function hasAcknowledgedPartialRouteDecision(payments: Payment[], item: ActiveRouteItem, dateKey: string, index?: RouteReviewIndex): boolean {
  const confirmedRentAmount = routeRentAmountForDay(payments, item, dateKey, index);
  return confirmedRentAmount >= 0 && confirmedRentAmount < item.releaseAmount
    && !hasUnreviewedRoutePayment(payments, item, index)
    && typeof item.partialDecisionRentAmount === "number"
    && Math.abs(item.partialDecisionRentAmount - routeRentAmountAtDecision(payments, item, dateKey, confirmedRentAmount, index)) < 0.005;
}

export function countActiveRouteReviewItems(items: ActiveRouteItem[], payments: Payment[], dateKey: string, reports: RoutePaymentReport[] = []): number {
  const index = buildRouteReviewIndex(payments, reports);
  const pending = new Set(getActiveRouteReviewItems(items, payments, dateKey, reports, index).map((item) => JSON.stringify([item.clientId, item.publishedAt])));
  return pending.size;
}

export type RouteMenuAlertCounts = {
  review: number;
  custody: number;
  total: number;
};

export function getRouteMenuAlertCounts(items: ActiveRouteItem[], payments: Payment[], dateKey: string, reports: RoutePaymentReport[] = []): RouteMenuAlertCounts {
  const index = buildRouteReviewIndex(payments, reports);
  const partialReview = getActiveRouteReviewItems(items, payments, dateKey, reports, index).length;
  const notifiedReview = reports.filter((report) => report.status === "review").length;
  const custody = items.filter((item) => item.inCustody && !item.removedAt).length;
  const review = partialReview + notifiedReview;
  return { review, custody, total: review + custody };
}

export function getActiveRouteReviewItems(items: ActiveRouteItem[], payments: Payment[], dateKey: string, reports: RoutePaymentReport[] = [], index = buildRouteReviewIndex(payments, reports)): ActiveRouteItem[] {
  return items.filter((item) => !item.removedAt && !item.inCustody && hasPendingPartialRouteDecision(payments, item, dateKey, index)
    && !(index.reportsByRouteItem.get(routeItemIndexKey(item.clientId, item.publishedAt)) ?? []).some(report => report.status === "review"));
}

export function getRouteWorkItems(items: ActiveRouteItem[], payments: Payment[], dateKey: string, reports: RoutePaymentReport[], index = buildRouteReviewIndex(payments, reports)): ActiveRouteItem[] {
  return items.filter(item => {
    if (item.removedAt || item.inCustody || hasPendingPartialRouteDecision(payments, item, dateKey, index)) return false;
    if (item.releaseAmount > 0 && routeRentAmountForDay(payments, item, dateKey, index) >= item.releaseAmount) return false;
    const currentReports = index.reportsByRouteItem.get(routeItemIndexKey(item.clientId, item.publishedAt)) ?? [];
    if (currentReports.some(report => report.status === "review")) return false;
    const hasConfirmedReportToday = currentReports.some(report => {
      if (report.status !== "confirmed") return false;
      const confirmedAt = report.confirmed_at || report.reported_at;
      if (!confirmedAt) return true;
      const confirmedDateKey = routeReportBusinessDateKey(confirmedAt);
      return confirmedDateKey === null || confirmedDateKey === dateKey;
    });
    return !hasConfirmedReportToday || hasAcknowledgedPartialRouteDecision(payments, item, dateKey, index);
  });
}
