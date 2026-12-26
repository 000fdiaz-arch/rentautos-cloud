import { getCloudClient } from "../../cloud/cloudClient";

export type SundayReservation = {
  unit_key: string; client_id: string; actor_id: string; session_id: string;
  lease_id: string; collector_name: string; expires_at: string; validUntil: number;
};
export const sundayUnitKey = (unit: string) => unit.replace(/[^a-z0-9]/gi, "").toUpperCase();
export async function prepareManagementSession(owner: string, session: string, portfolio: string, epoch: number): Promise<void> {
  const { data, error } = await getCloudClient().rpc("prepare_cxc_v21_management_session", {
    p_user_id: owner, p_session_id: session, p_portfolio_id: portfolio, p_epoch: epoch
  }).abortSignal(AbortSignal.timeout(15_000));
  if (error) throw error;
  if (data?.prepared !== true || data?.epoch !== epoch) throw Error("No se pudo preparar la sesión de gestión. Reintenta sin cerrar esta pantalla.");
}
function parseLease(value: unknown, now: string): SundayReservation | null {
  if (!value) return null;
  const row = value as SundayReservation;
  if (![row.unit_key, row.client_id, row.actor_id, row.session_id, row.lease_id, row.collector_name, row.expires_at].every(v => typeof v === "string" && v)) throw Error("No se pudo comprobar la reserva del auto.");
  const remaining = Date.parse(row.expires_at) - Date.parse(now);
  if (!Number.isFinite(remaining)) throw Error("No se pudo comprobar la vigencia de la reserva.");
  return { ...row, validUntil: performance.now() + Math.max(0, remaining - 5_000) };
}
export async function readSundayReservations(owner: string): Promise<SundayReservation[]> {
  const { data, error } = await getCloudClient().rpc("read_cxc_sunday_unit_reservations", { p_user_id: owner }).abortSignal(AbortSignal.timeout(10_000));
  if (error) throw error;
  if (!Array.isArray(data?.reservations) || typeof data?.serverNow !== "string") throw Error("No se pudieron comprobar las reservas.");
  return data.reservations.map((row: unknown) => parseLease(row, data.serverNow)).filter((row: SundayReservation | null): row is SundayReservation => Boolean(row));
}
export async function updateSundayReservation(owner: string, session: string, portfolio: string, client: string, action: "claim" | "renew" | "release", token?: string): Promise<{ granted: boolean; reservation: SundayReservation | null }> {
  const { data, error } = await getCloudClient().rpc("update_cxc_sunday_unit_reservation", {
    p_user_id: owner, p_session_id: session, p_portfolio_id: portfolio, p_client_id: client,
    p_action: action, p_reservation_id: token ?? null
  }).abortSignal(AbortSignal.timeout(12_000));
  if (error) throw error;
  if (typeof data?.granted !== "boolean" || typeof data?.serverNow !== "string") throw Error("No se pudo confirmar la reserva.");
  return { granted: data.granted, reservation: parseLease(data.reservation, data.serverNow) };
}

export async function advanceSundayReservation(owner: string, session: string, portfolio: string, client: string, token: string, candidates: string[]): Promise<{ status: "moved" | "none"; reservation: SundayReservation | null }> {
  const { data, error } = await getCloudClient().rpc("advance_cxc_sunday_unit_reservation", {
    p_user_id: owner, p_session_id: session, p_portfolio_id: portfolio, p_previous_client_id: client,
    p_previous_reservation_id: token, p_candidate_client_ids: candidates
  }).abortSignal(AbortSignal.timeout(15_000));
  if (error) throw error;
  if (!["moved", "none"].includes(data?.status) || typeof data?.serverNow !== "string") throw Error("No se pudo confirmar el siguiente auto.");
  const reservation = parseLease(data.reservation, data.serverNow);
  if (data.status === "moved" && (!reservation || !candidates.includes(reservation.client_id))) throw Error("No se pudo comprobar la reserva del siguiente auto.");
  return { status: data.status, reservation };
}
