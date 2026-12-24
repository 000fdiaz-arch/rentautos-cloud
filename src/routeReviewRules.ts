import type { ActiveRouteItem } from "./cloudData";
import type { Payment } from "./types";
import type { RoutePaymentReport } from "./cloud/routeReportCloudData";

function routeReportBusinessDateKey(value: string): string | null {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Panama",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function isPendingCashRouteReport(report?: RoutePaymentReport): boolean {
  // Un reporte mixto sigue pendiente mientras falte el recibo de cualquiera de sus partes.
  return report?.status === "review" && report.cash_amount > report.confirmed_cash_amount;
}

export type RouteReviewIndex = {
  paymentsByClientAndDate: Map<string, Payment[]>;
  paymentsByClient?: Map<string, Payment[]>;
  reportsByRouteItem: Map<string, RoutePaymentReport[]>;
};

function paymentIndexKey(clientId: string, dateKey: string): string {
  return `${clientId}\u0000${dateKey}`;
}

function routeItemIndexKey(clientId: string, publishedAt: string): string {
  return `${clientId}\u0000${publishedAt}`;
}

export function buildRouteReviewIndex(payments: Payment[], reports: RoutePaymentReport[] = []): RouteReviewIndex {
  const paymentsByClientAndDate = new Map<string, Payment[]>();
  const paymentsByClient = new Map<string, Payment[]>();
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
    if (report.status !== "review" && report.status !== "confirmed") continue;
    const key = routeItemIndexKey(report.client_id, report.published_at);
    const current = reportsByRouteItem.get(key);
    if (current) current.push(report);
    else reportsByRouteItem.set(key, [report]);
  }
  return { paymentsByClientAndDate, paymentsByClient, reportsByRouteItem };
}

type RoutePaymentTarget = Pick<ActiveRouteItem, "clientId"> & Partial<Pick<ActiveRouteItem, "unitId" | "routeStartedAt" | "publishedAt">>;

function paymentBelongsToRoute(payment: Payment, item: RoutePaymentTarget, dateKey: string): boolean {
  if (payment.clientId !== item.clientId || (item.unitId && payment.clientUnit && payment.clientUnit !== item.unitId)
    || payment.paymentMethod === "Descuento" || payment.paymentContext === "provisional_rental"
    || !payment.dateApplied || payment.dateApplied > dateKey) return false;
  const routeStartedAt = Date.parse(item.routeStartedAt ?? item.publishedAt ?? "");
  // Without a publication boundary, historical receipts cannot safely release a route.
  if (!Number.isFinite(routeStartedAt)) return payment.dateApplied === dateKey;
  const createdAt = Date.parse(payment.createdAt);
  return Number.isFinite(createdAt) && createdAt >= routeStartedAt
    && (routeReportBusinessDateKey(payment.createdAt) ?? "9999") <= dateKey;
}

function visualBankBelongsToRoute(report: RoutePaymentReport, item: RoutePaymentTarget, dateKey: string): boolean {
  if (!report.bank_confirmed_visually_at || report.bank_settled_payment_id) return false;
  const date = routeReportBusinessDateKey(report.bank_confirmed_visually_at);
  if (!date || date > dateKey) return false;
  const startedAt = Date.parse(item.routeStartedAt ?? item.publishedAt ?? "");
  return Number.isFinite(startedAt) ? Date.parse(report.bank_confirmed_visually_at) >= startedAt : date === dateKey;
}

export function routeRentAmountSincePublication(
  payments: Payment[],
  item: RoutePaymentTarget,
  dateKey: string,
  index?: RouteReviewIndex
): number {
  const candidatePayments = index?.paymentsByClient?.get(item.clientId) ?? payments;
  const paymentTotal = candidatePayments
    .filter((payment) => paymentBelongsToRoute(payment, item, dateKey))
    .reduce((sum, payment) => sum + Math.max(0, payment.appliedToRent), 0);
  const visualBankTotal = (index && item.publishedAt
    ? index.reportsByRouteItem.get(routeItemIndexKey(item.clientId, item.publishedAt)) ?? []
    : [])
    .filter((report) => visualBankBelongsToRoute(report, item, dateKey))
    .reduce((sum, report) => sum + Math.max(0, report.confirmed_bank_amount), 0);
  const total = paymentTotal + visualBankTotal;
  return Math.round(total * 100) / 100;
}

// Compatibility for callers using the old name; release totals belong to the publication, not a day.
export const routeRentAmountForDay = routeRentAmountSincePublication;

export function hasPendingPartialRouteDecision(payments: Payment[], item: ActiveRouteItem, dateKey: string, index?: RouteReviewIndex): boolean {
  const confirmedRentAmount = routeRentAmountSincePublication(payments, item, dateKey, index);
  if (confirmedRentAmount <= 0 || confirmedRentAmount >= item.releaseAmount) return false;
  return !hasAcknowledgedPartialRouteDecision(payments, item, dateKey, index);
}

export function hasAcknowledgedPartialRouteDecision(payments: Payment[], item: ActiveRouteItem, dateKey: string, index?: RouteReviewIndex): boolean {
  const confirmedRentAmount = routeRentAmountSincePublication(payments, item, dateKey, index);
  if (confirmedRentAmount <= 0 || confirmedRentAmount >= item.releaseAmount
    || typeof item.partialDecisionRentAmount !== "number" || !Number.isFinite(item.partialDecisionRentAmount)) return false;
  if (Math.abs(item.partialDecisionRentAmount - confirmedRentAmount) < 0.005) return true;

  // CxC records rental allocations; an unsettled visual bank report can still
  // contain the gross amount. A different allocation is not a new payment.
  const decisionAt = Date.parse(item.partialDecisionAt ?? "");
  const routeStartedAt = Date.parse(item.routeStartedAt ?? item.publishedAt);
  if (!Number.isFinite(decisionAt) || !Number.isFinite(routeStartedAt) || decisionAt < routeStartedAt
    || (routeReportBusinessDateKey(item.partialDecisionAt!) ?? "9999") > dateKey) return false;
  const reports = index?.reportsByRouteItem.get(routeItemIndexKey(item.clientId, item.publishedAt)) ?? [];
  const candidates = index?.paymentsByClient?.get(item.clientId) ?? payments;
  const confirmedBeforeDecision = (value: string | null | undefined) => {
    const at = Date.parse(value ?? "");
    return Number.isFinite(at) && at <= decisionAt;
  };
  let hasSource = false;
  for (const payment of candidates) {
    if (payment.clientId === item.clientId && payment.appliedToRent > 0 && payment.dateApplied <= dateKey
      && !Number.isFinite(Date.parse(payment.createdAt))) return false;
    if (!paymentBelongsToRoute(payment, item, dateKey) || payment.appliedToRent <= 0) continue;
    const createdAt = Date.parse(payment.createdAt);
    if (Number.isFinite(createdAt) && createdAt < routeStartedAt) continue;
    // Bank reconciliation may create the receipt after the decision. Its
    // original confirmation identifies when that same money was reviewed.
    const settledReport = reports.find(report => report.bank_settled_payment_id === payment.id
      && report.bank_confirmed_visually_at);
    if (!confirmedBeforeDecision(settledReport?.bank_confirmed_visually_at ?? payment.createdAt)) return false;
    hasSource = true;
  }
  for (const report of reports) {
    if (!visualBankBelongsToRoute(report, item, dateKey) || report.confirmed_bank_amount <= 0) continue;
    if (!confirmedBeforeDecision(report.bank_confirmed_visually_at)) return false;
    hasSource = true;
  }
  return hasSource;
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
    if (item.releaseAmount > 0 && routeRentAmountSincePublication(payments, item, dateKey, index) >= item.releaseAmount) return false;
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
