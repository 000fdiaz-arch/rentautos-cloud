import { getCloudClient, PAGE_SIZE } from "./cloudClient";
import type { AgendaDraft, AgendaStatus, IncidentAgendaRecord } from "../pages/incidents/incidentAgendaRules";

export async function loadIncidentAgenda(userId: string): Promise<IncidentAgendaRecord[]> {
  const records: IncidentAgendaRecord[] = [];
  let lastId = "";
  while (true) {
    let query = getCloudClient().from("incident_agenda_cloud").select("id,data").eq("user_id", userId).order("id").limit(PAGE_SIZE);
    if (lastId) query = query.gt("id", lastId);
    const { data, error } = await query;
    if (error) throw error;
    const rows = data ?? [];
    records.push(...rows.map((row) => row.data as IncidentAgendaRecord));
    if (rows.length < PAGE_SIZE) break;
    lastId = rows[rows.length - 1].id;
  }
  return records;
}

export async function saveIncidentAgendaItem(userId: string, draft: AgendaDraft, existing?: IncidentAgendaRecord, status: AgendaStatus = "pending"): Promise<IncidentAgendaRecord> {
  const id = existing?.id ?? draft.id ?? crypto.randomUUID();
  const { data, error } = await getCloudClient().rpc("save_incident_agenda_item", {
    p_owner_user_id: userId,
    p_item: { ...draft, id, status },
    p_expected_version: existing?.version ?? null
  });
  if (error) throw error;
  if (!data || data.id !== id || typeof data.version !== "number") throw new Error("El servidor no confirmó el guardado. Actualiza la agenda antes de intentar nuevamente.");
  window.dispatchEvent(new Event("cobrapp:incident-agenda-updated"));
  return data as IncidentAgendaRecord;
}

export function incidentAgendaError(error: unknown): string {
  const raw = error as { code?: string; message?: string };
  if (["42P01", "PGRST205", "PGRST202"].includes(raw?.code ?? "")) return "La agenda todavía no está habilitada. Solicita al administrador que complete la actualización del sistema.";
  return raw?.message || "No se pudo cargar o guardar la agenda. Intenta nuevamente.";
}
