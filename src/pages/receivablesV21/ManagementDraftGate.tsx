import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useManagementActivity } from "./ManagementActivityGuard";
import { createManagementDraftStore, type ManagementDraftStore } from "./managementDraftStore";
import { draftUnloadBackup, readManagementDrafts, saveManagementDraft } from "./managementDraftData";
import { describeManagementDraft, mergeDraftCopies, readLocalDrafts, writeLocalDraft, type DraftIdentity, type DraftSection, type ManagementDraft } from "./managementDraftModel";
import "./managementDraft.css";

const Context = createContext<ManagementDraftStore | null>(null);
export function useManagementDraft() {
  const store = useContext(Context);
  useSyncExternalStore(store?.subscribe ?? (() => () => {}), store?.revision ?? (() => 0));
  return store;
}
export function useManagementDraftSection(key: string, value: DraftSection, ready: boolean, restore: (value: unknown) => boolean | void) {
  const store = useManagementDraft(), activity = useManagementActivity(), latest = useRef({ value, ready, restore }); latest.current = { value, ready, restore };
  const initialized = useRef(false);
  useLayoutEffect(() => {
    if (!store || !latest.current.ready) return;
    if (store.recovery && !store.hasRecovered("workspace") && key !== "workspace") return;
    store.setGeneration(activity?.generation() ?? null);
    const original = store.recovery?.data.sections[key];
    const saved = original && !store.hasRecovered(key) ? original : !initialized.current && store.sections[key]?.pending ? store.sections[key] : null;
    initialized.current = true;
    if (saved) {
      if (latest.current.restore(saved.value) !== false) store.recovered(key); return;
    }
    store.update(key, latest.current.value);
  });
}
const errorMessage = (e: unknown) => (e as { message?: string })?.message ?? "No se pudieron recuperar los borradores de la cuenta.";
export function ManagementDraftGate({ owner, actor, portfolio, children }: DraftIdentity & { children: ReactNode }) {
  const identity = useMemo(() => ({ owner, actor, portfolio }), [owner, actor, portfolio]), activity = useManagementActivity();
  const [revision, setRevision] = useState(0), [phase, setPhase] = useState<"loading" | "choose" | "active">("loading");
  const [choices, setChoices] = useState<ManagementDraft[]>([]), [readError, setReadError] = useState(""), [backupError, setBackupError] = useState(false);
  const [attempt, setAttempt] = useState(0), [resuming, setResuming] = useState(false), [clearedChoice, setClearedChoice] = useState<string | null>(null);
  const phaseRef = useRef(phase); phaseRef.current = phase;
  const pending = useRef(new Map<string, ManagementDraft>()), uploading = useRef(false), stopped = useRef(false), timer = useRef(0);
  const pumpRef = useRef<() => void>(() => {}), activityRef = useRef(activity); activityRef.current = activity;
  const store = useMemo(() => createManagementDraftStore(identity, () => setRevision(v => v + 1), row => {
    pending.current.set(row.id, row); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => pumpRef.current(), 500);
  }), [identity]);
  pumpRef.current = () => {
    if (uploading.current || stopped.current || !pending.current.size) return;
    uploading.current = true;
    void (async () => {
      try { while (!stopped.current && pending.current.size) {
        const row = pending.current.values().next().value!; pending.current.delete(row.id);
        try { const saved = await saveManagementDraft(row); writeLocalDraft(saved); if (!stopped.current) setBackupError(false); }
        catch { if (!pending.current.has(row.id)) pending.current.set(row.id, row); if (!stopped.current) setBackupError(true); break; }
      } } finally { uploading.current = false; }
    })();
  };
  useEffect(() => {
    let closed = false; const controller = new AbortController();
    let local: ManagementDraft[] = [];
    try { local = readLocalDrafts(identity); const found = mergeDraftCopies(local); if (found.length) { setChoices(found); setPhase("choose"); } }
    catch { setReadError("No se pudo leer el respaldo de este equipo."); }
    void readManagementDrafts(identity, AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)])).then(remote => {
      if (closed) return;
      for (const row of remote) { try { writeLocalDraft(row); } catch { /* Keep the cloud recovery available. */ } }
      const found = mergeDraftCopies([...local, ...remote]); setChoices(found); setReadError("");
      if (phaseRef.current !== "active") { if (found.length) setPhase("choose"); else { store.enable(); setPhase("active"); } }
    }).catch(e => { if (!closed) { setReadError(errorMessage(e)); if (phaseRef.current !== "active") setPhase("choose"); } });
    return () => { closed = true; controller.abort(); };
  }, [identity, store, attempt]);
  useEffect(() => {
    stopped.current = false; const unload = draftUnloadBackup();
    const flush = () => { store.flush(); pumpRef.current(); for (const row of pending.current.values()) unload.send(row); if (store.latest) unload.send(store.latest); };
    const wake = () => pumpRef.current();
    const visibility = () => { if (document.visibilityState === "hidden") flush(); };
    const retry = window.setInterval(wake, 15_000);
    window.addEventListener("pagehide", flush); window.addEventListener("online", wake); window.addEventListener("focus", wake); document.addEventListener("visibilitychange", visibility);
    return () => { flush(); stopped.current = true; window.clearInterval(retry); window.clearTimeout(timer.current); unload.dispose();
      window.removeEventListener("pagehide", flush);window.removeEventListener("online", wake);window.removeEventListener("focus", wake);document.removeEventListener("visibilitychange", visibility); };
  }, [store]);
  useEffect(()=>{
    try{const available=store.list(choices);if(available.map(v=>`${v.id}:${v.sequence}`).join()!==choices.map(v=>`${v.id}:${v.sequence}`).join())setChoices(available);}catch{/* A storage failure must not erase the visible recovery choices. */}
  },[revision,store]);
  const resume = async (row: ManagementDraft) => {
    setResuming(true);
    try {
      const session = await activityRef.current?.recoverDraft();
      const old = row.data.generation, current = session?.generation ?? null;
      if (old && current && (old.all !== current.all || old.scope !== current.scope) && clearedChoice !== row.id) { setClearedChoice(row.id); return; }
      store.recover(row, current); setPhase("active"); setReadError("");
    } catch (e) { setReadError(errorMessage(e)); } finally { setResuming(false); }
  };
  const preview = (row: ManagementDraft) => {
    const workspace = row.data.sections.workspace?.value as { changes?: Record<string, unknown>; navigation?: { unitId?: string } } | undefined;
    const unit = workspace?.navigation?.unitId || Object.values(row.data.sections).find(v => v.unitId)?.unitId;
    return unit ? `Unidad ${unit}` : "Gestión pendiente";
  };
  void revision;
  return <Context.Provider value={store}>{children}
    {phase !== "active" || store.recoveryError ? <div className="cxc-draft-overlay"><section className="cxc-draft-dialog" role="dialog" aria-modal="true" aria-label="Retomar gestión pendiente" data-cxc-draft-recovery>
      <h2>{phase === "loading" ? "Comprobando gestiones pendientes…" : "Gestiones pendientes guardadas"}</h2>
      {phase === "choose" ? <p>Puedes retomar los cambios y formularios que dejaste abiertos. Las rutas pendientes se recuperan para revisarlas antes de enviarlas.</p> : null}
      {readError ? <p role="alert">{readError}</p> : null}
      {store.recoveryError ? <p role="alert">{store.recoveryError}</p> : null}
      {(store.recoveryError && store.latest ? [store.latest] : choices).map(row => <article key={row.id} className="cxc-draft-choice"><strong>{preview(row)}</strong><small>{new Date(row.updatedAt).toLocaleString("es-PA")}</small>
        <details><summary>Ver cambios guardados</summary><dl>{describeManagementDraft(row).map((field,index) => <div key={index}><dt>{field.label}</dt><dd>{field.value}</dd></div>)}</dl></details>
        {clearedChoice === row.id ? <p role="alert">Esta cartera se limpió mientras la gestión estaba cerrada. El borrador se conservó. Revisa los cambios antes de retomarlos sobre la cartera actual.</p> : null}
        <button type="button" disabled={resuming || Boolean(store.recoveryError)} onClick={() => void resume(row)}>{resuming ? "Recuperando…" : clearedChoice === row.id ? "Retomar sobre la cartera actual" : "Retomar gestión"}</button>
      </article>)}
      {phase === "choose" || store.recoveryError ? <div className="cxc-draft-actions">{readError ? <button type="button" onClick={() => { setPhase("loading"); setAttempt(v => v + 1); }}>Reintentar</button> : null}
        <button type="button" onClick={() => { if (store.recoveryError) store.deferRecovery(); else store.enable(); setPhase("active"); }}>Continuar sin retomar</button></div> : null}
    </section></div> : <aside className="cxc-draft-status" aria-live="polite">
      {store.error ? <span role="alert">{store.error}</span> : store.pending ? <span>{backupError ? "Borrador guardado en este equipo. Respaldo en la cuenta pendiente." : "Cambios pendientes protegidos."}</span> : null}
      {choices.length ? <button type="button" disabled={store.pending} onClick={() => { setChoices(store.list(choices)); setPhase("choose"); }}>Ver gestiones guardadas</button> : null}
    </aside>}
  </Context.Provider>;
}
