import { useCallback, useEffect, useRef, useState } from "react";
import {
  applyRouteReportDelta,
  loadRoutePaymentReports,
  routeReportDeltaFromPayload,
  type RoutePaymentReport
} from "../../cloud/routeReportCloudData";
import { supabase } from "../../lib/supabase";

export default function useRouteReviewNotifications(dataOwnerUserId?: string | null) {
  const [reports, setReports] = useState<RoutePaymentReport[]>([]);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const mutationVersion = useRef(0);
  const keepNotifiedReport = useCallback((report: RoutePaymentReport) => (
    report.status === "review"
    || (Boolean(report.bank_confirmed_visually_at) && !report.bank_settled_payment_id)
  ), []);
  const upsertRouteReviewReport = useCallback((report: RoutePaymentReport) => {
    mutationVersion.current += 1;
    setReports((current) => applyRouteReportDelta(current, { id: report.id, report }).filter(keepNotifiedReport));
  }, [keepNotifiedReport]);
  const removeRouteReviewReport = useCallback((reportId: string) => {
    mutationVersion.current += 1;
    setReports((current) => current.filter((report) => report.id !== reportId));
  }, []);

  useEffect(() => {
    let active = true;
    let reloadSequence = 0;

    async function reload(): Promise<void> {
      if (!dataOwnerUserId) {
        if (active) {
          setReports([]);
          setReady(true);
        }
        return;
      }
      const requestSequence = ++reloadSequence;
      while (active && requestSequence === reloadSequence) {
        const requestVersion = mutationVersion.current;
        try {
          const next = await loadRoutePaymentReports(dataOwnerUserId, { reviewRelevantOnly: true });
          if (!active || requestSequence !== reloadSequence) return;
          // A report may have been created, confirmed or removed while the
          // snapshot was in flight. Read again instead of overwriting it.
          if (requestVersion !== mutationVersion.current) continue;
          setReports(next.filter(keepNotifiedReport));
          setError("");
          setReady(true);
          return;
        } catch (cause) {
          if (!active || requestSequence !== reloadSequence) return;
          console.error("No se pudieron cargar los pagos de ruta en revisión.", cause);
          setError("No se pudieron sincronizar los pagos de Ruta en calle.");
          return;
        }
      }
    }

    setReady(false);
    void reload();
    if (!dataOwnerUserId || !supabase) return () => { active = false; };

    const channel = supabase
      .channel(`payments-route-reviews-${dataOwnerUserId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "route_payment_reports", filter: `user_id=eq.${dataOwnerUserId}` },
        (payload) => {
          const delta = routeReportDeltaFromPayload(payload);
          if (!delta) {
            void reload();
            return;
          }
          mutationVersion.current += 1;
          setReports((current) => applyRouteReportDelta(current, delta).filter(keepNotifiedReport));
        }
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") void reload();
      });

    const reloadWhenVisible = (): void => {
      if (!document.hidden) void reload();
    };
    window.addEventListener("focus", reloadWhenVisible);
    window.addEventListener("online", reloadWhenVisible);
    document.addEventListener("visibilitychange", reloadWhenVisible);

    return () => {
      active = false;
      window.removeEventListener("focus", reloadWhenVisible);
      window.removeEventListener("online", reloadWhenVisible);
      document.removeEventListener("visibilitychange", reloadWhenVisible);
      void supabase?.removeChannel(channel);
    };
  }, [dataOwnerUserId, keepNotifiedReport]);

  return { routeReviewReports: reports, routeReviewError: error, routeReviewReady: ready, upsertRouteReviewReport, removeRouteReviewReport };
}
