import { isChargeDay, parseDateKey, toDateKey } from "../../billing";
import type { ReceivableRow } from "../../receivablesV21";
import type { Client, Payment } from "../../types";
import { paymentsByReceivableClient } from "./collectionContactSummary";

export type RentWeek = { start: string; end: string };
export type WeeklyRentSummary = RentWeek & {
  asOf: string; paid: number; target: number; remaining: number; paidInstallments: number; partialPayment: number;
  received: number; otherChargesPaid: number; savingsPaid: number;
  chargeDays: number; dailyRent: number; unclassifiedPayments: number;
};

export function currentRentWeek(today: string): RentWeek {
  const date = new Date(`${today}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  const start = date.toISOString().slice(0, 10);
  date.setUTCDate(date.getUTCDate() + 6);
  return { start, end: date.toISOString().slice(0, 10) };
}

export function weeklyRentByClient(rows: ReceivableRow[], clients: Client[], payments: Payment[], today: string): Map<string, WeeklyRentSummary> {
  const week = currentRentWeek(today);
  const byClient = new Map(clients.map(client => [client.id, client]));
  const indexed = paymentsByReceivableClient(rows, payments);
  const result = new Map<string, WeeklyRentSummary>();
  for (const row of rows) {
    if (row.plan !== "daily" || !row.hasActiveClient) continue;
    const client = byClient.get(row.id);
    const rental = client?.activeProvisionalRental?.status === "active" ? client.activeProvisionalRental : undefined;
    const firstCharge = rental?.startDate ?? client?.firstChargeDate;
    const billingClient = { ...client, frequency: "daily", installmentsPaid: client?.installmentsPaid ?? row.installmentsPaid, chargeFirstSunday: client?.chargeFirstSunday ?? row.chargeFirstSunday } as Client;
    let chargeDays = 0;
    for (const day = parseDateKey(week.start)!; toDateKey(day) <= today; day.setDate(day.getDate() + 1)) {
      const key = toDateKey(day);
      if (firstCharge && key < firstCharge) continue;
      if (rental || client?.firstSundayChargedAt?.slice(0, 10) === key || isChargeDay(billingClient, day)) chargeDays++;
    }
    let paidCents = 0, receivedCents = 0, otherChargesCents = 0, savingsCents = 0, unclassifiedPayments = 0;
    for (const payment of indexed.get(row.id) ?? []) {
      if (payment.dateApplied < week.start || payment.dateApplied > today || payment.paymentMethod === "Descuento" || !Number.isFinite(payment.amountReceived) || payment.amountReceived <= 0) continue;
      if (rental ? payment.paymentContext !== "provisional_rental" || payment.provisionalRentalId !== rental.id : payment.paymentContext === "provisional_rental") continue;
      receivedCents += Math.round(payment.amountReceived * 100);
      const recordedCharges = Array.isArray(payment.otherChargesApplied)
        ? payment.otherChargesApplied.reduce((sum, charge) => sum + (Number.isFinite(charge.amount) ? Math.round(Math.max(0, charge.amount) * 100) : 0), 0)
        : Number.isFinite(payment.otherChargesRetentionEvent?.appliedAmount) ? Math.round(Math.max(0, payment.otherChargesRetentionEvent!.appliedAmount) * 100) : 0;
      otherChargesCents += recordedCharges;
      savingsCents += Number.isFinite(payment.centavosAhorro) ? Math.round(Math.max(0, payment.centavosAhorro) * 100) : 0;
      if (!Number.isFinite(payment.appliedToRent)) { unclassifiedPayments++; continue; }
      paidCents += Math.round(Math.max(0, payment.appliedToRent) * 100);
    }
    const dailyCents = Number.isFinite(row.rentAmount) ? Math.max(0, Math.round(row.rentAmount * 100)) : 0;
    const targetCents = dailyCents * chargeDays;
    result.set(row.id, { ...week, asOf: today, paid: paidCents / 100, target: targetCents / 100, remaining: Math.max(0, targetCents - paidCents) / 100,
      received: receivedCents / 100, otherChargesPaid: otherChargesCents / 100, savingsPaid: savingsCents / 100,
      paidInstallments: dailyCents > 0 ? Math.floor(paidCents / dailyCents) : 0,
      partialPayment: dailyCents > 0 ? (paidCents % dailyCents) / 100 : 0,
      chargeDays, dailyRent: dailyCents / 100, unclassifiedPayments });
  }
  return result;
}
