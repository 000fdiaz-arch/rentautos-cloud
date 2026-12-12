import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "../../lib/supabase";
import { readRoutePaymentReviews } from "./routePaymentReviewData";
import type { RoutePaymentReview } from "./routePaymentReview";

type Snapshot = { key: string; rows: RoutePaymentReview[]; status: "loading" | "ready" | "error"; failure?: string };
export type RoutePaymentReviewRead = Snapshot & { refresh: () => Promise<void> };

// The owner-wide read does not depend on the portfolio configuration. Start it
// alongside that configuration; the gate filters the result before display.
export function useRoutePaymentReviews(owner: string | null | undefined, identity: string, active = true): RoutePaymentReviewRead {
  const key = `${owner ?? ""}:${identity}`;
  const enabled = Boolean(active && owner && supabase);
  const [snapshot, setSnapshot] = useState<Snapshot>({ key: "", rows: [], status: "loading" });
  const refreshRef = useRef<() => Promise<void>>(async () => {});
  useEffect(() => {
    if (!enabled || !owner) return;
    let stopped = false, running = false, queued = false;
    let controller: AbortController | undefined;
    let timer: number | undefined;
    setSnapshot({ key, rows: [], status: "loading" });
    const refresh = async () => {
      if (stopped) return;
      if (running) { queued = true; return; }
      running = true; controller = new AbortController();
      try {
        const rows = await readRoutePaymentReviews(owner, AbortSignal.any([controller.signal, AbortSignal.timeout(25000)]));
        // Changes received during the read require a catch-up before opening
        // the gate. An older empty response must not unlock the workspace.
        if (!stopped && !queued) setSnapshot({ key, rows, status: "ready" });
      } catch (failure) {
        if (!stopped && !queued && !controller.signal.aborted) {
          const error = failure as { code?: string; message?: string; name?: string };
          const category = /timeout|abort/i.test(`${error?.name} ${error?.message}`) ? "timeout" : /jwt|auth|token|permission/i.test(error?.message ?? "") ? "access" : "read";
          const code = String(error?.code ?? "unknown").replace(/[^a-zA-Z0-9_]/g, "").slice(0, 24);
          console.warn(`[Cuentas 2.1] Revisión de pagos sin comprobar: ${category}; code=${code}`);
          setSnapshot(current => ({ key, rows: current.key === key ? current.rows : [], status: "error", failure: `${category}:${code}` }));
        }
      } finally {
        running = false;
        if (!stopped && queued) { queued = false; void refresh(); }
      }
    };
    refreshRef.current = refresh;
    const changed = () => {
      window.clearTimeout(timer);
      if (running) { queued = true; return; }
      timer = window.setTimeout(() => { void refresh(); }, 200);
    };
    void refresh();
    let channel = supabase?.channel(`cxc-v21-route-payments:${owner}:${identity}`);
    for (const table of ["payments_cloud", "route_payment_reports", "active_route_items_cloud", "cxc_v21_route_payment_decisions", "receivables_portfolios_cloud"]) {
      channel = channel?.on("postgres_changes", { event: "*", schema: "public", table, filter: `user_id=eq.${owner}` }, changed);
    }
    channel?.subscribe();
    const interval = window.setInterval(changed, 20000);
    window.addEventListener("focus", changed); window.addEventListener("online", changed); window.addEventListener("storage", changed);
    return () => { stopped = true; controller?.abort(); window.clearTimeout(timer); window.clearInterval(interval);
      window.removeEventListener("focus", changed); window.removeEventListener("online", changed); window.removeEventListener("storage", changed);
      if (refreshRef.current === refresh) refreshRef.current = async () => {};
      if (channel) void supabase?.removeChannel(channel); };
  }, [enabled, owner, key, identity]);
  const refresh = useCallback(() => refreshRef.current(), []);
  return { ...(snapshot.key === key ? snapshot : { key, rows: [], status: "loading" as const }), refresh };
}
