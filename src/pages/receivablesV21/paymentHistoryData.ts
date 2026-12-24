import { getCloudClient } from "../../cloud/cloudClient";
import type { Payment } from "../../types";

export const RECEIVABLE_HISTORY_PAGE_SIZE = 3;
export type ReceivableHistoryPage = { payments: Payment[]; total: number };

export async function loadReceivablePaymentHistory(owner: string, clientId: string, today: string, from: string, to: string, page: number, signal: AbortSignal): Promise<ReceivableHistoryPage> {
  const { data, error } = await getCloudClient().rpc("read_payment_history_page", {
    p_user_id: owner, p_today: today, p_filters: { clientId, dateFrom: from, dateTo: to, sort: "date", direction: "desc" },
    p_offset: page * RECEIVABLE_HISTORY_PAGE_SIZE, p_limit: RECEIVABLE_HISTORY_PAGE_SIZE
  }).abortSignal(signal);
  signal.throwIfAborted();
  if (error) throw error;
  if (!data || !Array.isArray(data.payments) || !Number.isSafeInteger(data.total) || data.total < 0
    || data.payments.length > RECEIVABLE_HISTORY_PAGE_SIZE || data.payments.length > data.total
    || !data.payments.every((payment: Payment) => payment && typeof payment.id === "string" && payment.id && payment.clientId === clientId
      && (!from || payment.dateApplied >= from) && (!to || payment.dateApplied <= to))
    || new Set(data.payments.map((payment: Payment) => payment.id)).size !== data.payments.length) {
    throw new Error("No se pudo validar el historial del cliente seleccionado.");
  }
  return data as ReceivableHistoryPage;
}
