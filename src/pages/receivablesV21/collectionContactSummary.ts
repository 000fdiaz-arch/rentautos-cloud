import type { Payment } from "../../types";
import type { ReceivableRow } from "../../receivablesV21";
import { paymentMatchesTargetIdentity } from "../../cloud/paymentCloudData";
import { hasActiveOperationalClient } from "./receivablesPageRules";
import type { CollectionStatusRecord, DailyContactAttempts, DailyContactCloudAttempts, DailyContactShift } from "./receivablesTypes";
import { isLocalContactCopy } from "./contactCopyMode";
import type { CollectionRequirement } from "./periodCommitment";
import { operationalReviewProgress } from "./operationalReview";

export type ClientPaymentToday = { amount: number; count: number };
export const COLLECTION_CONTACT_FILTER_LABELS = {
  morning: "Contacto por la mañana",
  afternoon: "Contacto por la tarde",
  night: "Contacto por la noche",
  pending: "Sin marcar Contactado",
  contactedPaid: "Contactado · pagó hoy",
  contactedUnpaidWithBalance: "Contactado · no pagó hoy · debe renta",
  contactedUnpaidWithoutBalance: "Contactado · no pagó hoy · renta al día"
} as const;
export type CollectionContactGroup = keyof typeof COLLECTION_CONTACT_FILTER_LABELS;
export type CollectionContactFilter = "all" | CollectionContactGroup;
export type CollectionContactGroups = Record<CollectionContactGroup, string[]>;
export type CollectionContactSummary = {
  morning: number;
  afternoon: number;
  night: number;
  pending: number;
  contactedPaid: number;
  contactedUnpaidWithBalance: number;
  contactedUnpaidWithoutBalance: number;
  contactedPaidAmount: number;
};

export function resolveDailyContactAttempts(record: CollectionStatusRecord | undefined, date: string, cloud: DailyContactCloudAttempts | undefined): DailyContactAttempts {
  const resolved = isLocalContactCopy() ? {} as DailyContactAttempts : { ...(record?.dailyContactAttemptsByDate?.[date] ?? {}) };
  for (const shift of ["morning", "afternoon", "night"] as const) {
    const attempt = cloud?.[shift];
    if (!attempt) continue;
    if (attempt.result === "contacted") resolved[shift] = { result: "contacted", updatedAt: attempt.updatedAt };
    else delete resolved[shift];
  }
  return resolved;
}

function unitKey(unit: string | undefined): string { return (unit ?? "").trim().replace(/[^a-z0-9]/gi, "").toUpperCase(); }

export function paymentsByReceivableClient(rows: ReceivableRow[], payments: Payment[]): Map<string, Payment[]> {
  const byId = new Map(rows.filter(row => row.hasActiveClient).map(row => [row.id, row]));
  const byUnit = new Map<string, ReceivableRow[]>();
  for (const row of byId.values()) {
    const key = unitKey(row.unitId);
    byUnit.set(key, [...(byUnit.get(key) ?? []), row]);
  }
  const result = new Map<string, Payment[]>();
  for (const payment of new Map(payments.map(payment => [payment.id, payment])).values()) {
    const direct = byId.get(payment.clientId);
    const row = direct ?? byUnit.get(unitKey(payment.clientUnit))?.find(candidate => paymentMatchesTargetIdentity(payment, {
      clientId: candidate.id, unitId: candidate.unitId, name: candidate.name, cedula: candidate.cedula
    }));
    if (!row) continue;
    const list = result.get(row.id) ?? [];
    list.push(payment);
    result.set(row.id, list);
  }
  return result;
}

export function paymentsTodayByClient(rows: ReceivableRow[], payments: Payment[], date: string): Map<string, ClientPaymentToday> {
  const totals = new Map<string, ClientPaymentToday>();
  for (const [id, clientPayments] of paymentsByReceivableClient(rows, payments)) {
    const valid = clientPayments.filter(payment => payment.dateApplied === date && payment.paymentMethod !== "Descuento" && Number.isFinite(payment.amountReceived) && payment.amountReceived > 0);
    if (valid.length) totals.set(id, { amount: valid.reduce((cents, payment) => cents + Math.round(payment.amountReceived * 100), 0) / 100, count: valid.length });
  }
  return totals;
}

export function collectionContactOverview(rows: ReceivableRow[], records: Record<string, CollectionStatusRecord>, cloud: Record<string, DailyContactCloudAttempts>, todayPayments: Map<string, ClientPaymentToday>, date: string, requirements?: ReadonlyMap<string, CollectionRequirement>): { summary: CollectionContactSummary; groups: CollectionContactGroups } {
  const summary: CollectionContactSummary = { morning: 0, afternoon: 0, night: 0, pending: 0, contactedPaid: 0, contactedUnpaidWithBalance: 0, contactedUnpaidWithoutBalance: 0, contactedPaidAmount: 0 };
  const groups: CollectionContactGroups = { morning: [], afternoon: [], night: [], pending: [], contactedPaid: [], contactedUnpaidWithBalance: [], contactedUnpaidWithoutBalance: [] };
  let paidCents = 0;
  const visited = new Set<string>();
  for (const row of rows) {
    const operational = (row.operationalStatus ?? "activo").trim().toLowerCase();
    if (visited.has(row.id)) continue;
    visited.add(row.id);
    const record = records[row.id];
    // The first round also owns operational reviews, including units without
    // a client. Only confirmed checks can remove them from that round.
    if (!hasActiveOperationalClient(row)) {
      if (!operationalReviewProgress(record, row.unitId, operational).complete) groups.morning.push(row.id);
      continue;
    }
    const requirement = requirements?.get(row.id);
    if (requirement?.status === "fulfilled" && !operationalReviewProgress(record, row.unitId, operational, date).complete) {
      groups.morning.push(row.id);
    }
    if (record?.status === "contacted") {
      const paid = todayPayments.get(row.id)?.amount ?? 0;
      if (paid > 0) { groups.contactedPaid.push(row.id); paidCents += Math.round(paid * 100); }
      else {
        // These two filters distinguish RENT debt only. Other charges, fines
        // and tickets remain visible in the unit but do not change this group.
        const hasBalance = !Number.isFinite(row.totalPending) || Math.round(Math.max(0, row.totalPending) * 100) > 0;
        groups[hasBalance ? "contactedUnpaidWithBalance" : "contactedUnpaidWithoutBalance"].push(row.id);
      }
      continue;
    }
    if (requirement && requirement.status !== "due") continue;
    groups.pending.push(row.id);
    // Keep the established contact queue: an already Contactado client is not
    // assigned again just because an individual shift checkbox is absent.
    if (hasActiveOperationalClient(row)) {
      const attempts = resolveDailyContactAttempts(record, date, cloud[row.id]);
      for (const shift of ["morning", "afternoon", "night"] as DailyContactShift[]) {
        if (attempts[shift]?.result !== "contacted") groups[shift].push(row.id);
      }
    }
  }
  summary.contactedPaidAmount = paidCents / 100;
  for (const group of Object.keys(groups) as CollectionContactGroup[]) summary[group] = groups[group].length;
  return { summary, groups };
}

export function collectionContactSummary(...args: Parameters<typeof collectionContactOverview>): CollectionContactSummary {
  return collectionContactOverview(...args).summary;
}
