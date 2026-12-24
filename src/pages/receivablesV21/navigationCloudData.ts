import { getCloudClient } from "../../cloud/cloudClient";

export type NavigationContext = { owner: string; actor: string; date: string; portfolio: string };
export type NavigationEntry = { key: string; value: unknown; revision: number };
export type NavigationSave = { saved: boolean; row: NavigationEntry };
export type NavigationCompletion = { id: string; key: string; view: unknown; selection: unknown };
export type NavigationCompleted = { applied: boolean; rows: NavigationEntry[] };

function entry(value: unknown): NavigationEntry {
  const row = value as Partial<NavigationEntry> | null;
  if (!row || typeof row.key !== "string" || !row.value || typeof row.value !== "object"
    || !Number.isSafeInteger(row.revision) || Number(row.revision) < 1) throw new Error("No se pudo comprobar la posición guardada.");
  return row as NavigationEntry;
}

const params = (context: NavigationContext) => ({ p_user_id: context.owner, p_actor_id: context.actor,
  p_navigation_date: context.date, p_portfolio_id: context.portfolio });

export async function readNavigation(context: NavigationContext, signal: AbortSignal): Promise<NavigationEntry[]> {
  const { data, error } = await getCloudClient().rpc("read_cxc_v21_navigation", params(context)).abortSignal(signal);
  if (error) throw error;
  if (!Array.isArray(data)) throw new Error("No se pudo comprobar la posición guardada.");
  return data.map(entry);
}

export async function saveNavigation(context: NavigationContext, key: string, value: unknown, revision: number): Promise<NavigationSave> {
  const { data, error } = await getCloudClient().rpc("save_cxc_v21_navigation", {
    ...params(context), p_state_key: key, p_data: value, p_expected_revision: revision
  });
  if (error) throw error;
  if (typeof data?.saved !== "boolean") throw new Error("No se confirmó el guardado de la posición.");
  const row = entry(data.row);
  if (row.key !== key) throw new Error("No se confirmó el guardado de la posición.");
  return { saved: data.saved, row };
}

export async function completeNavigation(context: NavigationContext, completion: NavigationCompletion): Promise<NavigationCompleted> {
  const { data, error } = await getCloudClient().rpc("complete_cxc_v21_navigation", {
    ...params(context), p_completion_id: completion.id, p_state_key: completion.key,
    p_view: completion.view, p_data: completion.selection
  });
  if (error) throw error;
  if (typeof data?.applied !== "boolean" || !Array.isArray(data.rows)) throw new Error("No se confirmó la posición de la gestión terminada.");
  return { applied: data.applied, rows: data.rows.map(entry) };
}
