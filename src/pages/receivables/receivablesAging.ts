import { findNextChargeDay, getBusinessDateKey, toDateKey } from "../../billing";
import type { ReceivableRow } from "../../receivables";
import type { BillingFrequency, Client } from "../../types";
import { priorityTenureBucket, priorityTenureStart, type PriorityTenureBucket } from "./receivablesPriority";

export const AGING_TENURE_OPTIONS: Array<{ value: PriorityTenureBucket | "unknown"; label: string }> = [
  { value: "up_to_30", label: "Hasta 30 días" },
  { value: "one_to_three", label: "31 a 90 días" },
  { value: "three_to_six", label: "91 a 182 días" },
  { value: "six_to_twelve", label: "183 a 364 días" },
  { value: "one_to_two_years", label: "1 a menos de 2 años" },
  { value: "two_years_plus", label: "2 años o más" },
  { value: "unknown", label: "Sin antigüedad disponible" }
];

export const AGING_PAYMENT_OPTIONS = [
  { value: "all", label: "Todos los períodos", min: 0, max: Infinity },
  { value: "today", label: "Abonó hoy", min: 0, max: 0 },
  { value: "1_7", label: "1 a 7 días", min: 1, max: 7 },
  { value: "8_15", label: "8 a 15 días", min: 8, max: 15 },
  { value: "16_30", label: "16 a 30 días", min: 16, max: 30 },
  { value: "31_60", label: "31 a 60 días", min: 31, max: 60 },
  { value: "61_plus", label: "61 días o más", min: 61, max: Infinity },
  { value: "no_payments", label: "Sin pagos registrados", min: 0, max: Infinity }
] as const;

export const AGING_NEXT_PAYMENT_OPTIONS = [
  { value: "all", label: "Cualquier fecha", min: 0, max: Infinity },
  { value: "tomorrow", label: "Mañana", min: 1, max: 1 },
  { value: "day_after_tomorrow", label: "Pasado mañana", min: 2, max: 2 },
  { value: "next_3", label: "Próximos 3 días", min: 1, max: 3 },
  { value: "next_7", label: "Próximos 7 días", min: 1, max: 7 },
  { value: "next_15", label: "Próximos 15 días", min: 1, max: 15 },
  { value: "next_30", label: "Próximos 30 días", min: 1, max: 30 }
] as const;

export type AgingFilters = {
  search: string;
  payment: typeof AGING_PAYMENT_OPTIONS[number]["value"];
  nextPayment: typeof AGING_NEXT_PAYMENT_OPTIONS[number]["value"];
  tenure: "all" | typeof AGING_TENURE_OPTIONS[number]["value"];
  minBalance: string;
  maxBalance: string;
  activeOnly: boolean;
  plan: "all" | BillingFrequency;
  route: "all" | "in_route" | "outside_route";
};

export const DEFAULT_AGING_FILTERS: AgingFilters = {
  search: "", payment: "all", nextPayment: "all", tenure: "all", minBalance: "", maxBalance: "", activeOnly: true,
  plan: "all", route: "all"
};

function dateOrdinal(key: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) return null;
  const [, year, month, day] = match.map(Number);
  const timestamp = Date.UTC(year, month - 1, day);
  const parsed = new Date(timestamp);
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day
    ? timestamp / 86400000 : null;
}

export function agingPaymentDays(dateKey: string | null, today: string): number | null {
  const from = dateKey ? dateOrdinal(dateKey) : null;
  const to = dateOrdinal(today);
  return from === null || to === null ? null : Math.max(0, to - from);
}

const cents = (value: number | undefined) => Math.max(0, Math.round((value ?? 0) * 100));

export function buildAgingEntries(rows: ReceivableRow[], clients: Client[], now: Date, routeClientIds?: ReadonlySet<string>, rentOnly = false) {
  const today = getBusinessDateKey(now);
  const clientById = new Map(clients.map(client => [client.id, client]));
  const reference = new Date(today + "T00:00:00");
  return rows.filter(row => row.hasActiveClient).map(row => {
    const client = clientById.get(row.id);
    // nextDueDate can be the oldest unpaid charge, so use the billing schedule
    // for the next payment instead of treating overdue debt as a future date.
    const nextCharge = client ? findNextChargeDay(client, reference) : null;
    const nextPaymentDate = client ? (nextCharge ? toDateKey(nextCharge) : null)
      : row.nextDueDate && row.nextDueDate >= today && dateOrdinal(row.nextDueDate) !== null ? row.nextDueDate : null;
    const start = client ? priorityTenureStart(client, reference) : null;
    const tenureDays = start ? Math.max(0, Math.round((reference.getTime() - start.getTime()) / 86400000)) : null;
    const rentCents = cents(row.totalPending);
    const chargesCents = rentOnly ? 0 : cents(row.outstandingLateFeeAmount) + cents(row.outstandingOtherChargeAmount)
      + cents(row.outstandingFineAmount) + cents(row.outstandingTicketAmount);
    // Older snapshots may only have the combined other-charges field.
    const otherCents = !rentOnly && row.outstandingOtherChargeAmount === undefined && row.outstandingLateFeeAmount === undefined
      ? cents(row.totalOtherCharges) : 0;
    return {
      row,
      inRoute: routeClientIds ? routeClientIds.has(row.id) : null,
      paymentDays: agingPaymentDays(row.lastPaymentDate, today),
      nextPaymentDate,
      nextPaymentDays: agingPaymentDays(today, nextPaymentDate ?? ""),
      tenureDays,
      tenure: tenureDays === null ? "unknown" as const : priorityTenureBucket(tenureDays),
      rentCents,
      chargesCents: chargesCents + otherCents,
      balanceCents: rentCents + chargesCents + otherCents
    };
  }).filter(entry => entry.balanceCents > 0);
}

export type AgingEntry = ReturnType<typeof buildAgingEntries>[number];

export type AgingSortField = "checked" | "unit" | "client" | "plan" | "tenure" | "lastPayment" | "paymentDays" | "nextPaymentDays" | "route" | "rent" | "charges" | "balance";
export type AgingSort = { field: AgingSortField; direction: "asc" | "desc" };
export const DEFAULT_AGING_SORT: AgingSort = { field: "balance", direction: "desc" };

export function sortAgingEntries(entries: AgingEntry[], sort: AgingSort, checkedIds: ReadonlySet<string> = new Set()): AgingEntry[] {
  function value(entry: AgingEntry): string | number | null {
    switch (sort.field) {
      case "checked": return checkedIds.has(entry.row.id) ? 1 : 0;
      case "unit": return entry.row.unitId;
      case "client": return entry.row.name;
      case "plan": return { daily: 1, weekly: 7, biweekly: 14, monthly: 30 }[entry.row.plan];
      case "tenure": return entry.tenureDays;
      case "lastPayment": return entry.row.lastPaymentDate ? dateOrdinal(entry.row.lastPaymentDate) : null;
      case "paymentDays": return entry.paymentDays;
      case "nextPaymentDays": return entry.nextPaymentDays;
      case "route": return entry.inRoute === null ? null : entry.inRoute ? 1 : 0;
      case "rent": return entry.rentCents;
      case "charges": return entry.chargesCents;
      case "balance": return entry.balanceCents;
    }
  }
  return [...entries].sort((left, right) => {
    const a = value(left);
    const b = value(right);
    // Missing dates, tenure or route confirmation stay last in either direction.
    if (a === null && b !== null) return 1;
    if (b === null && a !== null) return -1;
    const comparison = typeof a === "number" && typeof b === "number" ? a - b
      : typeof a === "string" && typeof b === "string" ? a.localeCompare(b, "es", { numeric: true, sensitivity: "base" }) : 0;
    return comparison * (sort.direction === "desc" ? -1 : 1)
      || left.row.unitId.localeCompare(right.row.unitId, "es", { numeric: true })
      || left.row.id.localeCompare(right.row.id);
  });
}

export function filterAgingEntries(entries: AgingEntry[], filters: AgingFilters): AgingEntry[] {
  const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
  const search = normalize(filters.search);
  const range = AGING_PAYMENT_OPTIONS.find(option => option.value === filters.payment)!;
  const nextPaymentRange = AGING_NEXT_PAYMENT_OPTIONS.find(option => option.value === filters.nextPayment)!;
  return entries.filter(entry => {
    const active = normalize(entry.row.operationalStatus ?? "activo") === "activo";
    return (!filters.activeOnly || active)
      && (!search || normalize(`${entry.row.unitId} ${entry.row.name}`).includes(search))
      && (filters.tenure === "all" || entry.tenure === filters.tenure)
      && (filters.plan === "all" || entry.row.plan === filters.plan)
      && (filters.route === "all" || (filters.route === "in_route" ? entry.inRoute === true : entry.inRoute === false))
      && (filters.minBalance === "" || entry.balanceCents >= Math.round(Number(filters.minBalance) * 100))
      && (filters.maxBalance === "" || entry.balanceCents <= Math.round(Number(filters.maxBalance) * 100))
      && (filters.nextPayment === "all" || (entry.nextPaymentDays !== null
        && entry.nextPaymentDays >= nextPaymentRange.min && entry.nextPaymentDays <= nextPaymentRange.max))
      && (filters.payment === "all" || (filters.payment === "no_payments"
        ? entry.paymentDays === null
        : entry.paymentDays !== null && entry.paymentDays >= range.min && entry.paymentDays <= range.max));
  }).sort((a, b) => (b.paymentDays ?? Infinity) - (a.paymentDays ?? Infinity)
    || b.balanceCents - a.balanceCents
    || a.row.unitId.localeCompare(b.row.unitId, "es", { numeric: true }));
}

export function summarizeAgingEntries(entries: AgingEntry[]) {
  return {
    count: entries.length,
    balance: entries.reduce((sum, entry) => sum + entry.balanceCents, 0) / 100,
    rent: entries.reduce((sum, entry) => sum + entry.rentCents, 0) / 100,
    charges: entries.reduce((sum, entry) => sum + entry.chargesCents, 0) / 100
  };
}
