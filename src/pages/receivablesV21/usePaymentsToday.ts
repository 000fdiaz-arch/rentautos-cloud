import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../../lib/supabase";
import type { Payment } from "../../types";
import { loadReceivablesPaymentsInRange, paymentTodayErrorDetails } from "./paymentsTodayData";
import { loadReceivablesPaymentSnapshot } from "./paymentSnapshotData";
import type { CommitmentRead } from "./periodCommitment";
export { loadReceivablesPaymentsToday } from "./paymentsTodayData";

type Snapshot = { scope: string; payments: Payment[]; ready: boolean; error: string };

export function usePaymentsToday(owner: string | null | undefined, date: string, recentPayments: Payment[], dateFrom = date, commitments?: CommitmentRead[]) {
  const commitmentKey = commitments === undefined ? "" : JSON.stringify(commitments);
  const scope = `${owner ?? "local"}:${dateFrom}:${date}:${commitmentKey}`;
  const [snapshot, setSnapshot] = useState<Snapshot>({ scope: "", payments: [], ready: false, error: "" });
  const refreshRef = useRef<() => void>(() => {});
  const signature = useMemo(() => JSON.stringify(recentPayments.filter(payment => payment.dateApplied >= dateFrom && payment.dateApplied <= date)), [recentPayments, dateFrom, date]);
  const previousSignature = useRef({ scope, signature });

  useEffect(() => {
    if (!owner) return;
    let closed = false;
    let controller: AbortController | undefined;
    let recoveryTimer: number | undefined;
    let inFlight = false;
    let refreshQueued = false;
    let revalidateQueued = false;
    let subscribed = false;
    setSnapshot({ scope, payments: [], ready: false, error: "" });
    const refresh = (invalidate = false): void => {
      if (closed) return;
      // Focus/poll notifications do not make an active read stale.
      // Actual payment changes still require one catch-up read before publishing.
      if (inFlight) { if (invalidate) refreshQueued = true; return; }
      window.clearTimeout(recoveryTimer);
      inFlight = true;
      controller = new AbortController();
      const task = commitments === undefined
        ? loadReceivablesPaymentsInRange(owner, dateFrom, date, controller.signal)
        : loadReceivablesPaymentSnapshot(owner, dateFrom, date, JSON.parse(commitmentKey) as CommitmentRead[], controller.signal);
      void task.then(payments => {
        // A payment changed while reading; finish one catch-up read before
        // publishing totals. Focus/realtime events never cancel a healthy read.
        if (!closed && !refreshQueued) setSnapshot({ scope, payments, ready: true, error: "" });
      }).catch(error => {
        if (closed || controller?.signal.aborted || refreshQueued) return;
        console.warn("[Cuentas 2.1] Abonos pendientes de verificación: " + paymentTodayErrorDetails(error));
        setSnapshot(current => ({ scope, payments: current.scope === scope ? current.payments : [], ready: false,
          error: "No se pudo actualizar la información de abonos. Se reintentará automáticamente." }));
        recoveryTimer = window.setTimeout(() => refresh(), 15_000);
      }).finally(() => {
        inFlight = false;
        controller = undefined;
        if (!closed && refreshQueued) { refreshQueued = false; revalidateQueued = false; refresh(); }
        else if (!closed && revalidateQueued) { revalidateQueued = false; refresh(); }
      });
    };
    const invalidate = () => refresh(true);
    const revalidate = () => refresh();
    refreshRef.current = invalidate;
    refresh();
    const channel = supabase?.channel(`cxc-v21-payments-today-${owner}-${dateFrom}-${date}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "payments_cloud", filter: `user_id=eq.${owner}` }, invalidate)
      .subscribe(status => {
        if (status !== "SUBSCRIBED") return;
        // Subscribe first, then read after it is established to close the small
        // initial event gap without holding up the initial verified snapshot.
        if (subscribed) invalidate();
        else {
          subscribed = true;
          if (inFlight) revalidateQueued = true; else revalidate();
        }
      });
    const poll = window.setInterval(revalidate, 60_000);
    window.addEventListener("focus", revalidate);
    window.addEventListener("online", invalidate);
    return () => {
      closed = true;
      controller?.abort();
      window.clearTimeout(recoveryTimer);
      window.clearInterval(poll);
      window.removeEventListener("focus", revalidate);
      window.removeEventListener("online", invalidate);
      if (channel) void supabase?.removeChannel(channel);
      if (refreshRef.current === invalidate) refreshRef.current = () => {};
    };
  }, [owner, date, dateFrom, scope, commitmentKey]);

  useEffect(() => {
    const previous = previousSignature.current;
    previousSignature.current = { scope, signature };
    if (previous.scope === scope && previous.signature !== signature) refreshRef.current();
  }, [scope, signature]);

  if (!owner) return { payments: recentPayments, ready: true, error: "", retry: () => {} };
  const current = snapshot.scope === scope ? snapshot : { payments: [], ready: false, error: "" };
  return { ...current, retry: () => refreshRef.current() };
}
