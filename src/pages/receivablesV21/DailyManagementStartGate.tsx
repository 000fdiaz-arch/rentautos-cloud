import { useEffect, useRef, useState, type ReactNode } from "react";
import { isLocalContactCopy } from "./contactCopyMode";
import { useCollectionBusinessDate } from "./sundayAccess";
import { createManagementSession, type ManagementSessionIdentity } from "./managementSession";
import { prepareManagementSession } from "./sundayReservationData";
import { readDailyManagementStart, startCollectionDay, type DailyManagementStart } from "./dailyManagementStartData";
import "./dailyManagementStart.css";

type Props = { owner?: string | null; actor?: string; admin: boolean; readOnly?: boolean; enabled?: boolean; revision?: number; children: ReactNode };
export function DailyManagementStartGate(props: Props) {
  if (!props.enabled || !props.owner || !props.actor || props.admin || props.readOnly || isLocalContactCopy()) return <>{props.children}</>;
  return <RequiredDailyStart key={`${props.owner}:${props.actor}:${props.revision ?? 0}`} owner={props.owner} actor={props.actor}>{props.children}</RequiredDailyStart>;
}
const message = (error: unknown) => typeof (error as { message?: unknown } | null)?.message === "string"
  ? (error as { message: string }).message : "No se pudo comprobar el inicio del día. Reintenta sin cerrar la pantalla.";
function validUntil(status: DailyManagementStart): number {
  const midnight = Date.parse(`${status.date}T00:00:00-05:00`) + 86_400_000;
  return performance.now() + Math.max(0, midnight - Date.parse(status.serverNow));
}
function RequiredDailyStart({ owner, actor, children }: { owner: string; actor: string; children: ReactNode }) {
  const day = useCollectionBusinessDate(), key = `${owner}:${actor}:${day}`;
  const [snapshot, setSnapshot] = useState<{ key: string; value: DailyManagementStart | null; until: number; error: string }>({ key: "", value: null, until: 0, error: "" });
  const [confirmation, setConfirmation] = useState("");
  const [saving, setSaving] = useState(false), [actionError, setActionError] = useState("");
  const version = useRef(0), writing = useRef(false), mounted = useRef(true);
  const refreshRef = useRef<(force?: boolean) => Promise<void>>(async () => {});
  const session = useRef<{ scope: string; promise: Promise<ManagementSessionIdentity> } | null>(null);
  useEffect(() => {
    let stopped = false, reading = false;
    mounted.current = true;setConfirmation("");setActionError("");
    const controller = new AbortController();
    const refresh = async (force = false) => {
      if (stopped || reading || writing.current) return;
      reading = true;const token = ++version.current;
      if (force) setSnapshot({ key, value: null, until: 0, error: "" });
      try {
        const value = await readDailyManagementStart(owner, AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]));
        if (!stopped && version.current === token) setSnapshot({ key, value, until: validUntil(value), error: "" });
      } catch (error) {
        if (!stopped && version.current === token) setSnapshot(previous => previous.key === key && previous.value && !previous.value.required && previous.until > performance.now()
          ? { ...previous, error: message(error) } : { key, value: null, until: 0, error: message(error) });
      } finally { reading = false; }
    };
    refreshRef.current = refresh;void refresh();
    const wake = () => { void refresh(); };
    const timer = window.setInterval(wake, 30_000);
    window.addEventListener("online", wake);window.addEventListener("focus", wake);document.addEventListener("visibilitychange", wake);
    return () => { stopped = true;mounted.current = false;++version.current;controller.abort();window.clearInterval(timer);
      window.removeEventListener("online", wake);window.removeEventListener("focus", wake);document.removeEventListener("visibilitychange", wake); };
  }, [owner, key]);
  // Expire server confirmation at Panama midnight even if the device clock is
  // wrong, and recheck before mounting the next day's workspace.
  useEffect(() => {
    if (snapshot.key !== key || !snapshot.value) return;
    const timer = window.setTimeout(() => {
      setSnapshot(previous => ({ ...previous, value: null, until: 0 }));
      void refreshRef.current(true);
    }, Math.max(1, snapshot.until - performance.now()));
    return () => window.clearTimeout(timer);
  }, [snapshot.key, snapshot.until, key]);

  const status = snapshot.key === key ? snapshot.value : null;
  const begin = async () => {
    if (!status?.required || !status.portfolioId || writing.current || confirmation.trim().toUpperCase() !== "LIMPIAR GESTION") return;
    writing.current = true;++version.current;setSaving(true);setActionError("");
    try {
      if (session.current?.scope !== status.portfolioId) session.current = { scope: status.portfolioId, promise: createManagementSession(owner, actor, status.portfolioId) };
      const identity = await session.current.promise;
      await prepareManagementSession(owner, identity.id, status.portfolioId, identity.epoch);
      const value = await startCollectionDay(owner, status, identity.id, confirmation);
      if (mounted.current) { ++version.current;setConfirmation("");setSnapshot({ key, value, until: validUntil(value), error: "" }); }
    } catch (error) { if (mounted.current) setActionError(message(error)); }
    finally { writing.current = false;if (mounted.current) { setSaving(false);void refreshRef.current(); } }
  };
  if (status && !status.required && snapshot.until > performance.now()) return <>{children}</>;
  return <section className="panel ar-daily-start" aria-label="Inicio diario de cuentas por cobrar">
    <h2>Antes de comenzar</h2>
    {!status ? <><p role="status">{snapshot.error || "Comprobando la limpieza de hoy…"}</p>
      {snapshot.error ? <button type="button" className="button" onClick={() => void refreshRef.current(true)}>Volver a comprobar</button> : null}</>
      : !status.portfolioId ? <p role="alert">No tienes una cartera asignada. Solicita al administrador que revise tu asignación.</p>
      : <>
        <p>Para comenzar en Cuentas por cobrar, limpia la gestión de <strong>{status.portfolioName || "tu cartera"}</strong> de hoy, {status.date.split("-").reverse().join("/")}.</p>
        <p>Se reiniciarán sus estados y los checks de hoy. Las notas, las rutas y las demás carteras se conservarán. Solo se exige una vez por día.</p>
        {actionError ? <div role="alert" className="ar-contact-counter-error"><strong>No se confirmó la limpieza.</strong><p>{actionError}</p>
          <button type="button" className="button ghost" disabled={saving} onClick={() => void refreshRef.current(true)}>Comprobar estado</button></div> : null}
        <label className="form-field">Escribe LIMPIAR GESTION para confirmar
          <input aria-label="Confirmar limpieza para iniciar el día" value={confirmation} onChange={event => setConfirmation(event.target.value)} disabled={saving} autoComplete="off" />
        </label>
        <button type="button" className="button danger" disabled={saving || confirmation.trim().toUpperCase() !== "LIMPIAR GESTION"} onClick={() => void begin()}>
          {saving ? "Limpiando gestión…" : "Limpiar gestión e iniciar el día"}
        </button>
      </>}
  </section>;
}
