import { getCloudClient } from "../../cloud/cloudClient";
import { stableEqual } from "../../stableSerialize";
import { cloudDailyContactAttemptFromRow, type CloudDailyContactAttempt } from "../../cloudData";

export type ManagementGeneration = { all: number; scope: number };
export type ManagementSession = { owner: string; portfolio: string; session: string; generation: ManagementGeneration };
export const OTHER_MANAGEMENT = "Hay una gestión en curso en otro equipo. Espera a que termine y guarde sus cambios para limpiar.";
export async function updateManagementActivity(owner: string, portfolio: string, session: string, active: boolean | null, generation: ManagementGeneration | null) {
  const { data, error } = await getCloudClient().rpc("cxc_v21_management_activity", {
    p_user_id: owner, p_session_id: session, p_portfolio_id: portfolio, p_active: active, p_expected: generation
  }).abortSignal(AbortSignal.timeout(15_000));
  if (error) throw error;
  if (typeof data?.blocked !== "boolean" || !Number.isSafeInteger(data?.generation?.all) || !Number.isSafeInteger(data?.generation?.scope)) throw new Error("No se pudo comprobar la actividad de la cartera.");
  return data as { blocked: boolean; generation: ManagementGeneration; expiresAt: string | null };
}
const args = (s: ManagementSession) => ({ p_user_id: s.owner, p_portfolio_id: s.portfolio, p_session_id: s.session, p_generation: s.generation });
const record = (v: unknown): Record<string, unknown> => v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {};
const stamp = (v: unknown) => typeof v === "string" ? Date.parse(v) || 0 : 0;
function timestamp(v: unknown) { const r = record(v); return Math.max(0, ...["updatedAt", "managementUpdatedAt", "routeReleaseUpdatedAt", "supportNoteUpdatedAt", "contactTimeUpdatedAt", "routeUrgencyUpdatedAt", "whatsAppMessageCopiedAt", "whatsAppMessageSentAt", "paymentPromiseUpdatedAt", "gpsLocationReviewedAt"].map(k => stamp(r[k]))); }
export function mergeProtectedManagement(current: unknown, patch: unknown): unknown {
  if (!current || !patch) return patch;
  const a = record(current), b = record(patch), next = { ...a, ...b };
  const groups = [
    ["supportNoteUpdatedAt", "supportNote"], ["contactTimeUpdatedAt", "contactTime"],
    ["paymentPromiseUpdatedAt", "paymentPromiseDate", "paymentPromiseTime", "paymentPromiseAmount"],
    ["gpsLocationReviewedAt", "gpsLocationNote"]
  ];
  for (const [clock, ...fields] of groups) if (stamp(a[clock]) > stamp(b[clock])) for (const k of [clock, ...fields]) next[k] = a[k];
  if (Math.max(stamp(a.whatsAppMessageCopiedAt), stamp(a.whatsAppMessageSentAt)) > Math.max(stamp(b.whatsAppMessageCopiedAt), stamp(b.whatsAppMessageSentAt)))
    for (const k of ["whatsAppMessageCopiedAt", "whatsAppMessageSentAt", "whatsAppMessageText"]) next[k] = a[k];
  const attempts = [...(Array.isArray(a.contactOutcomes) ? a.contactOutcomes : []), ...(Array.isArray(b.contactOutcomes) ? b.contactOutcomes : [])];
  next.contactOutcomes = [...new Map(attempts.filter(v => v && typeof v.at === "string").map(v => [v.at + "|" + v.collector + "|" + v.result, v])).values()].sort((x, y) => x.at.localeCompare(y.at));
  return next;
}
export async function saveProtectedManagement(session: ManagementSession, previous: Record<string, unknown>, next: Record<string, unknown>): Promise<void> {
  const ids = [...new Set([...Object.keys(previous), ...Object.keys(next)])].filter(id => !stableEqual(previous[id], next[id]));
  if (!ids.length) return;
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = new Map<string, unknown>();
    for (let i = 0; i < ids.length; i += 500) {
      const { data, error } = await getCloudClient().from("street_management_items_cloud").select("client_id,data").eq("user_id", session.owner).in("client_id", ids.slice(i, i + 500)).abortSignal(AbortSignal.timeout(15_000));
      if (error) throw error;
      for (const row of data ?? []) current.set(row.client_id, row.data);
    }
    const changes = ids.filter(id => next[id] ? !current.has(id) || timestamp(next[id]) >= timestamp(current.get(id)) : timestamp(current.get(id)) <= timestamp(previous[id]))
      .map(id => ({ id, expected: current.get(id) ?? null, data: next[id] ? mergeProtectedManagement(current.get(id), next[id]) : null }));
    const { error } = await getCloudClient().rpc("save_cxc_v21_management_protected", { ...args(session), p_changes: changes }).abortSignal(AbortSignal.timeout(25_000));
    if (!error) return;
    if (error.code !== "40001" || !error.message.includes("reintenta el guardado") || attempt === 2) throw error;
  }
}
export async function saveProtectedContact(session: ManagementSession, client: string, date: string, shift: CloudDailyContactAttempt["shift"], result: CloudDailyContactAttempt["result"]) {
  const { data, error } = await getCloudClient().rpc("save_cxc_v21_contact_protected", { ...args(session), p_client_id: client, p_date: date, p_shift: shift, p_result: result }).abortSignal(AbortSignal.timeout(25_000));
  if (error) throw error;
  const row = cloudDailyContactAttemptFromRow(data);
  if (!row) throw new Error("No se confirmó el guardado del contacto.");
  return row;
}
