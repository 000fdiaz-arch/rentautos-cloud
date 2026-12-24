import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "../../lib/supabase";
import { readRoutePaymentReviews } from "./routePaymentReviewData";
import type { RoutePaymentReview } from "./routePaymentReview";

// stale retains a successful read for this exact account/identity. It is never
// an empty fallback for an initial failure, and it never clears known reviews.
type Snapshot = { key: string; rows: RoutePaymentReview[]; status: "loading" | "ready" | "stale" | "error"; failure?: string };
export type RoutePaymentReviewRead = Snapshot & { refresh: () => Promise<void> };

function isTemporaryReadFailure(error: { code?: string; message?: string; name?: string; details?: string; status?: number }): boolean {
  const code = String(error?.code ?? "");
  const message = `${error?.name ?? ""} ${error?.message ?? ""} ${error?.details ?? ""}`;
  if (/^(42501|28\w*|PGRST30[123])$/.test(code) || [401, 403].includes(error?.status ?? 0)
    || /jwt|auth|token|permission|acceso denegado/i.test(message)) return false;
  return /^(08\w*|57014|57P0[123]|53300|PGRST00[012])$/.test(code)
    || [502, 503, 504].includes(error?.status ?? 0)
    || /timeout|timed out|abort|network|fetch|failed to load|connection|conexi[oó]n|sin internet|service unavailable|bad gateway/i.test(message);
}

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
    let recoveryTimer: number | undefined;
    let failures = 0;
    setSnapshot({ key, rows: [], status: "loading" });
    const refresh = async () => {
      if (stopped) return;
      if (running) { queued = true; return; }
      window.clearTimeout(timer);
      window.clearTimeout(recoveryTimer);
      running = true; controller = new AbortController();
      try {
        const rows = await readRoutePaymentReviews(owner, AbortSignal.any([controller.signal, AbortSignal.timeout(25000)]));
        // Changes received during the read require catch-up before an empty
        // response may unlock the workspace. Retain any observed obligations
        // meanwhile, even if the catch-up subsequently fails.
        if (!stopped && !queued) { failures = 0; setSnapshot({ key, rows, status: "ready" }); }
        else if (!stopped && rows.length) setSnapshot(current => ({ key, status: "ready",
          rows: [...new Map([...(current.key === key ? current.rows : []), ...rows]
            .map(row => [JSON.stringify([row.clientId, row.publishedAt]), row])).values()] }));
      } catch (failure) {
        if (!stopped && !queued && !controller.signal.aborted) {
          const error = failure as { code?: string; message?: string; name?: string; details?: string; status?: number };
          const temporary = isTemporaryReadFailure(error);
          const category = /timeout|abort/i.test(`${error?.name} ${error?.message}`) ? "timeout" : /jwt|auth|token|permission/i.test(error?.message ?? "") ? "access" : "read";
          const code = String(error?.code ?? "unknown").replace(/[^a-zA-Z0-9_]/g, "").slice(0, 24);
          console.warn(`[Cuentas 2.1] Revisión de pagos sin comprobar: ${category}; code=${code}`);
          setSnapshot(current => ({ key, rows: current.key === key ? current.rows : [],
            status: temporary && current.key === key && (current.status === "ready" || current.status === "stale") ? "stale" : "error",
            failure: `${category}:${code}` }));
          if (temporary) {
            failures++;
            recoveryTimer = window.setTimeout(revalidate, Math.min(2000 * 2 ** Math.min(failures - 1, 4), 20000));
          }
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
    // Focus and polling only request a fresh read; they do not invalidate a
    // healthy in-flight response. Database/storage changes still queue catch-up.
    const revalidate = () => {
      if (stopped || running || document.visibilityState === "hidden" || !navigator.onLine) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => { void refresh(); }, 200);
    };
    void refresh();
    let channel = supabase?.channel(`cxc-v21-route-payments:${owner}:${identity}`);
    for (const table of ["payments_cloud", "route_payment_reports", "active_route_items_cloud", "cxc_v21_route_payment_decisions", "receivables_portfolios_cloud"]) {
      channel = channel?.on("postgres_changes", { event: "*", schema: "public", table, filter: `user_id=eq.${owner}` }, changed);
    }
    channel?.subscribe();
    const interval = window.setInterval(revalidate, 20000);
    window.addEventListener("focus", revalidate); window.addEventListener("online", revalidate); window.addEventListener("pageshow", revalidate);
    document.addEventListener("visibilitychange", revalidate); window.addEventListener("storage", changed);
    return () => { stopped = true; controller?.abort(); window.clearTimeout(timer); window.clearTimeout(recoveryTimer); window.clearInterval(interval);
      window.removeEventListener("focus", revalidate); window.removeEventListener("online", revalidate); window.removeEventListener("pageshow", revalidate);
      document.removeEventListener("visibilitychange", revalidate); window.removeEventListener("storage", changed);
      if (refreshRef.current === refresh) refreshRef.current = async () => {};
      if (channel) void supabase?.removeChannel(channel); };
  }, [enabled, owner, key, identity]);
  const refresh = useCallback(() => refreshRef.current(), []);
  return { ...(snapshot.key === key ? snapshot : { key, rows: [], status: "loading" as const }), refresh };
}
