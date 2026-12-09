import { useEffect, useState } from "react";
import { CONTACT_COPY_CHANGED, copyContactsFromOriginal, readContactCopy } from "./dailyContactCopy";
import "./dailyContactCopy.css";

export function DailyContactCopyNotice({ owner, date }: { owner: string; date: string }) {
  const [metadata, setMetadata] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let cancelled = false;
    const update = () => { try { setMetadata(readContactCopy(owner, date)?.copiedAt ?? ""); } catch { setMetadata(""); } };
    update(); window.addEventListener(CONTACT_COPY_CHANGED, update); window.addEventListener("storage", update);
    setBusy(true); setError("");
    void copyContactsFromOriginal(owner, date).catch(cause => {
      if (!cancelled) setError(cause instanceof Error ? cause.message : "No se pudieron copiar los checks. Reintenta para cargar las marcas originales.");
    }).finally(() => { if (!cancelled) setBusy(false); });
    return () => { cancelled = true; window.removeEventListener(CONTACT_COPY_CHANGED, update); window.removeEventListener("storage", update); };
  }, [owner, date]);
  async function refresh() {
    if (busy || (metadata && !window.confirm("¿Reemplazar los checks de prueba por los actuales de Cuentas por cobrar? Los checks originales no se modificarán."))) return;
    setBusy(true); setError("");
    try { await copyContactsFromOriginal(owner, date, true); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "No se pudieron copiar los checks."); }
    finally { setBusy(false); }
  }
  return <aside className="ar-contact-copy-notice" aria-label="Copia local de checks">
    <div><strong>Checks de prueba · copia local</strong><span>Las marcas de estas casillas no modifican Cuentas por cobrar.
      {metadata ? ` Copia del ${date.split("-").reverse().join("/")} a las ${new Date(metadata).toLocaleTimeString("es-PA", { hour: "2-digit", minute: "2-digit", timeZone: "America/Panama" })}. Los checks originales se actualizan sin reemplazar tus cambios de prueba.` : error ? " La copia todavía no está disponible." : " Copiando los checks de hoy…"}</span>
      {error ? <span role="alert">{error}</span> : null}</div>
    <button type="button" onClick={() => void refresh()} disabled={busy}>{busy ? "Copiando…" : metadata ? "Actualizar copia" : "Reintentar copia"}</button>
  </aside>;
}
