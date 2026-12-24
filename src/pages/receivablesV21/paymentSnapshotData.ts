import { getCloudClient } from "../../cloud/cloudClient";
import type { Payment } from "../../types";
import type { CommitmentRead } from "./periodCommitment";
import { loadReceivablesPaymentsInRange, retryReceivablesPaymentRead } from "./paymentsTodayData";

// One database snapshot replaces the weekly pages and the per-client reads.
// Keep the history fallback during rollout; permission/network errors must fail.
export async function loadReceivablesPaymentSnapshot(owner: string, from: string, today: string, commitments: CommitmentRead[], signal: AbortSignal): Promise<Payment[]> {
  try { return await retryReceivablesPaymentRead(() => readSnapshot(owner, from, today, commitments, signal), signal); }
  catch (error) {
    signal.throwIfAborted();
    if (!["PGRST202", "42883"].includes((error as { code?: string }).code ?? "")) throw error;
    // Legacy reads already have bounded retries. Do not retry the whole group
    // again (which would turn three attempts into nine during an outage).
    const controller = new AbortController();
    const fallbackSignal = AbortSignal.any([signal, controller.signal]);
    const payments: Payment[] = [];
    const queue = [...commitments];
    try {
      await Promise.all([loadReceivablesPaymentsInRange(owner, from, today, fallbackSignal).then(rows => { payments.push(...rows); }), ...Array.from({ length: Math.min(3, queue.length) }, async () => {
        while (queue.length) {
          const request = queue.shift()!;
          payments.push(...await loadReceivablesPaymentsInRange(owner, request.from, request.to, fallbackSignal, request.clientId));
        }
      })]);
      return payments;
    } catch (failure) { controller.abort(); throw failure; }
  }
}

async function readSnapshot(owner: string, from: string, today: string, commitments: CommitmentRead[], signal: AbortSignal): Promise<Payment[]> {
  signal.throwIfAborted();
  const { data, error, status } = await getCloudClient().rpc("read_cxc_v21_payment_snapshot", {
    p_user_id: owner, p_date_from: from, p_today: today, p_commitments: commitments
  }).abortSignal(signal);
  signal.throwIfAborted();
  if (error) {
    throw Object.assign(new Error(error.message), { code: error.code, status });
  }
  if (!data || data.version !== 1 || data.owner !== owner || data.dateFrom !== from || data.dateTo !== today
    || !Array.isArray(data.commitments) || data.commitments.length !== commitments.length
    || !commitments.every((request, index) => {
      const actual = data.commitments[index];
      return actual?.clientId === request.clientId && actual.from === request.from && actual.to === request.to;
    }) || !Array.isArray(data.payments)
    || !Number.isSafeInteger(data.total) || data.total !== data.payments.length) {
    throw new Error("La respuesta de pagos de la cartera está incompleta o corresponde a otra consulta.");
  }
  const ids = new Set<string>();
  for (const payment of data.payments as Payment[]) {
    const inWeek = payment?.dateApplied >= from && payment.dateApplied <= today;
    const inCommitment = commitments.some(request => payment?.clientId === request.clientId && payment.dateApplied >= request.from && payment.dateApplied <= request.to);
    if (!payment || typeof payment.id !== "string" || !payment.id || ids.has(payment.id) || typeof payment.dateApplied !== "string" || (!inWeek && !inCommitment)) {
      throw new Error("Se recibió un pago duplicado, sin identidad o fuera del período solicitado.");
    }
    ids.add(payment.id);
  }
  return data.payments as Payment[];
}
