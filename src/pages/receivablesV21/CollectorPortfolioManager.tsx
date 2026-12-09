import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../../lib/supabase";
import { loadUserProfiles, type UserProfileRow } from "../../cloud/userProfileCloudData";
import { validateCollectorPortfolios, type CollectorPortfolios } from "./collectorPortfolio";
import { exportPortfolioDraft, importPortfolioDraft } from "./portfolioTransfer";
import "./collectorPortfolioManager.css";

type Props = { config: CollectorPortfolios; revision: number; mode: "local" | "cloud"; owner?: string | null;
  inventoryStatus: "loading" | "ready" | "error"; onRetryInventory: () => void;
  groups: string[]; onSave: (config: CollectorPortfolios, revision: number) => Promise<void>; onClose: () => void };
export function CollectorPortfolioManager({ config, revision, mode, owner, groups, inventoryStatus, onRetryInventory, onSave, onClose }: Props) {
  const [draft, setDraft] = useState<CollectorPortfolios>(() => ({ version: 1, collectors: config.collectors.map(row => ({ ...row, groups: [...row.groups], emails: [...row.emails] })) }));
  const [originalRevision] = useState(revision);
  const [users, setUsers] = useState<UserProfileRow[]>([]);
  const [usersLoaded, setUsersLoaded] = useState(false);
  const [usersError, setUsersError] = useState("");
  const [usersRetry, setUsersRetry] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [transferMessage, setTransferMessage] = useState("");
  const importInput = useRef<HTMLInputElement>(null);
  const letters = useMemo(() => [...new Set(groups)].filter(group => /^[A-Z]$/.test(group)).sort(), [groups]);
  useEffect(() => {
    if (!owner || !supabase) return;
    let cancelled = false;
    setUsersLoaded(false);
    setUsersError("");
    void loadUserProfiles().then(profiles => {
      if (!cancelled) {
        setUsers(profiles.filter(profile => profile.is_active && profile.role !== "admin"
          && profile.data_owner_user_id === owner && profile.permissions.receivables.view && profile.permissions.receivables.edit));
        setUsersLoaded(true);
      }
    }).catch(() => { if (!cancelled) setUsersError("No se pudieron comprobar los usuarios con permiso de edición. Reintenta antes de guardar."); });
    return () => { cancelled = true; };
  }, [owner, usersRetry]);

  const move = (group: string, id: string) => setDraft(current => ({ ...current, collectors: current.collectors.map(row => ({ ...row,
    groups: [...row.groups.filter(value => value !== group), ...(row.id === id ? [group] : [])].sort() })) }));
  function downloadDraft() {
    setError(""); setTransferMessage("");
    try {
      const url = URL.createObjectURL(new Blob([exportPortfolioDraft(draft, owner ?? null)], { type: "application/json" }));
      const link = document.createElement("a"); link.href = url; link.download = "carteras-cuentas-por-cobrar-2-1.json";
      link.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setTransferMessage("Distribución descargada. El archivo no incluye los checks de prueba ni modifica la nube.");
    } catch (failure) { setError(failure instanceof Error ? failure.message : "No se pudo descargar la distribución."); }
  }
  async function loadDraft(file?: File) {
    if (!file || saving) return;
    setError(""); setTransferMessage("");
    try {
      if (file.size > 256_000) throw new Error("El archivo de carteras es demasiado grande.");
      const loaded = importPortfolioDraft(await file.text(), owner ?? null);
      setDraft(loaded); setTransferMessage("Borrador cargado. Revisa las letras y usuarios y pulsa Guardar distribución para aplicarlo.");
    } catch (failure) { setError(failure instanceof Error ? failure.message : "No se pudo cargar la distribución. Se conservó el borrador."); }
  }
  async function save() {
    if (saving || inventoryStatus !== "ready") return;
    setError("");
    try {
      const valid = validateCollectorPortfolios({ ...draft, collectors: draft.collectors.map(row => ({ ...row,
        groups: row.groups.filter(group => letters.includes(group)) })) });
      if (owner && supabase) {
        if (!usersLoaded) throw new Error("Espera a comprobar los usuarios con permiso de edición antes de guardar.");
        for (const collector of valid.collectors) if (collector.userId && !users.some(user => user.id === collector.userId)) {
          throw new Error(`La cuenta de ${collector.name} no está disponible con permiso de edición. Elige otra cuenta o déjala pendiente.`);
        }
      }
      if (letters.some(group => !valid.collectors.some(row => row.groups.includes(group)))) throw new Error("Asigna todas las letras antes de guardar.");
      setSaving(true);
      await onSave(valid, originalRevision);
      onClose();
    } catch (failure) { setError(failure instanceof Error ? failure.message : "No se pudo guardar la distribución."); }
    finally { setSaving(false); }
  }
  return <section className="ar-portfolio-manager" aria-label="Organizar carteras">
    <header><div><h2>Organizar carteras</h2><p>Crea cobradores, vincula sus usuarios y decide qué letras atiende cada uno.</p></div>
      <button type="button" onClick={onClose} disabled={saving}>Volver a cobranza</button></header>
    {mode === "local" ? <p className="ar-portfolio-local-note">Distribución local: se guarda en este navegador. La sincronización con otros equipos se activará al publicar esta mejora.</p> : null}
    {mode === "cloud" && revision === 0 ? <p className="ar-portfolio-local-note">Guarda esta distribución para que también la reciban los demás usuarios.</p> : null}
    <div className="ar-portfolio-transfer"><button type="button" disabled={saving} onClick={downloadDraft}>Descargar distribución</button>
      <button type="button" disabled={saving} onClick={() => importInput.current?.click()}>Cargar distribución</button>
      <input ref={importInput} type="file" accept="application/json,.json" hidden aria-label="Archivo de distribución de carteras" onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; void loadDraft(file); }} />
      <span>Traslada las carteras entre equipos; se aplican solo al guardar.</span></div>
    {transferMessage ? <p role="status">{transferMessage}</p> : null}
    <div className="ar-portfolio-editor-grid">
      <section aria-label="Cobradores"><div className="ar-portfolio-section-heading"><h3>Cobradores</h3>
        <button type="button" disabled={saving || draft.collectors.length >= 26} onClick={() => setDraft(current => ({ ...current, collectors: [...current.collectors,
          { id: crypto.randomUUID(), name: `Cobrador ${current.collectors.length + 1}`, groups: [], userId: null, emails: [] }] }))}>Agregar cobrador</button></div>
        {draft.collectors.map((collector, index) => <fieldset key={collector.id} disabled={saving} className="ar-portfolio-collector"><legend>Cobrador {index + 1}</legend>
          <label>Nombre<input value={collector.name} maxLength={60} aria-label={`Nombre del cobrador ${index + 1}`} onChange={event => setDraft(current => ({ ...current,
            collectors: current.collectors.map(row => row.id === collector.id ? { ...row, name: event.target.value } : row) }))} /></label>
          <label>Usuario de acceso<select aria-label={`Usuario del cobrador ${index + 1}`} value={collector.userId ?? ""} onChange={event => {
            const user = users.find(row => row.id === event.target.value);
            setDraft(current => ({ ...current, collectors: current.collectors.map(row => row.id === collector.id
              ? { ...row, userId: user?.id ?? null, emails: user?.email ? [user.email.toLowerCase()] : [] } : row) }));
          }}><option value="">Cuenta pendiente / sin vincular</option>
            {collector.userId && !users.some(user => user.id === collector.userId) ? <option value={collector.userId}>Usuario actual de {collector.name}</option> : null}
            {users.map(user => <option key={user.id} value={user.id} disabled={draft.collectors.some(row => row.id !== collector.id && row.userId === user.id)}>{user.email ?? user.id}</option>)}
          </select></label>
          <div className="ar-portfolio-collector-foot"><span>{collector.groups.filter(group => letters.includes(group)).join(" · ") || "Sin letras"}</span>
            <button type="button" disabled={saving || inventoryStatus !== "ready" || draft.collectors.length === 1} onClick={() => {
              if (inventoryStatus !== "ready") return;
              if (collector.groups.some(group => letters.includes(group))) { setError("Mueve las letras a otro cobrador antes de quitarlo."); return; }
              setDraft(current => ({ ...current, collectors: current.collectors.filter(row => row.id !== collector.id) }));
            }}>Quitar cobrador</button></div>
        </fieldset>)}
        {usersError ? <p role="alert">{usersError} <button type="button" onClick={() => setUsersRetry(value => value + 1)}>Reintentar</button></p> : null}
        <p className="ar-portfolio-hint">Un usuario solo puede estar vinculado a un cobrador. Vincularlo no cambia sus permisos de acceso.</p>
      </section>
      <section aria-label="Asignación por letra"><h3>Letras asignadas</h3><p>Solo aparecen letras con carros registrados en el inventario. Elige quién atiende cada una.</p>
        {inventoryStatus === "loading" ? <p role="status">Comprobando las unidades del inventario…</p> : null}
        {inventoryStatus === "error" ? <p role="alert">No se pudo comprobar el inventario. Se conserva tu distribución. <button type="button" onClick={onRetryInventory}>Reintentar inventario</button></p> : null}
        {inventoryStatus === "ready" && !letters.length ? <p>No hay unidades registradas en el inventario.</p> : null}
        <div className="ar-portfolio-group-list">{letters.map(group => <label key={group}><strong>{group}</strong><select aria-label={`Cobrador de la letra ${group}`} disabled={saving}
          value={draft.collectors.find(row => row.groups.includes(group))?.id ?? ""} onChange={event => move(group, event.target.value)}>
          <option value="" disabled>Selecciona un cobrador</option>{draft.collectors.map(row => <option key={row.id} value={row.id}>{row.name || "Sin nombre"}</option>)}
        </select></label>)}</div>
      </section>
    </div>
    {error ? <p className="ar-portfolio-save-error" role="alert">{error}</p> : null}
    <footer><button type="button" disabled={saving} onClick={onClose}>Cancelar</button><button type="button" className="ar-portfolio-save" disabled={saving || inventoryStatus !== "ready"} onClick={() => void save()}>{saving ? "Guardando…" : "Guardar distribución"}</button></footer>
  </section>;
}
