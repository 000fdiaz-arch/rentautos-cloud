import { getCloudClient } from "../../cloud/cloudClient";
import { stableEqual } from "../../stableSerialize";
import { cloudDailyContactAttemptFromRow, type CloudDailyContactAttempt } from "../../cloudData";
import { parseCollectionStatusMapFromStorage } from "./receivablesPageRules";

export type ManagementGeneration = { all: number; scope: number };
export type ManagementSession = { owner: string; portfolio: string; session: string; generation: ManagementGeneration; reservationId?: string };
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
// Reads supply defaults for legacy records (for example, a missing route flag
// becomes false). Compare the same read representation on both sides, while
// keeping the original server JSON for CAS and preserving untouched fields.
function managementComparisonRecord(value: unknown): Record<string, unknown> {
  const raw = record(value);
  return { ...raw, ...parseCollectionStatusMapFromStorage(JSON.stringify({ item: raw })).item };
}
function mergeOwnManagementChanges(current: unknown, previous: unknown, desired: unknown,
  currentView: unknown = managementComparisonRecord(current), previousView: unknown = managementComparisonRecord(previous)
): { value: Record<string,unknown>; conflict: boolean } {
  if(!current)return{value:{...record(desired)},conflict:Object.keys(record(previous)).length>0};
  const a=record(current),before=record(previous),after=record(desired),value={...a};let conflict=false;
  const comparableCurrent=record(currentView),comparablePrevious=record(previousView);
  for(const key of new Set([...Object.keys(before),...Object.keys(after)])){
    if(["__proto__","constructor","prototype"].includes(key)||stableEqual(before[key],after[key]))continue;
    if(key.endsWith("At")){if(stamp(after[key])>=stamp(a[key]))value[key]=after[key];continue;}
    if(key==="contactOutcomes"){value[key]=record(mergeProtectedManagement(a,after))[key];continue;}
    if(after[key]&&typeof after[key]==="object"&&!Array.isArray(after[key])&&(!before[key]||typeof before[key]==="object"&&!Array.isArray(before[key]))){
      const nested=mergeOwnManagementChanges(a[key],before[key],after[key],comparableCurrent[key],comparablePrevious[key]);value[key]=nested.value;conflict ||= nested.conflict;continue;
    }
    if(stableEqual(a[key],after[key]))continue;
    if(!Object.prototype.hasOwnProperty.call(before,key)&&[undefined,null,"",false,0,"pending","unassigned"].includes(after[key] as never))continue;
    if(!stableEqual(a[key],before[key]) && !stableEqual(comparableCurrent[key],comparablePrevious[key])){conflict=true;continue;}
    if(Object.prototype.hasOwnProperty.call(after,key))value[key]=after[key];else delete value[key];
  }
  return{value,conflict};
}
export async function saveProtectedManagement(
  session: ManagementSession,
  previous: Record<string, unknown>,
  next: Record<string, unknown>,
  routePublication?: { item: Record<string, unknown>; expectedUpdatedAt: string } | { item: Record<string, unknown>; expectedUpdatedAt: string }[]
): Promise<{ applied: Record<string, unknown | null>; routeConfirmation?: unknown; routeConfirmations?: unknown[] }> {
  const ids = [...new Set([...Object.keys(previous), ...Object.keys(next)])].filter(id => !stableEqual(previous[id], next[id]));
  if (!ids.length) return { applied: {} };
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = new Map<string, unknown>();
    for (let i = 0; i < ids.length; i += 500) {
      const { data, error } = await getCloudClient().from("street_management_items_cloud").select("client_id,data").eq("user_id", session.owner).in("client_id", ids.slice(i, i + 500)).abortSignal(AbortSignal.timeout(15_000));
      if (error) throw error;
      for (const row of data ?? []) current.set(row.client_id, row.data);
    }
    const conflictRecords:Record<string,unknown>={};
    const changes = ids.map(id=>{
      if(!next[id]){if(current.has(id)&&!stableEqual(current.get(id),previous[id]))conflictRecords[id]=current.get(id);return{id,expected:current.get(id)??null,data:null};}
      const merged=mergeOwnManagementChanges(current.get(id),previous[id],next[id]);if(merged.conflict)conflictRecords[id]=current.get(id)??null;
      // Materialize the inferred top-level status even when it did not change.
      // The original server JSON remains the CAS condition below.
      const desiredStatus=record(next[id]).status;
      if(merged.value.status===undefined && typeof desiredStatus==="string")merged.value.status=desiredStatus;
      return{id,expected:current.get(id)??null,data:merged.value};
    }).filter(row=>!stableEqual(row.expected,row.data));
    if(Object.keys(conflictRecords).length)throw Object.assign(new Error("La gestión cambió en otro equipo. Tus cambios pendientes se conservaron para revisarlos."),{code:"CXC_WRITE_CONFLICT",records:Object.fromEntries([...current])});
    const publications = Array.isArray(routePublication) ? routePublication : routePublication ? [routePublication] : [];
    // An acknowledgement may be lost after commit. Include an exact no-op CAS
    // for already saved preparations so their publication can be reconfirmed.
    for (const publication of publications) {
      const id = String(publication.item.clientId);
      if (!changes.some(change => change.id === id)) changes.push({id,expected:current.get(id) ?? null,data:current.has(id) ? record(current.get(id)) : null});
    }
    const persistedChanges = changes.map(change => session.reservationId ? { ...change, reservationId: session.reservationId } : change);
    if (Array.isArray(routePublication) && routePublication.length > 1) {
      const { data, error } = await getCloudClient().rpc("save_cxc_v21_management_and_publish_routes", {
        ...args(session), p_changes: persistedChanges, p_routes: routePublication
      }).abortSignal(AbortSignal.timeout(25_000));
      if (!error) {
        if (!Array.isArray(data) || data.length !== routePublication.length) throw new Error("No se confirmó el envío completo a Ruta.");
        return { applied: Object.fromEntries(ids.map(id=>[id,changes.find(row=>row.id===id)?.data ?? (next[id]?current.get(id) ?? null:null)])), routeConfirmations: data };
      }
      if (error.code !== "40001" || !error.message.includes("reintenta el guardado") || attempt === 2) throw error;
      continue;
    }
    const publication = Array.isArray(routePublication) ? routePublication[0] : routePublication;
    if (publication) {
      const { data, error } = await getCloudClient().rpc("save_cxc_v21_management_and_publish_route", {
        ...args(session),
        p_changes: persistedChanges,
        p_item: publication.item,
        p_expected_updated_at: publication.expectedUpdatedAt
      }).abortSignal(AbortSignal.timeout(25_000));
      if (!error) return {
        applied: Object.fromEntries(ids.map(id=>[id,changes.find(row=>row.id===id)?.data ?? (next[id]?current.get(id) ?? null:null)])),
        routeConfirmation: data, routeConfirmations: [data]
      };
      if (error.code !== "40001" || !error.message.includes("reintenta el guardado") || attempt === 2) throw error;
      continue;
    }
    const { error } = await getCloudClient().rpc("save_cxc_v21_management_protected", { ...args(session), p_changes: persistedChanges }).abortSignal(AbortSignal.timeout(25_000));
    if (!error) return { applied: Object.fromEntries(ids.map(id=>[id,changes.find(row=>row.id===id)?.data ?? (next[id]?current.get(id) ?? null:null)])) };
    if (error.code !== "40001" || !error.message.includes("reintenta el guardado") || attempt === 2) throw error;
  }
  return { applied: {} };
}
function uncertainContactWrite(error: unknown): boolean {
  const value = record(error), code = String(value.code ?? "");
  if (code === "CXC_CONTACT_UNCONFIRMED" || code === "57014" || code.startsWith("08")) return true;
  if (["20", "23", "ABORT_ERR", "ECONNRESET", "ETIMEDOUT"].includes(code)) return true;
  if (code) return false;
  return /abort|timeout|timed out|network|fetch|failed to load|connection|service unavailable|bad gateway/i.test(`${value.name ?? ""} ${value.message ?? ""} ${value.details ?? ""}`);
}
export type ContactVersion = { result: CloudDailyContactAttempt["result"]; updatedAt: string };
export async function saveProtectedContact(session: ManagementSession, client: string, date: string, shift: CloudDailyContactAttempt["shift"], result: CloudDailyContactAttempt["result"], expected: ContactVersion | null = null) {
  const matches = (row: CloudDailyContactAttempt | null): row is CloudDailyContactAttempt => Boolean(row && row.userId === session.owner && row.clientId === client
    && row.contactDate === date && row.shift === shift && row.result === result);
  for (let attempt = 0; ; attempt++) {
    try {
      const { data, error } = await getCloudClient().rpc("save_cxc_v21_contact_checked", { ...args(session), p_client_id: client, p_date: date, p_shift: shift, p_result: result,
        p_expected: expected }).abortSignal(AbortSignal.timeout(25_000));
      if (error) {
        if (error.code === "40001" && error.message.includes("El check cambió")) throw Object.assign(new Error("El check cambió en otra pestaña. Tu cambio pendiente se conservó; revisa lo guardado antes de reemplazarlo."), { code: "CXC_CONTACT_CONFLICT" });
        throw error;
      }
      const row = cloudDailyContactAttemptFromRow(data);
      if (!matches(row)) throw Object.assign(new Error("No se confirmó el guardado del contacto."), { code: "CXC_CONTACT_UNCONFIRMED" });
      return row;
    } catch (error) {
      // A lost response can follow a committed write. Read the exact contact before
      // retrying; authorization and reset rejections must never use this recovery.
      if (!uncertainContactWrite(error)) throw error;
      try {
        const { data, error: readError } = await getCloudClient().from("daily_contact_attempts_cloud")
          .select("user_id,client_id,contact_date,shift,result,updated_at").eq("user_id", session.owner).eq("client_id", client)
          .eq("contact_date", date).eq("shift", shift).abortSignal(AbortSignal.timeout(10_000)).maybeSingle();
        const row = readError ? null : cloudDailyContactAttemptFromRow(data);
        if (matches(row)) return row;
      } catch { /* Keep the write failure when confirmation is also unavailable. */ }
      if (attempt >= 1) throw error;
    }
  }
}
