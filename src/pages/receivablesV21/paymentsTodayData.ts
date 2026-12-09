import { getCloudClient } from "../../cloud/cloudClient";
import type { Payment } from "../../types";

const DAILY_PAGE_SIZE = 100;
const RETRY_DELAYS = [400, 1200];

type ReadFailure = Error & { code?: string; status?: number };

function readFailure(message: string, code?: string, status?: number): ReadFailure {
  return Object.assign(new Error(message), { code, status });
}

export function paymentTodayErrorDetails(error: unknown): string {
  const failure = error as Partial<ReadFailure> | null;
  return JSON.stringify({ code: failure?.code ?? "", status: failure?.status, message: failure?.message ?? String(error) });
}

function retryable(error: unknown): boolean {
  const failure = error as Partial<ReadFailure> | null;
  const code = failure?.code ?? "";
  const message = (failure?.message ?? "").toLowerCase();
  return ["57014", "53300", "57P01", "PGRST000", "PGRST003", "PAYMENTS_TODAY_CHANGED"].includes(code)
    || code.startsWith("08") || [408, 429, 500, 502, 503, 504].includes(failure?.status ?? 0)
    || /fetch|network|timeout|timed out/.test(message);
}

function waitBeforeRetry(ms: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const onAbort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener("abort", onAbort); resolve(); }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

async function readAllInRange(owner: string, dateFrom: string, dateTo: string, signal: AbortSignal, clientId?: string): Promise<Payment[]> {
  const payments: Payment[] = [];
  const ids = new Set<string>();
  let expectedTotal: number | undefined;
  while (true) {
    signal.throwIfAborted();
    // The existing history read checks the caller's owner/screen access, then
    // uses the date index. A direct JSON filter on the RLS table scans history.
    const { data, error, status } = await getCloudClient().rpc("read_payment_history_page", {
      p_user_id: owner, p_today: dateTo,
      p_filters: { dateFrom, dateTo, sort: "date", direction: "desc", ...(clientId ? { clientId } : {}) },
      p_offset: payments.length, p_limit: DAILY_PAGE_SIZE
    }).abortSignal(signal);
    signal.throwIfAborted();
    if (error) throw readFailure(error.message, error.code, status);
    if (!data || !Array.isArray(data.payments) || !Number.isSafeInteger(data.total) || data.total < 0 || data.payments.length > DAILY_PAGE_SIZE) {
      throw readFailure("La respuesta de los abonos de hoy no es válida.", "PAYMENTS_TODAY_INVALID");
    }
    const total: number = data.total;
    if (expectedTotal !== undefined && expectedTotal !== total) {
      throw readFailure("Los abonos cambiaron durante la consulta.", "PAYMENTS_TODAY_CHANGED");
    }
    expectedTotal = total;
    for (const payment of data.payments as Payment[]) {
      if (!payment || typeof payment.id !== "string" || !payment.id || typeof payment.dateApplied !== "string") {
        throw readFailure("Se recibió un abono sin identidad o fecha válida.", "PAYMENTS_TODAY_INVALID");
      }
      if (ids.has(payment.id)) throw readFailure("Los abonos cambiaron durante la consulta.", "PAYMENTS_TODAY_CHANGED");
      ids.add(payment.id);
      if (clientId && payment.clientId !== clientId) throw readFailure("Se recibió un pago de otro cliente.", "PAYMENTS_TODAY_INVALID");
      if (payment.dateApplied < dateFrom || payment.dateApplied > dateTo) throw readFailure("Se recibió un pago fuera del período solicitado.", "PAYMENTS_TODAY_INVALID");
      payments.push(payment);
    }
    if (payments.length === total) return payments;
    if (payments.length > total || data.payments.length === 0) {
      throw readFailure("La consulta de abonos quedó incompleta.", "PAYMENTS_TODAY_CHANGED");
    }
  }
}

export async function loadReceivablesPaymentsInRange(owner: string, dateFrom: string, dateTo: string, signal: AbortSignal, clientId?: string): Promise<Payment[]> {
  for (let attempt = 0; ; attempt++) {
    try { return await readAllInRange(owner, dateFrom, dateTo, signal, clientId); }
    catch (error) {
      signal.throwIfAborted();
      if (attempt >= RETRY_DELAYS.length || !retryable(error)) throw error;
      await waitBeforeRetry(RETRY_DELAYS[attempt], signal);
    }
  }
}

export function loadReceivablesPaymentsToday(owner: string, date: string, signal: AbortSignal): Promise<Payment[]> {
  return loadReceivablesPaymentsInRange(owner, date, date, signal);
}
