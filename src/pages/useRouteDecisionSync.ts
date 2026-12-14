import { useCallback, useEffect, useRef } from "react";
import { ROUTE_DECISION_SAVED, ROUTE_DECISION_STORAGE_KEY } from "../routeDecisionUpdates";

const RECHECK_MS = 15_000;

// Realtime is primary; visible tabs also reconcile missed notifications.
// Serialize refreshes and catch up if a decision arrives during an older read.
export function useRouteDecisionSync(owner: string | null | undefined, refresh: () => Promise<unknown>): () => void {
  const latestRefresh = useRef(refresh);
  latestRefresh.current = refresh;
  const requestRef = useRef<() => void>(() => {});
  useEffect(() => {
    if (!owner) return;
    let stopped = false, running = false, queued = false;
    const visible = () => document.visibilityState !== "hidden" && navigator.onLine !== false;
    const request = async () => {
      if (stopped || !visible()) return;
      if (running) { queued = true; return; }
      running = true;
      try { await latestRefresh.current(); }
      catch (error) { console.warn("No se pudo actualizar la decisión de ruta.", error); }
      finally {
        running = false;
        if (queued && !stopped) { queued = false; void request(); }
      }
    };
    const changed = () => { void request(); };
    const saved = (event: Event) => {
      if ((event as CustomEvent<{ owner: string }>).detail?.owner === owner) changed();
    };
    const stored = (event: StorageEvent) => {
      if (event.key !== ROUTE_DECISION_STORAGE_KEY || !event.newValue) return;
      try { if (JSON.parse(event.newValue).owner === owner) changed(); } catch { /* Ignore unrelated/invalid notifications. */ }
    };
    requestRef.current = changed;
    const timer = window.setInterval(() => { if (!running) changed(); }, RECHECK_MS);
    window.addEventListener("focus", changed);
    window.addEventListener("online", changed);
    window.addEventListener(ROUTE_DECISION_SAVED, saved);
    window.addEventListener("storage", stored);
    document.addEventListener("visibilitychange", changed);
    return () => {
      stopped = true;
      requestRef.current = () => {};
      window.clearInterval(timer);
      window.removeEventListener("focus", changed);
      window.removeEventListener("online", changed);
      window.removeEventListener(ROUTE_DECISION_SAVED, saved);
      window.removeEventListener("storage", stored);
      document.removeEventListener("visibilitychange", changed);
    };
  }, [owner]);
  return useCallback(() => requestRef.current(), []);
}
