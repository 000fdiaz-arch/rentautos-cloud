import { getCloudClient } from "../../cloud/cloudClient";
import { getBusinessDateKey } from "../../billing";
import { routeRentAmountForDay, routeVisualBankRentAmount } from "../../routeReviewRules";
import type { ActiveRouteItem } from "../../cloudData";
import type { RoutePaymentReport } from "../../cloud/routeReportCloudData";
import type { Payment } from "../../types";
import { isLocalContactCopy } from "./contactCopyMode";
import { loadReceivablesPaymentsInRange } from "./paymentsTodayData";
import { routePaymentAmounts, validateRoutePaymentDecision, type RoutePaymentReview, type RoutePaymentDecision } from "./routePaymentReview";

type Event = { amount: number; at: string; rent?: number };
type LocalSnapshot = RoutePaymentReview & { events: Record<string, Event> };
type LocalDecision = { sourceVersion: string; events: Record<string, Event>; decision: RoutePaymentDecision; instructions?: string; releaseAmount: number; savedAt: string };
const keyFor = (owner: string) => `rentautos.cxc-v21.route-payment-decisions.v1:${owner}`;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
function readDecisions(owner: string): Record<string, LocalDecision> {
  const raw = localStorage.getItem(keyFor(owner));
  if (!raw) return {};
  const value = JSON.parse(raw);
  if (!value || value.version !== 1 || typeof value.decisions !== "object" || !value.decisions) throw new Error("No se pudo leer la copia local de las revisiones.");
  return value.decisions;
}
const idFor = (item: { clientId: string; publishedAt: string }) => JSON.stringify([item.clientId, item.publishedAt]);
export function localRoutePaymentSnapshots(items: (ActiveRouteItem & { cloudVersion?: string })[], payments: Payment[], reports: RoutePaymentReport[], decisions: Record<string, LocalDecision>, now = new Date()): LocalSnapshot[] {
  payments = [...new Map(payments.map(payment => [payment.id, payment])).values()];
  const today = getBusinessDateKey(now), output: LocalSnapshot[] = [];
  for (const item of items) {
    if (item.removedAt || item.inCustody || item.routeInactiveAt) continue;
    const events: Record<string, Event> = {}, rentByEvent: Record<string, number | null> = {};
    const relevant = reports.filter(r => r.client_id === item.clientId && r.published_at === item.publishedAt);
    for (const report of relevant) for (const method of ["cash", "bank"] as const) {
      const amount = method === "cash" ? report.confirmed_cash_amount : report.confirmed_bank_amount;
      if (!(amount > 0) || method === "bank" && !report.bank_confirmed_visually_at && report.status !== "confirmed") continue;
      const linked = payments.find(p => p.routeReportId === report.id && (method === "cash" ? p.paymentMethod === "Efectivo" : p.id === report.bank_settled_payment_id));
      const at = method === "bank" ? report.bank_confirmed_visually_at ?? report.confirmed_at ?? report.reported_at : linked?.createdAt ?? report.reported_at;
      if (Date.parse(at) > now.getTime()) continue;
      const key = `report:${report.id}:${method}`;
      events[key] = { amount, at };
      const receipts = payments.filter(p => p.clientId === item.clientId && (p.routeReportId === report.id
        && (method === "cash" ? p.paymentMethod === "Efectivo" : p.id === report.bank_settled_payment_id)
        || method === "bank" && p.id === report.bank_settled_payment_id
        || method === "cash" && !report.bank_amount && p.id === report.confirmed_payment_id));
      rentByEvent[key] = receipts.length ? receipts.reduce((sum, p) => sum + Math.max(0, p.appliedToRent ?? 0), 0)
        : method === "bank" && !report.bank_settled_payment_id && report.bank_confirmed_visually_at ? routeVisualBankRentAmount(report) : null;
    }
    for (const p of new Map(payments.map(p => [p.id, p])).values()) {
      if (p.clientId !== item.clientId || p.clientUnit && p.clientUnit !== item.unitId || p.paymentMethod === "Descuento" || !(p.amountReceived > 0)
        || !p.createdAt || Date.parse(p.createdAt) < Date.parse(item.routeStartedAt ?? item.publishedAt) || Date.parse(p.createdAt) > now.getTime()) continue;
      if (relevant.some(r => p.routeReportId === r.id || p.id === r.confirmed_payment_id || p.id === r.bank_settled_payment_id)) continue;
      events[`payment:${p.id}`] = { amount: p.amountReceived, rent: p.appliedToRent, at: p.createdAt };
    }
    const eventKeys = Object.keys(events).sort();
    if (!eventKeys.length) continue;
    const latest = Math.max(...Object.values(events).map(e => Date.parse(e.at)));
    const routeVersion = item.cloudVersion ?? JSON.stringify([item.releaseAmount, item.comment, item.partialDecisionAt]);
    const stored = decisions[idFor(item)], saved = stored?.sourceVersion === routeVersion ? stored : undefined;
    if (saved?.decision.action === "remove") continue;
    if (!saved && item.partialDecisionAt && Date.parse(item.partialDecisionAt) >= latest) continue;
    const changed = eventKeys.filter(id => !same(events[id], saved?.events[id]));
    if (!changed.length) continue;
    const rentPaidToday = routeRentAmountForDay(payments, item, today, {
      paymentsByClientAndDate: new Map([[`${item.clientId}\u0000${today}`, payments.filter(p => p.clientId === item.clientId && p.dateApplied === today && p.paymentMethod !== "Descuento")]]),
      reportsByRouteItem: new Map([[`${item.clientId}\u0000${item.publishedAt}`, relevant]])
    });
    const releaseAmount = saved?.releaseAmount ?? item.releaseAmount;
    const hasUnconfirmedPart = relevant.some(r => r.status === "review" && (r.cash_amount > r.confirmed_cash_amount || r.bank_amount > r.confirmed_bank_amount));
    output.push({ clientId: item.clientId, unitId: item.unitId, name: item.clientName, publishedAt: item.publishedAt,
      routeVersion, sourceKey: JSON.stringify({ events: eventKeys.map(id => [id, events[id]]), businessDate: today, rentPaidToday, hasUnconfirmedPart }), events,
      confirmedAmount: changed.reduce((sum, id) => sum + Math.max(0, events[id].amount - (saved?.events[id]?.amount ?? 0)), 0),
      lastConfirmedAt: new Date(latest).toISOString(), rentPaidToday, releaseAmount,
      remainingAmount: Math.max(0, Math.round((releaseAmount - rentPaidToday) * 100) / 100), instructions: saved?.instructions ?? (saved?.decision.note || item.comment || ""),
      routeAssignment: item.routeAssignment ?? "", zone: item.zone ?? "",
      amounts: routePaymentAmounts(events, saved?.events, today, rentByEvent),
      hasUnconfirmedPart });
  }
  return output.sort((a, b) => a.unitId.localeCompare(b.unitId, undefined, { numeric: true }));
}
async function load(owner: string, signal: AbortSignal): Promise<LocalSnapshot[]> {
  if (!isLocalContactCopy()) throw new Error("La copia de revisiones solo está disponible en desarrollo local.");
  const client = getCloudClient();
  const { data, error } = await client.from("active_route_items_cloud").select("client_id,data,in_custody,updated_at").eq("user_id", owner).abortSignal(signal);
  if (error) throw error;
  const items = (data ?? []).map(row => ({ ...row.data, inCustody: row.in_custody, cloudVersion: row.updated_at } as ActiveRouteItem & { cloudVersion: string })).filter(item => !item.removedAt && !item.inCustody);
  if (!items.length) return [];
  // The local preview needs only reports for current publications, not the
  // complete operational history or its large route snapshots.
  const reports: RoutePaymentReport[] = [];
  for (let offset = 0; ; offset += 500) {
    const response = await client.from("route_payment_reports")
      .select("id,user_id,client_id,published_at,status,cash_amount,bank_amount,confirmed_cash_amount,confirmed_bank_amount,bank_confirmed_visually_at,bank_settled_payment_id,confirmed_payment_id,confirmed_at,reported_at")
      .eq("user_id", owner).neq("status", "cancelled").in("client_id", items.map(item => item.clientId))
      .gte("reported_at", items.map(item => item.publishedAt).sort()[0])
      .order("id").range(offset, offset + 499).abortSignal(signal);
    if (response.error) throw response.error;
    reports.push(...(response.data ?? []) as unknown as RoutePaymentReport[]);
    if ((response.data?.length ?? 0) < 500) break;
  }
  // The history RPC validates the caller once and can use the payment date
  // index. A JSON client/date filter on the RLS table scans the entire ledger.
  const dateFrom = items.map(item => getBusinessDateKey(new Date(item.routeStartedAt ?? item.publishedAt))).sort()[0];
  const payments = await loadReceivablesPaymentsInRange(owner, dateFrom, getBusinessDateKey(new Date()), signal);
  // A route report may be settled into a receipt applied to an earlier date.
  // Read these explicit primary keys too, without scanning older history.
  const linkedIds = [...new Set(reports.flatMap(report => [report.confirmed_payment_id, report.bank_settled_payment_id])
    .filter((id): id is string => Boolean(id)))].filter(id => !payments.some(payment => payment.id === id));
  for (let offset = 0; offset < linkedIds.length; offset += 100) {
    const response = await client.from("payments_cloud").select("id,data").eq("user_id", owner)
      .in("id", linkedIds.slice(offset, offset + 100)).abortSignal(signal);
    if (response.error) throw response.error;
    payments.push(...(response.data ?? []).map(row => ({ ...row.data, id: row.id } as Payment)));
  }
  return localRoutePaymentSnapshots(items, payments, reports, readDecisions(owner));
}
export async function readLocalRoutePaymentReviews(owner: string, signal: AbortSignal): Promise<RoutePaymentReview[]> {
  return (await load(owner, signal)).map(({ events: _events, ...review }) => review);
}
export async function saveLocalRoutePaymentDecision(owner: string, review: RoutePaymentReview, input: RoutePaymentDecision): Promise<void> {
  const decision = validateRoutePaymentDecision(review, input);
  const current = (await load(owner, new AbortController().signal)).find(r => r.clientId === review.clientId && r.publishedAt === review.publishedAt);
  if (!current || current.sourceKey !== review.sourceKey || current.routeVersion !== review.routeVersion) throw new Error("El pago o la ruta cambió. Actualiza la revisión antes de guardar.");
  const decisions = readDecisions(owner);
  decisions[idFor(review)] = { sourceVersion: current.routeVersion, events: current.events, decision, instructions: decision.note || current.instructions,
    releaseAmount: decision.action === "edit" ? Math.round((current.rentPaidToday + decision.remainingAmount!) * 100) / 100 : current.releaseAmount,
    savedAt: new Date().toISOString() };
  localStorage.setItem(keyFor(owner), JSON.stringify({ version: 1, decisions }));
}
