import type { Client, LateFeeSettings, OtherChargesRetentionByClient, OtherChargesRetentionConfig, Payment } from "../../types";
import type { ReceivableRow } from "../../receivablesV21";
import { isLateFeeOtherCharge } from "../payments/paymentRules";
import { paymentsByReceivableClient } from "./collectionContactSummary";

export type CommitmentPeriod = { start: string; end: string; next: string | null };
export type CollectionRequirement = {
  status: "due" | "fulfilled" | "checking" | "review";
  reason: "rent" | "charges" | "covered" | "not_due" | "no_balance" | "no_schedule" | "verification";
  period?: CommitmentPeriod; amount: number; paid: number; remaining: number;
};
export type CommitmentRead = { clientId: string; from: string; to: string };
const key = (date: Date) => date.toISOString().slice(0, 10);
const day = (value: string) => new Date(value + "T12:00:00Z");
const shift = (value: string, days: number) => { const date = day(value); date.setUTCDate(date.getUTCDate() + days); return key(date); };
const validDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(day(value).getTime()) && key(day(value)) === value;
const cents = (value: number | undefined) => Number.isFinite(value) ? Math.max(0, Math.round(value! * 100)) : 0;
const weekdays = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
function scheduled(date: string, client: Client, config: OtherChargesRetentionConfig): boolean {
  const value = day(date), dateOfMonth = value.getUTCDate();
  if (config.cycle === "daily") return value.getUTCDay() !== 0;
  if (config.cycle === "weekly") return value.getUTCDay() === weekdays.indexOf(config.weeklyChargeDay ?? client.weeklyChargeDay ?? "monday");
  if (config.cycle === "biweekly") return dateOfMonth === 15 || dateOfMonth === (value.getUTCMonth() === 1 ? new Date(Date.UTC(value.getUTCFullYear(), 2, 0)).getUTCDate() : 30);
  if (config.cycle === "monthly") {
    // Include an end-of-month charge moved from Sunday into the next month.
    for (const offset of [-1, 0]) {
      const month = new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth() + offset, 1, 12));
      const last = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 0)).getUTCDate();
      const due = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), Math.min(client.monthlyChargeDay ?? 1, last), 12));
      if (due.getUTCDay() === 0) due.setUTCDate(due.getUTCDate() + 1);
      if (key(due) === date) return true;
    }
  }
  return false;
}
export function commitmentPeriod(client: Client, config: OtherChargesRetentionConfig, today: string): CommitmentPeriod | null {
  if (!validDate(today) || !["daily", "weekly", "biweekly", "monthly", "when_payment"].includes(config.cycle)) return null;
  if (config.cycle === "when_payment") return { start: today, end: today, next: null };
  let start: string | undefined, next: string | undefined;
  for (let distance = 0; distance <= 63 && !start; distance++) { const date = shift(today, -distance); if (scheduled(date, client, config)) start = date; }
  for (let distance = 1; distance <= 63 && !next; distance++) { const date = shift(today, distance); if (scheduled(date, client, config)) next = date; }
  return start && next ? { start, end: shift(next, -1), next } : null;
}
function regularBalance(row: ReceivableRow, client: Client | undefined, settings?: LateFeeSettings) {
  const lateFees = Math.min(cents(row.totalOtherCharges), (client?.otherCharges ?? []).filter(charge => isLateFeeOtherCharge(charge, settings)).reduce((sum, charge) => sum + cents(charge.amount), 0));
  return { regular: Math.max(0, cents(row.totalOtherCharges) - lateFees), otherDue: lateFees + cents(row.outstandingFineAmount) + cents(row.outstandingTicketAmount) };
}
export function extraCommitmentReads(rows: ReceivableRow[], clients: Client[], configs: OtherChargesRetentionByClient, today: string, baseFrom: string, settings?: LateFeeSettings): CommitmentRead[] {
  const byId = new Map(clients.map(client => [client.id, client]));
  return rows.flatMap(row => {
    const client = byId.get(row.id), config = configs[row.id];
    if (!row.hasActiveClient || cents(row.totalPending) > 0 || cents(row.totalOtherCharges) === 0 || !client || !config || cents(config.amount) === 0 || config.cycle === "when_payment") return [];
    const balances = regularBalance(row, client, settings);
    if (!balances.regular || balances.otherDue > 0) return [];
    const period = commitmentPeriod(client, config, today);
    return period && period.start < baseFrom ? [{ clientId: row.id, from: period.start, to: shift(baseFrom, -1) }] : [];
  });
}
export function collectionRequirements(rows: ReceivableRow[], clients: Client[], configs: OtherChargesRetentionByClient, payments: Payment[], today: string,
  ready: (clientId: string) => boolean = () => true, settings?: LateFeeSettings): Map<string, CollectionRequirement> {
  const byId = new Map(clients.map(client => [client.id, client]));
  const indexed = paymentsByReceivableClient(rows, payments);
  const result = new Map<string, CollectionRequirement>();
  for (const row of rows) {
    if (!Number.isFinite(row.totalPending) || !Number.isFinite(row.totalOtherCharges)) {
      result.set(row.id, { status: "review", reason: "verification", amount: 0, paid: 0, remaining: 0 }); continue;
    }
    const client = byId.get(row.id), config = configs[row.id];
    const { regular, otherDue } = regularBalance(row, client, settings);
    const rent = cents(row.totalPending);
    if (rent + regular + otherDue === 0) { result.set(row.id, { status: "fulfilled", reason: "no_balance", amount: 0, paid: 0, remaining: 0 }); continue; }
    if (rent > 0 || otherDue > 0) { result.set(row.id, { status: "due", reason: rent > 0 ? "rent" : "charges", amount: (rent + otherDue) / 100, paid: 0, remaining: (rent + otherDue) / 100 }); continue; }
    const period = client && config && cents(config.amount) > 0 ? commitmentPeriod(client, config, today) : null;
    if (!client || !config || !period) { result.set(row.id, { status: "due", reason: "no_schedule", amount: regular / 100, paid: 0, remaining: regular / 100 }); continue; }
    if (config.cycle === "when_payment") { result.set(row.id, { status: "fulfilled", reason: "not_due", period, amount: 0, paid: 0, remaining: 0 }); continue; }
    const charges = (client.otherCharges ?? []).filter(charge => cents(charge.amount) > 0 && !isLateFeeOtherCharge(charge, settings));
    const dates = charges.map(charge => charge.createdAt?.slice(0, 10) ?? "");
    if (dates.length && dates.every(date => validDate(date)) && dates.every(date => date > period.start)) {
      result.set(row.id, { status: "fulfilled", reason: "not_due", period, amount: 0, paid: 0, remaining: 0 }); continue;
    }
    if (!ready(row.id)) { result.set(row.id, { status: "checking", reason: "verification", period, amount: cents(config.amount) / 100, paid: 0, remaining: 0 }); continue; }
    let paid = 0, unclassified = false;
    for (const payment of indexed.get(row.id) ?? []) {
      if (payment.dateApplied < period.start || payment.dateApplied > today || payment.paymentMethod === "Descuento" || payment.paymentContext === "provisional_rental" || cents(payment.amountReceived) === 0) continue;
      if (Array.isArray(payment.otherChargesApplied)) paid += payment.otherChargesApplied.filter(charge => !isLateFeeOtherCharge(charge, settings)).reduce((sum, charge) => sum + cents(charge.amount), 0);
      else if (Number.isFinite(payment.otherChargesRetentionEvent?.appliedAmount)) paid += cents(payment.otherChargesRetentionEvent!.appliedAmount);
      else {
        const known = cents(payment.appliedToRent) + cents(payment.centavosAhorro)
          + (payment.finesApplied ?? []).reduce((sum, charge) => sum + cents(charge.amount), 0)
          + (payment.ticketsApplied ?? []).reduce((sum, charge) => sum + cents(charge.amount), 0);
        if (!Number.isFinite(payment.appliedToRent) || known !== cents(payment.amountReceived)) unclassified = true;
      }
    }
    // The stored balance is AFTER payment; do not waive a small remaining balance twice.
    const amount = Math.min(cents(config.amount), regular + paid), remaining = Math.max(0, amount - paid);
    result.set(row.id, { status: remaining === 0 ? "fulfilled" : unclassified ? "review" : "due", reason: remaining === 0 ? "covered" : unclassified ? "verification" : "charges", period,
      amount: amount / 100, paid: paid / 100, remaining: remaining / 100 });
  }
  return result;
}
