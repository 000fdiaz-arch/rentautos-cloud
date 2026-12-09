import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../../lib/supabase";
import type { Payment } from "../../types";
import { loadReceivablesPaymentsInRange, paymentTodayErrorDetails } from "./paymentsTodayData";
export { loadReceivablesPaymentsToday } from "./paymentsTodayData";

type Snapshot = { scope: string; payments: Payment[]; ready: boolean; error: string };

export function usePaymentsToday(owner: string | null | undefined, date: string, recentPayments: Payment[], dateFrom = date) {
  const scope = `${owner ?? "local"}:${dateFrom}:${date}`;
  const [snapshot, setSnapshot] = useState<Snapshot>({ scope: "", payments: [], ready: false, error: "" });
  const refreshRef = useRef<() => void>(() => {});
  const signature = useMemo(() => JSON.stringify(recentPayments.filter(payment => payment.dateApplied >= dateFrom && payment.dateApplied <= date)), [recentPayments, dateFrom, date]);
  const previousSignature = useRef({ scope, signature });

  useEffect(() => {
    if (!owner) return;
    let closed = false;
    let controller: AbortController | undefined;
    let timer: number | undefined;
    let recoveryTimer: number | undefined;
    let inFlight = false;
    let refreshQueued = false;
    setSnapshot({ scope, payments: [], ready: false, error: "" });
    const refresh = (): void => {
      if (closed) return;
      if (inFlight) { refreshQueued = true; return; }
      window.clearTimeout(timer);
      window.clearTimeout(recoveryTimer);
      timer = window.setTimeout(() => {
        inFlight = true;
        controller = new AbortController();
        void loadReceivablesPaymentsInRange(owner, dateFrom, date, controller.signal).then(payments => {
          // A payment changed while reading; finish one catch-up read before
          // publishing totals. Focus/realtime events never cancel a healthy read.
          if (!closed && !refreshQueued) setSnapshot({ scope, payments, ready: true, error: "" });
        }).catch(error => {
          if (closed || controller?.signal.aborted || refreshQueued) return;
          console.warn("[Cuentas 2.1] Abonos pendientes de verificación: " + paymentTodayErrorDetails(error));
          setSnapshot(current => ({ scope, payments: current.scope === scope ? current.payments : [], ready: false,
            error: "No se pudo actualizar la información de abonos. Se reintentará automáticamente." }));
          recoveryTimer = window.setTimeout(refresh, 15_000);
        }).finally(() => {
          inFlight = false;
          controller = undefined;
          if (!closed && refreshQueued) { refreshQueued = false; refresh(); }
        });
      }, 150);
    };
    refreshRef.current = refresh;
    refresh();
    const channel = supabase?.channel(`cxc-v21-payments-today-${owner}-${dateFrom}-${date}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "payments_cloud", filter: `user_id=eq.${owner}` }, refresh)
      .subscribe(status => { if (status === "SUBSCRIBED") refresh(); });
    const poll = window.setInterval(refresh, 60_000);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    return () => {
      closed = true;
      controller?.abort();
      window.clearTimeout(timer);
      window.clearTimeout(recoveryTimer);
      window.clearInterval(poll);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      if (channel) void supabase?.removeChannel(channel);
      if (refreshRef.current === refresh) refreshRef.current = () => {};
    };
  }, [owner, date, dateFrom, scope]);

  useEffect(() => {
    const previous = previousSignature.current;
    previousSignature.current = { scope, signature };
    if (previous.scope === scope && previous.signature !== signature) refreshRef.current();
  }, [scope, signature]);

  if (!owner) return { payments: recentPayments, ready: true, error: "", retry: () => {} };
  const current = snapshot.scope === scope ? snapshot : { payments: [], ready: false, error: "" };
  return { ...current, retry: () => refreshRef.current() };
}
