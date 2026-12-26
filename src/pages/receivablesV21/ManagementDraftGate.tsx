import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useManagementActivity } from "./ManagementActivityGuard";
import { createManagementDraftStore, type ManagementDraftStore } from "./managementDraftStore";
import { readManagementDrafts } from "./managementDraftData";
import { useManagementDraftBackup } from "./managementDraftBackup";
import { describeManagementDraft, mergeDraftCopies, readLocalDrafts, writeLocalDraft, type DraftIdentity, type DraftSection, type ManagementDraft } from "./managementDraftModel";
import "./managementDraft.css";
import { consumeReloadSnapshot, reloadDraftSnapshot } from "./automaticDraftRecovery";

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
export function ManagementDraftGate({ owner, actor, portfolio, children, editable = true }: DraftIdentity & { children: ReactNode; editable?: boolean }) {
  const identity = useMemo(() => ({ owner, actor, portfolio }), [owner, actor, portfolio]), activity = useManagementActivity();
  const [revision, setRevision] = useState(0), [phase, setPhase] = useState<"loading" | "choose" | "active">("active");
  const [choices, setChoices] = useState<ManagementDraft[]>([]), [readError, setReadError] = useState("");
  const [attempt, setAttempt] = useState(0), [resuming, setResuming] = useState(false), [clearedChoice, setClearedChoice] = useState<string | null>(null);
  const phaseRef = useRef(phase); phaseRef.current = phase;
  const backup = useManagementDraftBackup(owner, actor), backupError = backup?.error ?? false, backupRevision = backup?.revision() ?? 0;
  const activityRef = useRef(activity); activityRef.current = activity;
  const workspaceHost = useRef<HTMLDivElement>(null);
  const store = useMemo(() => createManagementDraftStore(identity, () => setRevision(v => v + 1), row => backup?.enqueue(row), editable ? reloadDraftSnapshot(identity) : null), [identity, backup, editable]);
  useLayoutEffect(() => { if (workspaceHost.current) workspaceHost.current.inert = Boolean(store.automaticRecovery); });
  const automaticRecovery = store.automaticRecovery;
  useEffect(() => {
    if (!automaticRecovery) return;
    // Readiness, reservation acquisition and refresh can all stall. Keep the
    // original copy for manual review and never replay it after this deadline.
    const timer = window.setTimeout(() => {
      if (store.automaticRecovery?.id === automaticRecovery.id)
        store.deferAutomaticRecovery("La recuperación tardó demasiado. El borrador sigue guardado; puedes continuar y revisarlo en Ver gestiones guardadas.");
    }, 20_000);
    return () => window.clearTimeout(timer);
  }, [store, automaticRecovery]);
  useEffect(() => { consumeReloadSnapshot(identity); }, [identity]);
  useEffect(() => {
    let closed = false; const controller = new AbortController();
    // Recovery is optional: keep protecting new work while older copies load.
    store.enable();
    let local: ManagementDraft[] = [];
    try { local = readLocalDrafts(identity); setChoices(store.list(local)); }
    catch { setReadError("No se pudo leer el respaldo de este equipo."); }
    void readManagementDrafts(identity, AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)])).then(remote => {
      if (closed) return;
      for (const row of remote) { backup?.acknowledge(row); try { writeLocalDraft(row); } catch { /* Keep the cloud recovery available. */ } }
      let currentLocal = local; try { currentLocal = readLocalDrafts(identity); } catch { /* Retain the first local read. */ }
      const found = mergeDraftCopies([...local, ...currentLocal, ...remote]).filter(row => row.id !== store.latest?.id); setChoices(found); setReadError("");
      if (phaseRef.current !== "active") { if (found.length) setPhase("choose"); else { store.enable(); setPhase("active"); } }
    }).catch(e => { if (!closed) { setReadError(errorMessage(e)); if (phaseRef.current !== "active") setPhase("choose"); } });
    return () => { closed = true; controller.abort(); };
  }, [identity, store, attempt, backup]);
  useEffect(() => () => { store.flush(); backup?.flush(); }, [store, backup]);
  useEffect(()=>{
    try{const available=store.list(choices);if(available.map(v=>`${v.id}:${v.sequence}`).join()!==choices.map(v=>`${v.id}:${v.sequence}`).join())setChoices(available);}catch{/* A storage failure must not erase the visible recovery choices. */}
  },[revision,store,backupRevision]);
  const resume = async (row: ManagementDraft) => {
    setResuming(true);
    try {
      const session = await activityRef.current?.recoverDraft();
      const old = row.data.generation, current = session?.generation ?? null;
      if (old && current && (old.all !== current.all || old.scope !== current.scope) && clearedChoice !== row.id) { setClearedChoice(row.id); return; }
      store.recover(row, current);
      // Back up the recovered writer and its reset generation immediately, rather
      // than leaving another device to see only the pre-recovery source copy.
      backup?.flush();
      setPhase("active"); setReadError("");
    } catch (e) { setReadError(errorMessage(e)); } finally { setResuming(false); }
  };
  const preview = (row: ManagementDraft) => {
    const workspace = row.data.sections.workspace?.value as { changes?: Record<string, unknown>; navigation?: { unitId?: string } } | undefined;
    const unit = workspace?.navigation?.unitId || Object.values(row.data.sections).find(v => v.unitId)?.unitId;
    return unit ? `Unidad ${unit}` : "Gestión pendiente";
  };
  void revision;
  return <Context.Provider value={store}>
    <div ref={workspaceHost} className="cxc-draft-workspace" aria-busy={Boolean(store.automaticRecovery)}>{children}</div>
    {store.automaticRecovery ? <aside className="cxc-auto-recovery" role="status" data-cxc-draft-recovery>
      <span>Recuperando checks y notas pendientes…</span>
      <button type="button" onClick={() => store.deferAutomaticRecovery()}>Continuar sin recuperar</button>
    </aside> : null}
    {phase !== "active" || store.recoveryError ? <div className="cxc-draft-overlay"><section className="cxc-draft-dialog" role="dialog" aria-modal="true" aria-label="Retomar gestión pendiente" data-cxc-draft-recovery>
      <h2>{phase === "loading" ? "Comprobando gestiones pendientes…" : "Gestiones pendientes guardadas"}</h2>
      {phase === "choose" ? <p>Puedes retomar los cambios y formularios que dejaste abiertos. Las rutas pendientes se recuperan para revisarlas antes de enviarlas.</p> : null}
      {phase === "choose" ? <p>Los borradores de este equipo se respaldan automáticamente al tener conexión, aunque no los retomes.</p> : null}
      {backupError ? <p role="status">Respaldo pendiente. Los cambios siguen guardados en este equipo y se reintentará automáticamente.</p> : null}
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
      {store.automaticRecoveryNotice ? <span>{store.automaticRecoveryNotice}</span> : null}
      {store.error ? <span role="alert">{store.error}</span> : store.pending ? <span>{backupError ? "Borrador guardado en este equipo. Respaldo en la cuenta pendiente." : "Cambios pendientes protegidos."}</span> : null}
      {choices.length || readError ? <button type="button" disabled={store.pending || Boolean(store.automaticRecovery)} onClick={() => { try { setChoices(store.list(choices)); } catch { setReadError("No se pudo leer el respaldo de este equipo."); } setPhase("choose"); }}>Ver gestiones guardadas</button> : null}
    </aside>}
  </Context.Provider>;
}
