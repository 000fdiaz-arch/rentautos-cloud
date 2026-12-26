import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { supabase } from "../../lib/supabase";
import { isLocalContactCopy } from "./contactCopyMode";
import { completeNavigation, readNavigation, saveNavigation } from "./navigationCloudData";
import { createNavigationSync, type NavigationSyncStatus } from "./navigationSync";
import { NAVIGATION_EPOCH, RECEIVABLES_VIEW_CHANGED, receivablesViewKey } from "./receivablesViewStorage";
import { NavigationLiveContext, type NavigationConsumer } from "./navigationLiveContext";
import { ManagementActivityGuard, MANAGEMENT_TEXT_INPUT_SELECTOR } from "./ManagementActivityGuard";
import { ManagementDraftGate } from "./ManagementDraftGate";
import { SundayUnitReservations } from "./SundayUnitReservations";

export function ReceivablesNavigationGate({ owner, actor, email, portfolio, children, editable = true }: {
  owner?: string | null; actor?: string; email?: string; portfolio: string; children: ReactNode; editable?: boolean;
}) {
  const date = NAVIGATION_EPOCH;
  const key = receivablesViewKey(owner, actor, email, portfolio, date);
  const enabled = Boolean(owner && actor && supabase && !isLocalContactCopy());
  const [read, setRead] = useState({ key: "", status: "loading" });
  const [syncStatus, setSyncStatus] = useState<NavigationSyncStatus>("saved");
  const [attempt, setAttempt] = useState(0);
  const [retrySave, setRetrySave] = useState<() => void>(() => () => {});
  const consumer = useRef<NavigationConsumer | null>(null);
  const resume = useRef<() => void>(() => {});
  const liveContext = useMemo(() => ({
    register: (storageKey: string, value: NavigationConsumer) => {
      if (storageKey !== key) return () => {};
      consumer.current = value; resume.current();
      return () => { if (consumer.current === value) consumer.current = null; };
    },
    resume: () => resume.current()
  }), [key]);
  useEffect(() => {
    if (!enabled || !owner || !actor) return;
    let stopped = false;
    const controller = new AbortController();
    setRead({ key, status: "loading" }); setSyncStatus("saved");
    const editing = () => document.activeElement?.matches(MANAGEMENT_TEXT_INPUT_SELECTOR)
      || Boolean(document.querySelector("[role='dialog'],dialog[open],details.ar-optional-collection.is-optional[open]"));
    const sync = createNavigationSync({ owner, actor, portfolio, date }, key, { read: readNavigation, save: saveNavigation, complete: completeNavigation }, setSyncStatus, {
      canApply: rows => !editing() && Boolean(consumer.current?.canApply(rows)),
      canComplete: () => !editing() && Boolean(consumer.current?.canComplete?.() ?? consumer.current?.canApply([])),
      apply: rows => consumer.current?.apply(rows),
      completion: () => consumer.current?.completion?.() ?? null,
      completed: id => consumer.current?.completed?.(id)
    });
    resume.current = sync.resume;
    setRetrySave(() => sync.retry);
    const changed = (event: Event) => {
      const detail = (event as CustomEvent<{ key: string; value: unknown }>).detail;
      if (detail) sync.changed(detail.key, detail.value);
    };
    window.addEventListener(RECEIVABLES_VIEW_CHANGED, changed);
    window.addEventListener("online", sync.retry);
    window.addEventListener("focus", sync.retry);
    const refresh = () => { if (!stopped) void sync.refresh(AbortSignal.any([controller.signal, AbortSignal.timeout(25_000)])); };
    const resumeInteraction = () => { if (!stopped) sync.resume(); };
    const blur = () => { window.setTimeout(resumeInteraction, 0); };
    window.addEventListener("focus", refresh); window.addEventListener("online", refresh); window.addEventListener("focusout", blur);
    window.addEventListener("toggle", resumeInteraction, true);
    const liveTimer = window.setInterval(refresh, 60_000);
    const channel = supabase?.channel(`cxc-navigation:${owner}:${actor}:${portfolio}:${date}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "cxc_v21_navigation_cloud", filter: `actor_id=eq.${actor}` }, payload => {
        const row = payload.new as { user_id?: string; navigation_date?: string; portfolio_id?: string };
        if (row.user_id === owner && row.navigation_date === date && row.portfolio_id === portfolio) refresh();
      }).subscribe(state => { if (state === "SUBSCRIBED") refresh(); });
    const timer = window.setInterval(sync.retry, 10_000);
    void sync.start(AbortSignal.any([controller.signal, AbortSignal.timeout(25_000)]))
      .then(() => { if (!stopped) setRead({ key, status: "ready" }); })
      .catch(() => { if (!stopped) setRead({ key, status: "error" }); });
    return () => { stopped = true; controller.abort(); sync.stop(); resume.current = () => {}; window.clearInterval(timer); window.clearInterval(liveTimer);
      window.removeEventListener("focus", refresh); window.removeEventListener("online", refresh); window.removeEventListener("focusout", blur);
      window.removeEventListener("toggle", resumeInteraction, true);
      if (channel) void supabase?.removeChannel(channel);
      window.removeEventListener(RECEIVABLES_VIEW_CHANGED, changed); window.removeEventListener("online", sync.retry); window.removeEventListener("focus", sync.retry); };
  }, [enabled, key, owner, actor, portfolio, date, attempt]);
  if (!enabled) return children;
  if (read.key !== key || read.status !== "ready") return <section className="panel" aria-label="Recorrido de cobranza">
    {read.key === key && read.status === "error" ? <><p role="alert">No se pudo recuperar tu posición del recorrido.</p><button type="button" onClick={() => setAttempt(value => value + 1)}>Reintentar</button></>
      : <p role="status">Recuperando tu posición del recorrido…</p>}
  </section>;
  const workspace = <NavigationLiveContext.Provider value={liveContext}>{children}{syncStatus !== "saved" ? <div role="status" style={{ position: "fixed", bottom: 8, right: 12, zIndex: 60, maxWidth: "calc(100vw - 24px)", padding: "6px 10px", background: "#fff", color: "#334155", border: "1px solid #cbd5e1", borderRadius: 8, fontSize: 12, pointerEvents: syncStatus === "error" ? "auto" : "none" }}>
    {syncStatus === "saving" ? "Guardando posición…" : syncStatus === "conflict" || syncStatus === "deferred" ? "Hay un avance de otro equipo. Se aplicará al terminar la gestión actual."
      : <>Posición pendiente de sincronizar. <button type="button" onClick={retrySave}>Reintentar</button></>}
  </div> : null}</NavigationLiveContext.Provider>;
  return owner && actor && owner !== "local" ? <ManagementActivityGuard owner={owner} actor={actor} portfolio={portfolio} editable={editable}>
    <SundayUnitReservations owner={owner} actor={actor} portfolio={portfolio}>
    <ManagementDraftGate owner={owner} actor={actor} portfolio={portfolio} editable={editable}>{workspace}</ManagementDraftGate>
    </SundayUnitReservations>
  </ManagementActivityGuard> : workspace;
}
