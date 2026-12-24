import { useCallback, useEffect, useRef, useState } from "react";
import {
  loadCloudPaymentHistoryPage, loadCloudPaymentHistorySummary,
  type PaymentHistoryPage, type PaymentHistoryQuery, type PaymentHistorySummary
} from "../../cloud/paymentHistoryCloudData";

const EMPTY_PAYMENTS: PaymentHistoryPage["payments"] = [];

export function useCloudPaymentHistory(owner: string | null | undefined, open: boolean, date: string, query: PaymentHistoryQuery, revision: unknown) {
  const [page, setPage] = useState<PaymentHistoryPage>({ payments: [], total: 0 });
  const [summary, setSummary] = useState<PaymentHistorySummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [refreshToken, setRefreshToken] = useState(0);
  const [offset, setOffset] = useState(0);
  const [readyKey, setReadyKey] = useState("");
  const queryKey = JSON.stringify(query);
  const scope = JSON.stringify([owner, date, queryKey, refreshToken]);
  const requestedScope = useRef("");
  const loadedScope = useRef("");

  // A changed query always starts at the first page. Cancellation prevents a slow
  // previous filter/owner response from replacing the current results.
  useEffect(() => {
    if (!owner || !open) return;
    const controller = new AbortController();
    requestedScope.current = scope;
    loadedScope.current = "";
    setLoading(true);
    setError("");
    setOffset(0);
    setReadyKey("");
    setPage({ payments: [], total: 0 });
    const timer = window.setTimeout(() => {
      void loadCloudPaymentHistoryPage(owner, date, JSON.parse(queryKey), 0, controller.signal)
        .then(result => {
          if (controller.signal.aborted) return;
          setPage(result);
          setReadyKey(scope);
          loadedScope.current = scope;
        })
        .catch(() => { if (!controller.signal.aborted) setError("No se pudo cargar el historial. Vuelve a intentar con Actualizar."); })
        .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, 200);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [owner, open, date, queryKey, scope, revision]);

  useEffect(() => {
    if (!owner || !open) return;
    const controller = new AbortController();
    setSummary(null);
    void loadCloudPaymentHistorySummary(owner, date, controller.signal)
      .then(result => { if (!controller.signal.aborted) setSummary(result); })
      .catch(() => { if (!controller.signal.aborted) setError("No se pudo cargar el resumen de pagos. Vuelve a intentar con Actualizar."); });
    return () => controller.abort();
  }, [owner, open, date, refreshToken, revision]);

  useEffect(() => {
    if (!owner || !open || offset === 0 || loadedScope.current !== scope) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    void loadCloudPaymentHistoryPage(owner, date, JSON.parse(queryKey), offset, controller.signal)
      .then(result => {
        if (controller.signal.aborted || requestedScope.current !== scope) return;
        setPage(current => ({ total: result.total, payments: [...new Map([...current.payments, ...result.payments].map(row => [row.id, row])).values()] }));
      })
      .catch(() => { if (!controller.signal.aborted) { setError("No se pudo cargar la siguiente página. Actualiza el historial para reintentar."); } })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [owner, open, date, scope, queryKey, offset]);

  const refresh = useCallback(() => setRefreshToken(value => value + 1), []);
  return {
    payments: readyKey === scope ? page.payments : EMPTY_PAYMENTS,
    total: readyKey === scope ? page.total : 0,
    summary, loading: loading || (!!owner && open && readyKey !== scope && !error), error, refresh,
    loadMore: () => { if (!loading && readyKey === scope) setOffset(page.payments.length); }
  };
}
