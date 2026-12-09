import { getCloudClient } from "../../cloud/cloudClient";

export async function clearConfirmedManagement(owner: string, date: string, expected: Record<string, unknown>, next: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { data, error } = await getCloudClient().rpc("clear_cxc_v21_management", {
    p_user_id: owner, p_date: date, p_expected: expected, p_next: next
  });
  if (error) {
    if (["42883", "PGRST202"].includes(error.code)) throw new Error("La limpieza todavía no está habilitada en Supabase. No se modificó la gestión.");
    throw error;
  }
  if (!data || data.date !== date || !data.records || typeof data.records !== "object" || Array.isArray(data.records)) {
    throw new Error("No se pudo confirmar la limpieza. Recarga la gestión antes de volver a intentarlo.");
  }
  return data.records;
}
