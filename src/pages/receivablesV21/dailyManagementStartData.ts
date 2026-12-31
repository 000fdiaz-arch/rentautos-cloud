import { getCloudClient } from "../../cloud/cloudClient";
import { getBusinessDateKey } from "../../billing";
export type DailyManagementStart = {
  date: string; startsOn: string; serverNow: string; required: boolean; exempt: boolean;
  portfolioId: string | null; portfolioName: string | null; revision: number;
  clearedDate: string | null; clearedAt: string | null;
};
function parse(value: unknown): DailyManagementStart {
  const row = value as DailyManagementStart | null;
  if (!row || typeof row.required !== "boolean" || typeof row.exempt !== "boolean"
    || !/^\d{4}-\d{2}-\d{2}$/.test(row.date) || !/^\d{4}-\d{2}-\d{2}$/.test(row.startsOn)
    || !Number.isFinite(Date.parse(row.serverNow)) || !Number.isSafeInteger(row.revision)
    || getBusinessDateKey(new Date(row.serverNow)) !== row.date
    || row.portfolioId !== null && (typeof row.portfolioId !== "string" || !row.portfolioId)
    || row.portfolioName !== null && typeof row.portfolioName !== "string"
    || row.clearedDate !== null && !/^\d{4}-\d{2}-\d{2}$/.test(row.clearedDate)
    || row.clearedAt !== null && !Number.isFinite(Date.parse(row.clearedAt))) {
    throw Error("No se pudo comprobar si la gestión de hoy está limpia.");
  }
  if (!row.required && !row.exempt && row.date >= row.startsOn && (!row.portfolioId || row.clearedDate !== row.date || !row.clearedAt)) {
    throw Error("No se pudo confirmar la limpieza de hoy.");
  }
  return row;
}
export async function readDailyManagementStart(owner: string, signal?: AbortSignal): Promise<DailyManagementStart> {
  const { data, error } = await getCloudClient().rpc("read_cxc_v21_daily_start", { p_user_id: owner })
    .abortSignal(signal ?? AbortSignal.timeout(15_000));
  if (error) throw error;
  return parse(data);
}
export async function startCollectionDay(owner: string, status: DailyManagementStart, session: string, confirmation: string): Promise<DailyManagementStart> {
  const { data, error } = await getCloudClient().rpc("start_cxc_v21_collection_day", {
    p_user_id: owner, p_date: status.date, p_portfolio: status.portfolioId,
    p_revision: status.revision, p_session_id: session, p_confirmation: confirmation
  }).abortSignal(AbortSignal.timeout(25_000));
  if (error) throw error;
  const result = parse(data);
  if (result.required || result.date !== status.date || result.portfolioId !== status.portfolioId) {
    throw Error("No se confirmó el inicio de la gestión de hoy. Comprueba el estado antes de continuar.");
  }
  return result;
}
