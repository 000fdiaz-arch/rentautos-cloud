import { useEffect, useState, type ReactNode } from "react";
import { getBusinessDateKey } from "../../billing";
import { supabase } from "../../lib/supabase";
import { isLocalContactCopy } from "./contactCopyMode";
import { readNavigation, saveNavigation } from "./navigationCloudData";
import { createNavigationSync, type NavigationSyncStatus } from "./navigationSync";
import { RECEIVABLES_VIEW_CHANGED, receivablesViewKey } from "./receivablesViewStorage";

export function ReceivablesNavigationGate({ owner, actor, email, portfolio, children }: {
  owner?: string | null; actor?: string; email?: string; portfolio: string; children: ReactNode;
}) {
  const [date, setDate] = useState(() => getBusinessDateKey());
  const key = receivablesViewKey(owner, actor, email, portfolio, date);
  const enabled = Boolean(owner && actor && supabase && !isLocalContactCopy());
  const [read, setRead] = useState({ key: "", status: "loading" });
  const [syncStatus, setSyncStatus] = useState<NavigationSyncStatus>("saved");
  const [attempt, setAttempt] = useState(0);
  const [retrySave, setRetrySave] = useState<() => void>(() => () => {});
  useEffect(() => {
    if (!enabled) return;
    const updateDate = () => setDate(getBusinessDateKey());
    const timer = window.setInterval(updateDate, 30_000);
    window.addEventListener("focus", updateDate);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", updateDate); };
  }, [enabled]);
  useEffect(() => {
    if (!enabled || !owner || !actor) return;
    let stopped = false;
    const controller = new AbortController();
    setRead({ key, status: "loading" }); setSyncStatus("saved");
    const sync = createNavigationSync({ owner, actor, portfolio, date }, key, { read: readNavigation, save: saveNavigation }, setSyncStatus);
    setRetrySave(() => sync.retry);
    const changed = (event: Event) => {
      const detail = (event as CustomEvent<{ key: string; value: unknown }>).detail;
      if (detail) sync.changed(detail.key, detail.value);
    };
    window.addEventListener(RECEIVABLES_VIEW_CHANGED, changed);
    window.addEventListener("online", sync.retry);
    window.addEventListener("focus", sync.retry);
    const timer = window.setInterval(sync.retry, 10_000);
    void sync.start(AbortSignal.any([controller.signal, AbortSignal.timeout(25_000)]))
      .then(() => { if (!stopped) setRead({ key, status: "ready" }); })
      .catch(() => { if (!stopped) setRead({ key, status: "error" }); });
    return () => { stopped = true; controller.abort(); sync.stop(); window.clearInterval(timer);
      window.removeEventListener(RECEIVABLES_VIEW_CHANGED, changed); window.removeEventListener("online", sync.retry); window.removeEventListener("focus", sync.retry); };
  }, [enabled, key, owner, actor, portfolio, date, attempt]);
  if (!enabled) return children;
  if (read.key !== key || read.status !== "ready") return <section className="panel" aria-label="Recorrido de cobranza">
    {read.key === key && read.status === "error" ? <><p role="alert">No se pudo recuperar tu posición del recorrido.</p><button type="button" onClick={() => setAttempt(value => value + 1)}>Reintentar</button></>
      : <p role="status">Recuperando tu posición del recorrido…</p>}
  </section>;
  return <>{children}{syncStatus !== "saved" ? <div role="status" style={{ position: "fixed", bottom: 8, right: 12, zIndex: 60, maxWidth: "calc(100vw - 24px)", padding: "6px 10px", background: "#fff", color: "#334155", border: "1px solid #cbd5e1", borderRadius: 8, fontSize: 12 }}>
    {syncStatus === "saving" ? "Guardando posición…" : syncStatus === "conflict" ? "El recorrido cambió en otro equipo. Recarga para retomarlo."
      : <>Posición pendiente de sincronizar. <button type="button" onClick={retrySave}>Reintentar</button></>}
  </div> : null}</>;
}
