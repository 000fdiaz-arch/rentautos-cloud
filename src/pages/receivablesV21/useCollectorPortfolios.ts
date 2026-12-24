import { useCallback, useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";
import { getCloudClient } from "../../cloud/cloudClient";
import { DEFAULT_COLLECTOR_PORTFOLIOS, validateCollectorPortfolios, type CollectorPortfolios } from "./collectorPortfolio";
import { isLocalContactCopy } from "./contactCopyMode";

type Saved = { data: CollectorPortfolios; revision: number };
type State = Saved & { owner: string; mode: "local" | "cloud"; status: "loading" | "ready" | "error"; error?: string };
const keyFor = (owner: string) => `rentautos.cxc-v21.collector-portfolios.v1:${owner}`;
function readLocal(owner: string): Saved {
  const raw = localStorage.getItem(keyFor(owner));
  if (!raw) return { data: DEFAULT_COLLECTOR_PORTFOLIOS, revision: 0 };
  const saved = JSON.parse(raw);
  if (!Number.isSafeInteger(saved.revision) || saved.revision < 1) throw new Error("Configuración local inválida.");
  return { data: validateCollectorPortfolios(saved.data), revision: saved.revision };
}
const isLocal = () => !import.meta.env?.PROD && ["127.0.0.1", "localhost", "[::1]"].includes(location.hostname);
export function useCollectorPortfolios(ownerId?: string | null, identity = "", canEdit = false) {
  const owner = ownerId ?? "local", session = `${owner}:${identity}`;
  const [retry, setRetry] = useState(0);
  const [state, setState] = useState<State>({ owner: "", data: DEFAULT_COLLECTOR_PORTFOLIOS, revision: 0, mode: "local", status: "loading" });
  useEffect(() => {
    let cancelled = false;
    const local = () => { const saved = readLocal(owner); if (!cancelled) setState({ ...saved, owner: session, mode: "local", status: "ready" }); };
    const load = async () => {
      try {
        if (!cancelled) setState(current => current.owner === session && current.status === "ready" ? current : { ...current, status: "loading" });
        if (isLocalContactCopy()) { local(); return; }
        if (!ownerId || !supabase) {
          if (!isLocal()) throw new Error("Falta identificar la cuenta o configurar la conexión a Supabase.");
          local(); return;
        }
        const { data, error } = await getCloudClient().from("receivables_portfolios_cloud").select("data,revision").eq("user_id", ownerId).maybeSingle();
        if (error) {
          if (isLocal() && ["42P01", "PGRST205"].includes(error.code)) { local(); return; }
          throw error;
        }
        if (!data && !canEdit) throw new Error("El administrador debe guardar la distribución de carteras antes de iniciar la cobranza.");
        const saved = data ? { data: validateCollectorPortfolios(data.data), revision: data.revision } : { data: readLocal(owner).data, revision: 0 };
        if (!Number.isSafeInteger(saved.revision) || saved.revision < 0) throw new Error("Revisión inválida.");
        if (!cancelled) setState({ ...saved, owner: session, mode: "cloud", status: "ready" });
      } catch (failure) { if (!cancelled) setState(current => ({ ...current, owner: session, status: "error", error: failure instanceof Error ? failure.message : "No se pudo cargar la distribución de carteras." })); }
    };
    void load();
    const onStorage = (event: StorageEvent) => { if (event.key === keyFor(owner)) void load(); };
    window.addEventListener("storage", onStorage);
    return () => { cancelled = true; window.removeEventListener("storage", onStorage); };
  }, [owner, ownerId, session, retry, canEdit]);

  useEffect(() => {
    if (!ownerId || !supabase || state.owner !== session || state.mode !== "cloud" || state.status !== "ready") return;
    const client = supabase;
    const channel = client.channel(`cxc-v21-portfolios:${ownerId}`).on("postgres_changes",
      { event: "*", schema: "public", table: "receivables_portfolios_cloud", filter: `user_id=eq.${ownerId}` }, () => setRetry(value => value + 1)).subscribe();
    return () => { void client.removeChannel(channel); };
  }, [ownerId, session, state.owner, state.mode, state.status]);

  const save = useCallback(async (draft: CollectorPortfolios, expectedRevision: number) => {
    const data = validateCollectorPortfolios(draft);
    if (!canEdit) throw new Error("Solo ADMIN puede organizar las carteras.");
    if (state.owner !== session || state.status !== "ready" || state.revision !== expectedRevision) throw new Error("La distribución cambió. Cierra el panel y vuelve a abrirlo antes de guardar.");
    const revision = expectedRevision + 1;
    if (state.mode === "local") {
      if (readLocal(owner).revision !== expectedRevision) throw new Error("Otra ventana cambió las carteras. Vuelve a abrir el panel.");
      localStorage.setItem(keyFor(owner), JSON.stringify({ data, revision }));
    } else {
      const payload = { user_id: ownerId!, data, revision, updated_at: new Date().toISOString() };
      const query = expectedRevision === 0 ? getCloudClient().from("receivables_portfolios_cloud").insert(payload)
        : getCloudClient().from("receivables_portfolios_cloud").update(payload).eq("user_id", ownerId!).eq("revision", expectedRevision);
      const { data: saved, error } = await query.select("data,revision").maybeSingle();
      if (error) throw new Error("No se pudo guardar la distribución. Actualiza y vuelve a intentarlo.");
      if (!saved || saved.revision !== revision) throw new Error("La distribución cambió en otra sesión. Vuelve a abrir el panel.");
      validateCollectorPortfolios(saved.data);
    }
    setState(current => current.owner === session && current.revision <= revision
      ? { data, revision, owner: session, mode: state.mode, status: "ready" } : current);
  }, [state, owner, ownerId, session, canEdit]);
  return { ...state, status: state.owner === session ? state.status : "loading" as const, save, retry: () => setRetry(value => value + 1) };
}
