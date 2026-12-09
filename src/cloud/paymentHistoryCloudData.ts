import type { Payment } from "../types";
import { getCloudClient } from "./cloudClient";
import type { HistoryColumnFilters, HistoryDeliveryFilter, HistorySortField, SortDirection } from "../pages/payments/paymentTypes";

export type PaymentHistoryQuery = {
  clientId: string;
  search: string;
  group: string;
  delivery: HistoryDeliveryFilter;
  dateFrom: string;
  dateTo: string;
  columns: HistoryColumnFilters;
  sort: HistorySortField;
  direction: SortDirection;
  noCents: boolean;
  attention: "pending" | "called";
};

export type PaymentHistoryPage = { payments: Payment[]; total: number };
export type PaymentHistorySummary = {
  pending: number; sent: number; noCentsTotal: number; noCentsCalled: number; groups: string[];
};

export async function loadCloudHistoryPayment(owner: string, id: string): Promise<Payment | null> {
  const { data, error } = await getCloudClient().from("payments_cloud")
    .select("data").eq("user_id", owner).eq("id", id).maybeSingle();
  if (error) throw error;
  return (data?.data as Payment | undefined) ?? null;
}

// These RPCs are SECURITY INVOKER reads. They never hydrate or persist core financial state.
export async function loadCloudPaymentHistoryPage(
  owner: string, date: string, query: PaymentHistoryQuery, offset: number, signal: AbortSignal
): Promise<PaymentHistoryPage> {
  const { data, error } = await getCloudClient().rpc("read_payment_history_page", {
    p_user_id: owner, p_today: date, p_filters: query, p_offset: offset, p_limit: 25
  }).abortSignal(signal);
  if (error) throw error;
  if (!data || !Array.isArray(data.payments) || !Number.isSafeInteger(data.total) || data.total < 0) {
    throw new Error("No se pudo validar la página del historial de pagos.");
  }
  return data as PaymentHistoryPage;
}

export async function loadCloudPaymentHistorySummary(owner: string, date: string, signal: AbortSignal): Promise<PaymentHistorySummary> {
  const { data, error } = await getCloudClient().rpc("read_payment_history_summary", {
    p_user_id: owner, p_today: date
  }).abortSignal(signal);
  if (error) throw error;
  if (!data || !Array.isArray(data.groups) || ![data.pending, data.sent, data.noCentsTotal, data.noCentsCalled].every(Number.isSafeInteger)) {
    throw new Error("No se pudo validar el resumen de pagos.");
  }
  return data as PaymentHistorySummary;
}
