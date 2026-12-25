import { findNextChargeDay, isChargeDay, parseDateKey, startOfDay, toDateKey } from "../../billing";
import { sortOtherChargesOldestFirst } from "../../otherCharges";
import { normalizeOtherChargesWeeklyDay, OTHER_CHARGES_WEEKDAYS, OTHER_CHARGES_WEEKDAY_LABEL } from "../../otherChargesRetention";
import type {
  BillingFrequency,
  Client,
  ClientFine,
  ClientTicket,
  LateFeeSettings,
  OtherCharge,
  OtherChargesRetentionCheckpoint,
  OtherChargesRetentionByClient,
  OtherChargesRetentionConfig,
  OtherChargesRetentionCycle,
  OtherChargesRetentionWeeklyDay,
  OtherChargesRetentionEvent,
  Payment
} from "../../types";
import type {
  CollectionStatus,
  CollectionStatusRecord,
  ManualPaymentAllocation
} from "./paymentTypes";

export function getNextDateKey(dateKey: string): string {
  const parsed = parseDateKey(dateKey);
  if (!parsed) return dateKey;
  const next = new Date(parsed);
  next.setDate(next.getDate() + 1);
  return toDateKey(next);
}

export function buildTemporaryCardFolio(dateKey: string): string {
  const compactDate = dateKey.replace(/-/g, "");
  const token = String(Date.now()).slice(-6);
  return `TMP-${compactDate}-${token}`;
}


export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function getInstallmentsFromAdvance(payment: Pick<Payment, "installmentsFromAdvance" | "advanceApplied" | "rentAmount">): number {
  if (typeof payment.installmentsFromAdvance === "number" && Number.isInteger(payment.installmentsFromAdvance) && payment.installmentsFromAdvance >= 0) {
    return payment.installmentsFromAdvance;
  }
  if (payment.rentAmount > 0 && (payment.advanceApplied ?? 0) > 0) {
    return Math.floor((payment.advanceApplied ?? 0) / payment.rentAmount);
  }
  return 0;
}

export function getInstallmentsTotalInPayment(payment: Pick<Payment, "installmentsTotalInPayment" | "installmentsFromDebt" | "installmentsDeducted" | "installmentsFromAdvance" | "advanceApplied" | "rentAmount">): number {
  if (typeof payment.installmentsTotalInPayment === "number" && Number.isInteger(payment.installmentsTotalInPayment) && payment.installmentsTotalInPayment >= 0) {
    return payment.installmentsTotalInPayment;
  }
  const fromDebt = typeof payment.installmentsFromDebt === "number"
    ? payment.installmentsFromDebt
    : Math.max(0, payment.installmentsDeducted ?? 0);
  return Math.max(0, fromDebt + getInstallmentsFromAdvance(payment));
}

export function computeCoveredInstallmentsFromAdvance(advanceBefore: number, advanceAfter: number, rentAmount: number): number {
  const normalizedRent = roundMoney(Math.max(0, rentAmount));
  if (!Number.isFinite(normalizedRent) || normalizedRent <= 0) return 0;
  const coveredBefore = Math.floor(roundMoney(Math.max(0, advanceBefore)) / normalizedRent);
  const coveredAfter = Math.floor(roundMoney(Math.max(0, advanceAfter)) / normalizedRent);
  return Math.max(0, coveredAfter - coveredBefore);
}

export function getAdvanceLetterLabel(client: Client, advanceAdded: number): string | null {
  const normalizedAdvanceAdded = roundMoney(Math.max(0, advanceAdded));
  if (normalizedAdvanceAdded <= 0) return null;
  const rentAmount = roundMoney(client.rentAmount);
  if (!Number.isFinite(rentAmount) || rentAmount <= 0) return null;

  const currentAdvance = roundMoney(Math.max(0, client.advanceBalance ?? 0));
  const resultingAdvance = roundMoney(currentAdvance + normalizedAdvanceAdded);
  const coveredBefore = Math.floor(currentAdvance / rentAmount);
  const coveredAfter = Math.floor(resultingAdvance / rentAmount);
  const installmentsPaid = Math.max(0, client.installmentsPaid ?? 0);
  const startLetter = installmentsPaid + coveredBefore + 1;
  const endLetter = installmentsPaid + coveredAfter;

  if (endLetter >= startLetter) {
    return startLetter === endLetter
      ? `Letra ${startLetter}`
      : `Letras ${startLetter}-${endLetter}`;
  }

  const partialCovered = roundMoney(resultingAdvance - coveredBefore * rentAmount);
  const percentage = Math.max(0, Math.min(100, Math.round((partialCovered / rentAmount) * 100)));
  return `Letra ${startLetter} (${percentage}% cubierta)`;
}

export function toInputMoney(value: number): string {
  const normalized = roundMoney(value);
  return Number.isInteger(normalized) ? String(normalized) : normalized.toFixed(2);
}

export function getMonthEndDate(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth() + 1, 0);
}

export function computeRequiredWholeAmountToReachDate(client: Client, fromDate: Date, targetDate: Date): { requiredWholeAmount: number; resultingNextDate: Date | null } {
  const normalizedFrom = startOfDay(fromDate);
  const normalizedTarget = startOfDay(targetDate);
  const targetKey = toDateKey(normalizedTarget);
  const rent = roundMoney(client.rentAmount);

  let simulatedAdvance = roundMoney(client.advanceBalance ?? 0);
  let requiredWholeAmount = 0;

  for (let i = 0; i < 4000; i += 1) {
    const simulatedClient: Client = { ...client, advanceBalance: simulatedAdvance };
    const nextChargeDate = findNextChargeDay(simulatedClient, normalizedFrom);
    if (!nextChargeDate) return { requiredWholeAmount: roundMoney(requiredWholeAmount), resultingNextDate: null };
    if (toDateKey(nextChargeDate) >= targetKey) {
      return { requiredWholeAmount: roundMoney(requiredWholeAmount), resultingNextDate: nextChargeDate };
    }
    if (!Number.isFinite(rent) || rent <= 0) {
      return { requiredWholeAmount: roundMoney(requiredWholeAmount), resultingNextDate: nextChargeDate };
    }
    simulatedAdvance = roundMoney(simulatedAdvance + rent);
    requiredWholeAmount = roundMoney(requiredWholeAmount + rent);
  }

  const fallbackClient: Client = { ...client, advanceBalance: simulatedAdvance };
  return { requiredWholeAmount: roundMoney(requiredWholeAmount), resultingNextDate: findNextChargeDay(fallbackClient, normalizedFrom) };
}

export function splitWholeAndCents(amount: number): { wholePart: number; centsPart: number } {
  const normalized = roundMoney(Math.max(0, amount));
  const wholePart = Math.floor(normalized + Number.EPSILON);
  const centsPart = roundMoney(normalized - wholePart);
  return { wholePart, centsPart };
}


export function resolveCollectionStatusForClosure(
  row: { id: string; state: string; lastPaymentDate: string | null },
  statusesByClient: Record<string, CollectionStatusRecord>,
  closureDate: string
): { status: CollectionStatus; comment: string; autoApplied: boolean } {
  const manual = statusesByClient[row.id];
  const paidToday = row.lastPaymentDate === closureDate;
  const autoPaid = row.state === "alDia" || paidToday;
  if (manual?.status) {
    return {
      status: manual.status,
      comment: manual.status === "call_later" ? (manual.comment ?? "").slice(0, 5) : "",
      autoApplied: false
    };
  }
  if (autoPaid) {
    return { status: "paid", comment: "", autoApplied: true };
  }
  return { status: "reminder", comment: "", autoApplied: true };
}


export const DEFAULT_OTHER_CHARGES_RETENTION = 5;

export function getConfiguredOtherChargesRetentionConfig(
  client: Client,
  retentionByClient: OtherChargesRetentionByClient
): OtherChargesRetentionConfig {
  const configured = retentionByClient[client.id];
  const amount = Number.isFinite(configured?.amount) ? roundMoney(Math.max(0, configured.amount)) : DEFAULT_OTHER_CHARGES_RETENTION;
  const cycle = configured?.cycle ?? client.frequency;
  const weeklyChargeDay = normalizeOtherChargesWeeklyDay(configured?.weeklyChargeDay)
    ?? client.weeklyChargeDay ?? "monday";
  return { amount, cycle, weeklyChargeDay };
}

export function getRetentionCycleLabel(cycle: OtherChargesRetentionCycle, weeklyChargeDay?: OtherChargesRetentionWeeklyDay): string {
  if (cycle === "daily") return "Diario";
  if (cycle === "weekly") return weeklyChargeDay ? `Semanal (${OTHER_CHARGES_WEEKDAY_LABEL[weeklyChargeDay]})` : "Semanal";
  if (cycle === "biweekly") return "Quincenal";
  if (cycle === "monthly") return "Mensual";
  return "Cuando paga";
}

export function getLastPaymentDateKey(clientId: string, payments: Payment[], beforeOrOnDateKey: string): string | null {
  const last = payments
    .filter((payment) => payment.clientId === clientId && payment.dateApplied <= beforeOrOnDateKey)
    .sort((a, b) => b.dateApplied.localeCompare(a.dateApplied))[0];
  return last?.dateApplied ?? null;
}

function isLegacyOtherChargesRetentionPayment(payment: Payment): boolean {
  return (payment.otherChargesApplied ?? []).some((charge) => !isLateFeeOtherCharge(charge));
}

type OtherChargesRetentionReference = {
  paymentId: string;
  dateApplied: string;
  createdAt: string;
  retentionEvent?: OtherChargesRetentionEvent;
};

function compareRetentionReferencesDesc(left: OtherChargesRetentionReference, right: OtherChargesRetentionReference): number {
  const dateComparison = right.dateApplied.localeCompare(left.dateApplied);
  if (dateComparison !== 0) return dateComparison;
  const createdComparison = right.createdAt.localeCompare(left.createdAt);
  if (createdComparison !== 0) return createdComparison;
  return right.paymentId.localeCompare(left.paymentId);
}

function getLastOtherChargesRetentionPayment(
  clientId: string,
  payments: Payment[],
  beforeOrOnDateKey: string,
  persistedCheckpoint?: OtherChargesRetentionCheckpoint
): OtherChargesRetentionReference | null {
  const localReference = payments
    .filter((payment) => payment.clientId === clientId && payment.dateApplied <= beforeOrOnDateKey)
    .filter((payment) => !!payment.otherChargesRetentionEvent || isLegacyOtherChargesRetentionPayment(payment))
    .map((payment) => ({
      paymentId: payment.id,
      dateApplied: payment.dateApplied,
      createdAt: payment.createdAt,
      retentionEvent: payment.otherChargesRetentionEvent
    }))
    .sort(compareRetentionReferencesDesc)[0] ?? null;
  const cloudReference = persistedCheckpoint?.clientId === clientId && persistedCheckpoint.dateApplied <= beforeOrOnDateKey
    ? {
        paymentId: persistedCheckpoint.paymentId,
        dateApplied: persistedCheckpoint.dateApplied,
        createdAt: persistedCheckpoint.createdAt,
        retentionEvent: persistedCheckpoint.retentionEvent
      }
    : null;
  if (!localReference) return cloudReference;
  if (!cloudReference) return localReference;
  return compareRetentionReferencesDesc(localReference, cloudReference) <= 0 ? localReference : cloudReference;
}

export function getLastOtherChargesRetentionDateKey(
  clientId: string,
  payments: Payment[],
  beforeOrOnDateKey: string,
  persistedCheckpoint?: OtherChargesRetentionCheckpoint
): string | null {
  return getLastOtherChargesRetentionPayment(clientId, payments, beforeOrOnDateKey, persistedCheckpoint)?.dateApplied ?? null;
}

function getFirstPendingOtherChargeDateKey(client: Client, beforeOrOnDateKey: string): string | null {
  const dates = (client.otherCharges ?? [])
    .map((charge) => charge.createdAt?.slice(0, 10) ?? "")
    .filter((dateKey) => !!parseDateKey(dateKey) && dateKey <= beforeOrOnDateKey)
    .sort((left, right) => left.localeCompare(right));
  return dates[0] ?? null;
}

export function getRetentionCycleClient(client: Client, cycle: OtherChargesRetentionCycle): Client {
  if (cycle === "when_payment") return client;
  const base: Client = { ...client, frequency: cycle as BillingFrequency };
  if (cycle === "daily") {
    // Daily retention excludes Sunday by default.
    return { ...base, chargeFirstSunday: false };
  }
  if (cycle === "weekly") {
    return { ...base, weeklyChargeDay: client.weeklyChargeDay ?? "monday" };
  }
  if (cycle === "monthly") {
    return { ...base, monthlyChargeDay: client.monthlyChargeDay ?? 1 };
  }
  return base;
}

export function countRetentionEventsInRange(
  client: Client,
  cycle: OtherChargesRetentionCycle,
  fromExclusive: Date,
  toInclusive: Date,
  weeklyChargeDay?: OtherChargesRetentionWeeklyDay
): number {
  if (cycle === "when_payment") return 1;
  const normalizedFrom = startOfDay(fromExclusive);
  const normalizedTo = startOfDay(toInclusive);
  if (normalizedTo < normalizedFrom) return 0;
  let cursor = new Date(normalizedFrom);
  cursor.setDate(cursor.getDate() + 1);
  let events = 0;
  const cycleClient = getRetentionCycleClient(client, cycle);
  const day = normalizeOtherChargesWeeklyDay(weeklyChargeDay) ?? client.weeklyChargeDay ?? "monday";
  const weeklyDayNumber = (OTHER_CHARGES_WEEKDAYS.indexOf(day) + 1) % 7;
  for (let i = 0; i < 4000 && cursor <= normalizedTo; i += 1) {
    if (cycle === "daily") {
      if (cursor.getDay() !== 0) events += 1;
    } else if (cycle === "weekly") {
      if (cursor.getDay() === weeklyDayNumber) events += 1;
    } else if (isChargeDay(cycleClient, cursor)) {
      events += 1;
    }
    cursor.setDate(cursor.getDate() + 1);
  }
  return events;
}

export function computeConfiguredRetentionForPayment(
  client: Client,
  retentionByClient: OtherChargesRetentionByClient,
  payments: Payment[],
  paymentDateKey: string,
  persistedCheckpoint?: OtherChargesRetentionCheckpoint
): number {
  return computeConfiguredRetentionCalculation(client, retentionByClient, payments, paymentDateKey, persistedCheckpoint).amount;
}

export type ConfiguredRetentionCalculation = {
  amount: number;
  cyclesElapsed: number;
  checkpointDateKey: string | null;
  checkpointPaymentId?: string;
};

export function computeConfiguredRetentionCalculation(
  client: Client,
  retentionByClient: OtherChargesRetentionByClient,
  payments: Payment[],
  paymentDateKey: string,
  persistedCheckpoint?: OtherChargesRetentionCheckpoint
): ConfiguredRetentionCalculation {
  const config = getConfiguredOtherChargesRetentionConfig(client, retentionByClient);
  if (config.amount <= 0) return { amount: 0, cyclesElapsed: 0, checkpointDateKey: null };
  if (config.cycle === "when_payment") return { amount: config.amount, cyclesElapsed: 1, checkpointDateKey: null };
  const paymentDate = parseDateKey(paymentDateKey) ?? startOfDay(new Date());
  const checkpointPayment = getLastOtherChargesRetentionPayment(client.id, payments, paymentDateKey, persistedCheckpoint);
  const checkpointDateKey = checkpointPayment?.dateApplied ?? null;
  const firstChargeDateKey = getFirstPendingOtherChargeDateKey(client, paymentDateKey);
  const anchorDateKey = checkpointDateKey && firstChargeDateKey
    ? (checkpointDateKey > firstChargeDateKey ? checkpointDateKey : firstChargeDateKey)
    : checkpointDateKey ?? firstChargeDateKey;
  if (!anchorDateKey) return { amount: config.amount, cyclesElapsed: 1, checkpointDateKey: null };
  const anchorDate = parseDateKey(anchorDateKey);
  if (!anchorDate) return { amount: config.amount, cyclesElapsed: 1, checkpointDateKey };
  const hasConfiguredWeeklyDay = config.cycle === "weekly"
    && !!normalizeOtherChargesWeeklyDay(retentionByClient[client.id]?.weeklyChargeDay);
  // A new charge starts on its first selected weekday, including its creation day.
  if (hasConfiguredWeeklyDay && firstChargeDateKey === anchorDateKey
    && (!checkpointDateKey || checkpointDateKey < firstChargeDateKey)) {
    anchorDate.setDate(anchorDate.getDate() - 1);
  }
  const countedEvents = countRetentionEventsInRange(client, config.cycle, anchorDate, paymentDate, config.weeklyChargeDay);
  const cyclesElapsed = checkpointDateKey || hasConfiguredWeeklyDay ? countedEvents : Math.max(1, countedEvents);
  const previousUnpaidRetention = checkpointPayment?.retentionEvent?.mode === "automatic"
    ? roundMoney(Math.max(0,
      checkpointPayment.retentionEvent.calculatedAmount - checkpointPayment.retentionEvent.appliedAmount
    ))
    : 0;
  return {
    amount: roundMoney(config.amount * cyclesElapsed + previousUnpaidRetention),
    cyclesElapsed,
    checkpointDateKey,
    checkpointPaymentId: checkpointPayment?.paymentId
  };
}

export function shouldForceRetentionToOtherCharges(
  client: Client,
  retentionByClient: OtherChargesRetentionByClient,
  payments: Payment[],
  paymentDateKey: string,
  persistedCheckpoint?: OtherChargesRetentionCheckpoint
): boolean {
  const hasPendingOtherCharges = (client.otherCharges ?? []).some((charge) => roundMoney(charge.amount) > 0);
  if (!hasPendingOtherCharges) return false;
  return computeConfiguredRetentionForPayment(client, retentionByClient, payments, paymentDateKey, persistedCheckpoint) > 0;
}

export function getOtherChargeKey(charge: Pick<OtherCharge, "id" | "label">, fallbackIndex = 0): string {
  if (charge.id && charge.id.trim()) return `id:${charge.id.trim()}`;
  return `legacy:${charge.label.trim().toUpperCase()}:${fallbackIndex}`;
}

export function distributeAcrossOtherCharges(configured: OtherCharge[] | undefined, amount: number): OtherCharge[] {
  let remaining = roundMoney(Math.max(0, amount));
  const applied: OtherCharge[] = [];
  for (const charge of sortOtherChargesOldestFirst(configured)) {
    if (remaining <= 0) break;
    const pendingForCharge = roundMoney(Math.max(0, charge.amount));
    if (pendingForCharge <= 0) continue;
    const appliedAmount = roundMoney(Math.min(pendingForCharge, remaining));
    if (appliedAmount <= 0) continue;
    applied.push({ id: charge.id, label: charge.label, amount: appliedAmount, createdAt: charge.createdAt });
    remaining = roundMoney(Math.max(0, remaining - appliedAmount));
  }
  return applied;
}

function normalizeLateFeeText(value: string): string {
  return value.trim().toUpperCase();
}

export function isLateFeeListClient(client: Client, lateFeeSettings?: LateFeeSettings): boolean {
  if (!lateFeeSettings?.selectedUnits?.length) return false;
  const unit = normalizeLateFeeText(client.unitId);
  return lateFeeSettings.selectedUnits.some((selectedUnit) => normalizeLateFeeText(selectedUnit) === unit);
}

export function isLateFeeOtherCharge(charge: Pick<OtherCharge, "label">, lateFeeSettings?: LateFeeSettings): boolean {
  const label = normalizeLateFeeText(charge.label);
  const configuredLabel = normalizeLateFeeText(lateFeeSettings?.chargeLabel ?? "");
  if (configuredLabel && label === configuredLabel) return true;
  return label.includes("RECARGO") && (label.includes("MORA") || label.includes("TARDANZA"));
}

export function distributeAcrossLateFeeCharges(client: Client, amount: number, lateFeeSettings?: LateFeeSettings): OtherCharge[] {
  if (!isLateFeeListClient(client, lateFeeSettings)) return [];
  const lateFeeCharges = (client.otherCharges ?? []).filter((charge) => isLateFeeOtherCharge(charge, lateFeeSettings));
  return distributeAcrossOtherCharges(lateFeeCharges, amount);
}

function getFinePendingAmount(fine: ClientFine): number {
  return roundMoney(Math.max(0, fine.amount - Math.max(0, fine.amountPaid ?? 0)));
}

export function getPendingFines(client: Client): ClientFine[] {
  return (client.fines ?? [])
    .filter((fine) => fine.status !== "paid" && getFinePendingAmount(fine) > 0)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function getPendingFinesTotal(client: Client): number {
  return roundMoney(getPendingFines(client).reduce((sum, fine) => sum + getFinePendingAmount(fine), 0));
}

export function distributeAcrossFines(client: Client, amount: number): OtherCharge[] {
  let remaining = roundMoney(Math.max(0, amount));
  const applied: OtherCharge[] = [];
  for (const fine of getPendingFines(client)) {
    if (remaining <= 0) break;
    const pendingForFine = getFinePendingAmount(fine);
    if (pendingForFine <= 0) continue;
    const appliedAmount = roundMoney(Math.min(pendingForFine, remaining));
    applied.push({ id: fine.id, label: fine.label, amount: appliedAmount });
    remaining = roundMoney(Math.max(0, remaining - appliedAmount));
  }
  return applied;
}

export function computeFinesDueAfter(configured: ClientFine[] | undefined, applied: OtherCharge[] | undefined): OtherCharge[] | undefined {
  if (!configured || configured.length === 0) return undefined;
  const appliedById = new Map<string, number>();
  for (const charge of applied ?? []) {
    if (!charge.id) continue;
    appliedById.set(charge.id, roundMoney((appliedById.get(charge.id) ?? 0) + charge.amount));
  }
  const due = configured
    .map((fine) => {
      const pending = getFinePendingAmount(fine);
      const paidNow = roundMoney(Math.max(0, appliedById.get(fine.id) ?? 0));
      return {
        id: fine.id,
        label: fine.label,
        amount: roundMoney(Math.max(0, pending - paidNow))
      };
    })
    .filter((fine) => fine.amount > 0);
  return due.length > 0 ? due : undefined;
}

export function applyFinePayments(configured: ClientFine[] | undefined, applied: OtherCharge[] | undefined, paidAt: string): ClientFine[] {
  if (!configured || configured.length === 0) return [];
  const appliedById = new Map<string, number>();
  for (const charge of applied ?? []) {
    if (!charge.id) continue;
    appliedById.set(charge.id, roundMoney((appliedById.get(charge.id) ?? 0) + charge.amount));
  }
  return configured.map((fine) => {
    const amountPaid = roundMoney(Math.max(0, fine.amountPaid ?? 0) + Math.max(0, appliedById.get(fine.id) ?? 0));
    const cappedPaid = roundMoney(Math.min(fine.amount, amountPaid));
    const pending = roundMoney(Math.max(0, fine.amount - cappedPaid));
    const status = pending <= 0 ? "paid" : cappedPaid > 0 ? "partial" : fine.status;
    return {
      ...fine,
      amountPaid: cappedPaid,
      status,
      paidAt: status === "paid" ? (fine.paidAt ?? paidAt) : fine.paidAt
    };
  });
}

export function restoreFinesAfterDelete(current: ClientFine[] | undefined, applied: OtherCharge[] | undefined): ClientFine[] {
  if (!current || current.length === 0 || !applied || applied.length === 0) return current ?? [];
  const appliedById = new Map<string, number>();
  for (const charge of applied) {
    if (!charge.id) continue;
    appliedById.set(charge.id, roundMoney((appliedById.get(charge.id) ?? 0) + charge.amount));
  }
  return current.map((fine) => {
    const restoredAmount = roundMoney(Math.max(0, appliedById.get(fine.id) ?? 0));
    if (restoredAmount <= 0) return fine;
    const amountPaid = roundMoney(Math.max(0, (fine.amountPaid ?? 0) - restoredAmount));
    const pending = roundMoney(Math.max(0, fine.amount - amountPaid));
    return {
      ...fine,
      amountPaid,
      status: pending <= 0 ? "paid" : amountPaid > 0 ? "partial" : "pending",
      paidAt: pending <= 0 ? fine.paidAt : undefined
    };
  });
}

function getTicketPendingAmount(ticket: ClientTicket): number {
  return roundMoney(Math.max(0, ticket.amount - Math.max(0, ticket.amountPaid ?? 0)));
}

export function getPendingTickets(client: Client): ClientTicket[] {
  return (client.tickets ?? [])
    .filter((ticket) => ticket.status !== "paid" && getTicketPendingAmount(ticket) > 0)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function getPendingTicketsTotal(client: Client): number {
  return roundMoney(getPendingTickets(client).reduce((sum, ticket) => sum + getTicketPendingAmount(ticket), 0));
}

export function distributeAcrossTickets(client: Client, amount: number): OtherCharge[] {
  let remaining = roundMoney(Math.max(0, amount));
  const applied: OtherCharge[] = [];
  for (const ticket of getPendingTickets(client)) {
    if (remaining <= 0) break;
    const pendingForTicket = getTicketPendingAmount(ticket);
    if (pendingForTicket <= 0) continue;
    const appliedAmount = roundMoney(Math.min(pendingForTicket, remaining));
    applied.push({ id: ticket.id, label: `BOLETA ${ticket.ticketNumber}`, amount: appliedAmount });
    remaining = roundMoney(Math.max(0, remaining - appliedAmount));
  }
  return applied;
}

export function computeTicketsDueAfter(configured: ClientTicket[] | undefined, applied: OtherCharge[] | undefined): OtherCharge[] | undefined {
  if (!configured || configured.length === 0) return undefined;
  const appliedById = new Map<string, number>();
  for (const charge of applied ?? []) {
    if (!charge.id) continue;
    appliedById.set(charge.id, roundMoney((appliedById.get(charge.id) ?? 0) + charge.amount));
  }
  const due = configured
    .map((ticket) => {
      const pending = getTicketPendingAmount(ticket);
      const paidNow = roundMoney(Math.max(0, appliedById.get(ticket.id) ?? 0));
      return {
        id: ticket.id,
        label: `BOLETA ${ticket.ticketNumber}`,
        amount: roundMoney(Math.max(0, pending - paidNow))
      };
    })
    .filter((ticket) => ticket.amount > 0);
  return due.length > 0 ? due : undefined;
}

export function applyTicketPayments(configured: ClientTicket[] | undefined, applied: OtherCharge[] | undefined, paidAt: string): ClientTicket[] {
  if (!configured || configured.length === 0) return [];
  const appliedById = new Map<string, number>();
  for (const charge of applied ?? []) {
    if (!charge.id) continue;
    appliedById.set(charge.id, roundMoney((appliedById.get(charge.id) ?? 0) + charge.amount));
  }
  return configured.map((ticket) => {
    const amountPaid = roundMoney(Math.max(0, ticket.amountPaid ?? 0) + Math.max(0, appliedById.get(ticket.id) ?? 0));
    const cappedPaid = roundMoney(Math.min(ticket.amount, amountPaid));
    const pending = roundMoney(Math.max(0, ticket.amount - cappedPaid));
    const status = pending <= 0 ? "paid" : cappedPaid > 0 ? "partial" : ticket.status;
    return {
      ...ticket,
      amountPaid: cappedPaid,
      status,
      paidAt: status === "paid" ? (ticket.paidAt ?? paidAt) : ticket.paidAt
    };
  });
}

export function restoreTicketsAfterDelete(current: ClientTicket[] | undefined, applied: OtherCharge[] | undefined): ClientTicket[] {
  if (!current || current.length === 0 || !applied || applied.length === 0) return current ?? [];
  const appliedById = new Map<string, number>();
  for (const charge of applied) {
    if (!charge.id) continue;
    appliedById.set(charge.id, roundMoney((appliedById.get(charge.id) ?? 0) + charge.amount));
  }
  return current.map((ticket) => {
    const restoredAmount = roundMoney(Math.max(0, appliedById.get(ticket.id) ?? 0));
    if (restoredAmount <= 0) return ticket;
    const amountPaid = roundMoney(Math.max(0, (ticket.amountPaid ?? 0) - restoredAmount));
    const pending = roundMoney(Math.max(0, ticket.amount - amountPaid));
    return {
      ...ticket,
      amountPaid,
      status: pending <= 0 ? "paid" : amountPaid > 0 ? "partial" : "pending",
      paidAt: pending <= 0 ? ticket.paidAt : undefined
    };
  });
}

export function computeAppliedOtherCharges(
  configured: OtherCharge[] | undefined,
  manualInput: Record<string, string>,
  maxAvailable: number
): { otherChargesApplied: OtherCharge[]; totalOtherCharges: number } {
  let remaining = roundMoney(Math.max(0, maxAvailable));
  const otherChargesApplied = sortOtherChargesOldestFirst(configured)
    .map((charge, index) => {
      const key = getOtherChargeKey(charge, index);
      const inputVal = parseFloat(manualInput[key] ?? "");
      const desired = roundMoney(Number.isFinite(inputVal) ? Math.max(0, inputVal) : 0);
      const appliedAmount = roundMoney(Math.min(desired, Math.max(0, remaining)));
      remaining = roundMoney(Math.max(0, remaining - appliedAmount));
      return { id: charge.id, label: charge.label, amount: appliedAmount, createdAt: charge.createdAt };
    })
    .filter((c) => c.amount > 0);
  const totalOtherCharges = roundMoney(otherChargesApplied.reduce((sum, charge) => sum + charge.amount, 0));
  return { otherChargesApplied, totalOtherCharges };
}

export function computeEffectiveOtherChargesAllocation(
  client: Client,
  manualInput: Record<string, string>,
  wholePart: number,
  retentionByClient: OtherChargesRetentionByClient,
  payments: Payment[],
  paymentDateKey: string,
  allowManualOverrideForForcedRule = false,
  persistedCheckpoint?: OtherChargesRetentionCheckpoint
): { otherChargesApplied: OtherCharge[]; totalOtherCharges: number; forcedRuleApplied: boolean; retentionEvent?: OtherChargesRetentionEvent } {
  const config = getConfiguredOtherChargesRetentionConfig(client, retentionByClient);
  if (!shouldForceRetentionToOtherCharges(client, retentionByClient, payments, paymentDateKey, persistedCheckpoint) || allowManualOverrideForForcedRule) {
    const manual = computeAppliedOtherCharges(client.otherCharges, manualInput, wholePart);
    const isManualCheckpoint = allowManualOverrideForForcedRule || Object.keys(manualInput).length > 0;
    return {
      otherChargesApplied: manual.otherChargesApplied,
      totalOtherCharges: manual.totalOtherCharges,
      forcedRuleApplied: false,
      retentionEvent: isManualCheckpoint ? {
        mode: "manual",
        cycle: config.cycle,
        baseAmount: config.amount,
        cyclesElapsed: 0,
        calculatedAmount: manual.totalOtherCharges,
        appliedAmount: manual.totalOtherCharges
      } : undefined
    };
  }

  const pendingOtherCharges = roundMoney(
    (client.otherCharges ?? []).reduce((sum, charge) => sum + roundMoney(Math.max(0, charge.amount)), 0)
  );
  const calculation = computeConfiguredRetentionCalculation(client, retentionByClient, payments, paymentDateKey, persistedCheckpoint);
  const configuredRetention = calculation.amount;
  const collectibleRetention = roundMoney(Math.min(configuredRetention, pendingOtherCharges));
  const forcedAmount = roundMoney(Math.min(collectibleRetention, Math.max(0, wholePart)));
  const otherChargesApplied = distributeAcrossOtherCharges(client.otherCharges, forcedAmount);
  const totalOtherCharges = roundMoney(otherChargesApplied.reduce((sum, charge) => sum + charge.amount, 0));
  return {
    otherChargesApplied,
    totalOtherCharges,
    forcedRuleApplied: totalOtherCharges > 0,
    retentionEvent: totalOtherCharges > 0 ? {
      mode: "automatic",
      cycle: config.cycle,
      baseAmount: config.amount,
      cyclesElapsed: calculation.cyclesElapsed,
      calculatedAmount: collectibleRetention,
      appliedAmount: totalOtherCharges,
      checkpointPaymentId: calculation.checkpointPaymentId ?? null
    } : undefined
  };
}


export function computeManualPaymentAllocation(
  client: Client,
  rawAmount: number,
  manualOtherChargesInput: Record<string, string>,
  retentionByClient: OtherChargesRetentionByClient,
  payments: Payment[],
  paymentDateKey: string,
  allowManualOverrideForForcedRule = false,
  lateFeeSettings?: LateFeeSettings,
  persistedCheckpoint?: OtherChargesRetentionCheckpoint
): ManualPaymentAllocation {
  const projectedClient = client;
  const amount = roundMoney(Math.max(0, rawAmount));
  const { wholePart, centsPart } = splitWholeAndCents(amount);
  const balanceBefore = roundMoney(projectedClient.balance);
  const lateFeesApplied = distributeAcrossLateFeeCharges(projectedClient, wholePart, lateFeeSettings);
  const totalLateFees = roundMoney(lateFeesApplied.reduce((sum, charge) => sum + charge.amount, 0));
  const wholeAfterLateFees = roundMoney(Math.max(0, wholePart - totalLateFees));
  const projectedClientAfterLateFees: Client = {
    ...projectedClient,
    otherCharges: computeOtherChargesDueAfter(projectedClient.otherCharges, lateFeesApplied) ?? []
  };
  const finesApplied = distributeAcrossFines(projectedClientAfterLateFees, wholeAfterLateFees);
  const totalFines = roundMoney(finesApplied.reduce((sum, fine) => sum + fine.amount, 0));
  const wholeAfterFines = roundMoney(Math.max(0, wholeAfterLateFees - totalFines));
  const ticketsApplied = distributeAcrossTickets(projectedClientAfterLateFees, wholeAfterFines);
  const totalTickets = roundMoney(ticketsApplied.reduce((sum, ticket) => sum + ticket.amount, 0));
  const wholeAfterPriorityCharges = roundMoney(Math.max(0, wholeAfterFines - totalTickets));

  const remainingOtherChargesAllocation = computeEffectiveOtherChargesAllocation(
    projectedClientAfterLateFees,
    manualOtherChargesInput,
    wholeAfterPriorityCharges,
    retentionByClient,
    payments,
    paymentDateKey,
    allowManualOverrideForForcedRule,
    persistedCheckpoint
  );
  const otherChargesApplied = [...lateFeesApplied, ...remainingOtherChargesAllocation.otherChargesApplied];
  const totalOtherCharges = roundMoney(totalLateFees + remainingOtherChargesAllocation.totalOtherCharges);
  const forcedRuleApplied = remainingOtherChargesAllocation.forcedRuleApplied;
  const capitalForRent = roundMoney(Math.max(0, wholeAfterPriorityCharges - remainingOtherChargesAllocation.totalOtherCharges));
  const appliedToRent = roundMoney(Math.min(capitalForRent, balanceBefore));
  const leftover = roundMoney(Math.max(0, capitalForRent - appliedToRent));
  const advanceApplied = leftover;
  const centavosAhorro = centsPart;
  const balanceAfter = roundMoney(balanceBefore - appliedToRent);
  const rentAmount = projectedClient.rentAmount;
  const advanceBefore = roundMoney(Math.max(0, projectedClient.advanceBalance ?? 0));
  const advanceAfter = roundMoney(advanceBefore + advanceApplied);
  const pendingBefore = rentAmount > 0 ? Math.ceil(balanceBefore / rentAmount) : 0;
  const pendingAfter = rentAmount > 0 && balanceAfter > 0 ? Math.ceil(balanceAfter / rentAmount) : 0;
  const installmentsDeducted = Math.max(0, pendingBefore - pendingAfter);
  const installmentsCoveredByAdvance = computeCoveredInstallmentsFromAdvance(advanceBefore, advanceAfter, rentAmount);
  const installmentsTotalInPayment = installmentsDeducted + installmentsCoveredByAdvance;

  return {
    projectedClient,
    balanceBefore,
    appliedToRent,
    centavosAhorro,
    advanceBefore,
    advanceApplied,
    advanceAfter,
    balanceAfter,
    installmentsDeducted,
    installmentsCoveredByAdvance,
    installmentsTotalInPayment,
    pendingBefore,
    pendingAfter,
    totalLateFees,
    totalFines,
    finesApplied,
    totalTickets,
    ticketsApplied,
    totalOtherCharges,
    otherChargesApplied,
    forcedOtherChargesRuleApplied: forcedRuleApplied,
    otherChargesRetentionEvent: remainingOtherChargesAllocation.retentionEvent
  };
}

export function findDebtStartDateForClientBalance(client: Client, balance: number, referenceDate: Date): Date | null {
  if (!Number.isFinite(client.rentAmount) || client.rentAmount <= 0) return null;
  const pending = Math.max(0, Math.ceil(Math.max(0, balance) / client.rentAmount));
  if (pending === 0) return null;

  let remaining = pending;
  let cursor = startOfDay(referenceDate);
  for (let i = 0; i < 36600; i += 1) {
    if (isChargeDay(client, cursor)) {
      remaining -= 1;
      if (remaining === 0) return cursor;
    }
    const previous = new Date(cursor);
    previous.setDate(previous.getDate() - 1);
    cursor = previous;
  }
  return null;
}

export function collectClientChargeDatesFrom(startDate: Date | null, count: number, client: Client): Date[] {
  if (!startDate || count <= 0) return [];
  const dates: Date[] = [];
  let cursor = startOfDay(startDate);
  for (let i = 0; i < 36600 && dates.length < count; i += 1) {
    if (isChargeDay(client, cursor)) {
      dates.push(new Date(cursor));
    }
    const next = new Date(cursor);
    next.setDate(next.getDate() + 1);
    cursor = next;
  }
  return dates;
}

export function findFirstSundayCoveredByManualPayment(
  client: Client,
  allocation: Pick<ManualPaymentAllocation, "installmentsTotalInPayment" | "projectedClient"> &
    Partial<Pick<ManualPaymentAllocation, "balanceBefore" | "appliedToRent" | "advanceBefore" | "advanceAfter" | "advanceApplied">>,
  paymentDateKey: string
): string | undefined {
  if (allocation.projectedClient.firstSundayChargedAt) return allocation.projectedClient.firstSundayChargedAt;
  if (client.frequency !== "daily") return allocation.projectedClient.firstSundayChargedAt;
  if ((client.installmentsPaid ?? 0) > 7) return allocation.projectedClient.firstSundayChargedAt;

  const paymentDate = parseDateKey(paymentDateKey);
  if (!paymentDate || !Number.isFinite(client.rentAmount) || client.rentAmount <= 0) {
    return allocation.projectedClient.firstSundayChargedAt;
  }

  const sundayAwareClient: Client = { ...client, chargeFirstSunday: true };
  const balanceBefore = roundMoney(Math.max(0, allocation.balanceBefore ?? client.balance));
  const appliedToRent = roundMoney(Math.max(0, allocation.appliedToRent ?? 0));
  if (appliedToRent > 0) {
    const pendingBefore = Math.ceil((balanceBefore + Number.EPSILON) / client.rentAmount);
    const debtStart = findDebtStartDateForClientBalance(sundayAwareClient, balanceBefore, paymentDate);
    const debtDates = collectClientChargeDatesFrom(debtStart, pendingBefore, sundayAwareClient);
    const oldestPartial = roundMoney(balanceBefore % client.rentAmount);
    let remainingApplied = appliedToRent;

    for (let index = 0; index < debtDates.length && remainingApplied > 0; index += 1) {
      const date = debtDates[index];
      if (!date) continue;
      const owedForCycle = index === 0 && oldestPartial > 0 ? oldestPartial : client.rentAmount;
      const amountForCycle = roundMoney(Math.min(owedForCycle, remainingApplied));
      if (amountForCycle > 0 && date.getDay() === 0) return toDateKey(date);
      remainingApplied = roundMoney(remainingApplied - amountForCycle);
    }
  }

  const advanceApplied = roundMoney(
    Math.max(0, allocation.advanceApplied ?? roundMoney((allocation.advanceAfter ?? 0) - (allocation.advanceBefore ?? 0)))
  );
  if (advanceApplied > 0) {
    const clientWithoutAdvance: Client = { ...sundayAwareClient, advanceBalance: 0 };
    let nextAdvanceDate = findNextChargeDay(clientWithoutAdvance, paymentDate);
    let remainingAdvance = advanceApplied;
    for (let i = 0; i < 36600 && remainingAdvance > 0 && nextAdvanceDate; i += 1) {
      const amountForCycle = roundMoney(Math.min(client.rentAmount, remainingAdvance));
      if (amountForCycle > 0 && nextAdvanceDate.getDay() === 0) return toDateKey(nextAdvanceDate);
      remainingAdvance = roundMoney(remainingAdvance - amountForCycle);
      const cursor = new Date(nextAdvanceDate);
      nextAdvanceDate = findNextChargeDay(clientWithoutAdvance, cursor);
    }
  }

  return allocation.projectedClient.firstSundayChargedAt;
}

export function resolveFirstSundayChargedAtForManualPayment(
  client: Client,
  allocation: Pick<ManualPaymentAllocation, "installmentsTotalInPayment" | "projectedClient"> &
    Partial<Pick<ManualPaymentAllocation, "balanceBefore" | "appliedToRent" | "advanceBefore" | "advanceAfter" | "advanceApplied">>,
  paymentDateKey: string
): string | undefined {
  if (allocation.projectedClient.firstSundayChargedAt) return allocation.projectedClient.firstSundayChargedAt;
  const hasRentMovement = roundMoney(Math.max(0, allocation.appliedToRent ?? 0)) > 0 ||
    roundMoney(Math.max(0, allocation.advanceApplied ?? roundMoney((allocation.advanceAfter ?? 0) - (allocation.advanceBefore ?? 0)))) > 0;
  if (allocation.installmentsTotalInPayment <= 0 && !hasRentMovement) return allocation.projectedClient.firstSundayChargedAt;
  if (client.frequency !== "daily" || !client.chargeFirstSunday) return allocation.projectedClient.firstSundayChargedAt;

  const coveredFirstSunday = findFirstSundayCoveredByManualPayment(client, allocation, paymentDateKey);
  if (coveredFirstSunday) return coveredFirstSunday;

  const paymentDate = parseDateKey(paymentDateKey);
  if (!paymentDate || paymentDate.getDay() !== 0) return allocation.projectedClient.firstSundayChargedAt;
  return isChargeDay(client, paymentDate) ? paymentDateKey : allocation.projectedClient.firstSundayChargedAt;
}

export function computeOtherChargesDueAfter(configured: OtherCharge[] | undefined, applied: OtherCharge[] | undefined): OtherCharge[] | undefined {
  if (!configured || configured.length === 0) return undefined;
  const due = sortOtherChargesOldestFirst(configured)
    .map((charge, index) => {
      const key = getOtherChargeKey(charge, index);
      const appliedAmount = roundMoney(
        Math.max(
          0,
          (applied ?? [])
            .filter((entry, entryIndex) => getOtherChargeKey(entry, entryIndex) === key)
            .reduce((sum, entry) => sum + entry.amount, 0)
        )
      );
      return {
        id: charge.id,
        label: charge.label,
        amount: roundMoney(Math.max(0, charge.amount - appliedAmount)),
        createdAt: charge.createdAt
      };
    })
    .filter((charge) => charge.amount > 0);
  return due.length > 0 ? due : undefined;
}

export function restoreOtherChargesAfterDelete(current: OtherCharge[] | undefined, applied: OtherCharge[] | undefined): OtherCharge[] {
  if (!applied || applied.length === 0) return current ?? [];
  const totals = new Map<string, OtherCharge>();
  for (const [index, charge] of (current ?? []).entries()) {
    const key = getOtherChargeKey(charge, index);
    totals.set(key, { id: charge.id, label: charge.label, amount: roundMoney(Math.max(0, charge.amount)), createdAt: charge.createdAt });
  }
  for (const [index, charge] of applied.entries()) {
    const key = getOtherChargeKey(charge, index);
    const previous = totals.get(key);
    const previousAmount = previous ? previous.amount : 0;
    totals.set(key, {
      id: charge.id,
      label: charge.label,
      amount: roundMoney(previousAmount + charge.amount),
      createdAt: previous?.createdAt ?? charge.createdAt
    });
  }
  return sortOtherChargesOldestFirst([...totals.values()].filter((charge) => charge.amount > 0));
}
