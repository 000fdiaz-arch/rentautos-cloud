import { getCloudClient } from "../../cloud/cloudClient";

export async function clearConfirmedManagement(owner: string, date: string, expected: Record<string, unknown>, next: Record<string, unknown>, scope = "all", revision?: number): Promise<Record<string, unknown>> {
  if (scope !== "all" && (!Number.isSafeInteger(revision) || revision! < 1)) throw new Error("Actualiza la distribución antes de limpiar tu cartera.");
  const { data, error } = await (scope === "all" ? getCloudClient().rpc("clear_cxc_v21_management_with_navigation", {
    p_user_id: owner, p_date: date, p_expected: expected, p_next: next
  }) : getCloudClient().rpc("clear_cxc_v21_portfolio_management_with_navigation", {
    p_user_id: owner, p_date: date, p_portfolio: scope, p_revision: revision, p_expected: expected
  }));
  if (error) {
    if (["42883", "PGRST202"].includes(error.code)) throw new Error("La limpieza todavía no está habilitada en Supabase. No se modificó la gestión.");
    throw error;
  }
  if (!data || data.date !== date || scope !== "all" && (data.scope !== scope || data.revision !== revision) || !data.records || typeof data.records !== "object" || Array.isArray(data.records)) {
    throw new Error("No se pudo confirmar la limpieza. Recarga la gestión antes de volver a intentarlo.");
  }
  return data.records;
}
