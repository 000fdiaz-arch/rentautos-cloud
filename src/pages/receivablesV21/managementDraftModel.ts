import { stableSerialize } from "../../stableSerialize";
import type { ManagementGeneration } from "./managementActivityData";

export type DraftIdentity = { owner: string; actor: string; portfolio: string };
export type DraftSection = { value: unknown; pending: boolean; rowId?: string; unitId?: string };
export type DraftSource = { id: string; sequence: number };
export type ManagementDraft = DraftIdentity & { id: string; sequence: number; done: boolean; updatedAt: string;
  data: { version: 1; sections: Record<string, DraftSection>; generation: ManagementGeneration | null; sources: DraftSource[] } };
export const draftScopeKey = (identity: DraftIdentity) => `cxc.v21.draft.v1:${JSON.stringify([identity.owner, identity.actor, identity.portfolio])}:`;
export function newDraftId() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16)); b[6] = b[6] & 15 | 64; b[8] = b[8] & 63 | 128;
  const h = [...b].map(v => v.toString(16).padStart(2, "0")).join(""); return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;
}
export function parseManagementDraft(raw: unknown, identity: DraftIdentity): ManagementDraft | null {
  const v = raw as ManagementDraft | null;
  if (!v || v.owner !== identity.owner || v.actor !== identity.actor || v.portfolio !== identity.portfolio
    || typeof v.id !== "string" || !/^[a-f0-9-]{36}$/i.test(v.id) || !Number.isSafeInteger(v.sequence) || v.sequence < 1
    || typeof v.done !== "boolean" || typeof v.updatedAt !== "string" || !Number.isFinite(Date.parse(v.updatedAt))) return null;
  if (v.done) return { ...v, data: { version: 1, sections: {}, generation: null, sources: Array.isArray(v.data?.sources) ? v.data.sources : [] } };
  if (v.data?.version !== 1 || !v.data.sections || typeof v.data.sections !== "object" || Array.isArray(v.data.sections)
    || !Array.isArray(v.data.sources)) return null;
  for (const section of Object.values(v.data.sections)) if (!section || typeof section.pending !== "boolean" || !("value" in section)) return null;
  return v;
}
export function mergeDraftCopies(rows: ManagementDraft[]): ManagementDraft[] {
  const map = new Map<string, ManagementDraft>();
  for (const row of rows) { const old = map.get(row.id); if (!old || row.sequence > old.sequence || row.sequence === old.sequence && row.done) map.set(row.id, row); }
  // A resumed copy suppresses its exact ancestors; newer work from that origin remains.
  for (const row of map.values()) for (const source of row.data.sources) {
    const old = map.get(source.id); if (old && old.sequence === source.sequence) map.set(source.id, { ...old, done: true });
  }
  return [...map.values()].filter(v => !v.done).sort((a,b) => b.updatedAt.localeCompare(a.updatedAt));
}
export function readLocalDrafts(identity: DraftIdentity): ManagementDraft[] {
  const prefix = draftScopeKey(identity), rows: ManagementDraft[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i); if (!key?.startsWith(prefix)) continue;
    try { const row = parseManagementDraft(JSON.parse(localStorage.getItem(key) ?? "null"), identity); if (row) rows.push(row); } catch { /* One damaged copy cannot hide the others. */ }
  }
  return rows;
}
export function writeLocalDraft(row: ManagementDraft) {
  const key = draftScopeKey(row) + row.id;
  const current = localStorage.getItem(key);
  if (current) { try { const old = parseManagementDraft(JSON.parse(current), row); if (old && (old.sequence > row.sequence || old.sequence === row.sequence && old.done)) return; } catch { /* Replace only this invalid copy. */ } }
  localStorage.setItem(key, JSON.stringify(row));
  if (row.done) for (const source of row.data.sources) {
    const sourceKey = draftScopeKey(row) + source.id;
    try { const old = parseManagementDraft(JSON.parse(localStorage.getItem(sourceKey) ?? "null"), row);
      if (old && old.sequence === source.sequence) localStorage.setItem(sourceKey, JSON.stringify({ ...old, done: true, data: { version: 1, sections: {}, generation: null, sources: [] } }));
    } catch { /* The completed copy retains its source resolution if cleanup fails. */ }
  }
}

export type DraftOperation = { path: string[]; beforePresent: boolean; before?: unknown; present: boolean; value?: unknown };
const plain = (v: unknown): v is Record<string, unknown> => Boolean(v && typeof v === "object" && !Array.isArray(v));
const safe = (key: string) => !["__proto__", "constructor", "prototype"].includes(key);
export function draftOperations(before: Record<string, unknown>, after: Record<string, unknown>, path: string[] = []): DraftOperation[] {
  const ops: DraftOperation[] = [];
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (!safe(key) || stableSerialize(before[key]) === stableSerialize(after[key])) continue;
    if (plain(after[key]) && (plain(before[key]) || before[key] === undefined)) ops.push(...draftOperations(plain(before[key]) ? before[key] : {}, after[key], [...path, key]));
    else ops.push({ path: [...path, key], beforePresent: Object.prototype.hasOwnProperty.call(before, key), before: before[key], present: Object.prototype.hasOwnProperty.call(after, key) && after[key] !== undefined, value: after[key] });
  }
  return ops;
}
export const ROUTE_DRAFT_FIELDS = new Set(["isRouteTagged", "routeTaggedAt", "routeReleaseAmount", "routeReleaseUpdatedAt", "routeAssignment", "routeAssignmentUpdatedAt", "routeUrgency", "routeUrgencyUpdatedAt", "managementType", "managementAmount", "managementComment", "managementUpdatedAt"]);
const EDITABLE_FIELDS = new Set(["status", "comment", "supportNote", "supportNoteUpdatedAt", "contactTime", "contactTimeUpdatedAt", "whatsAppMessageCopiedAt", "whatsAppMessageSentAt", "whatsAppMessageText", "paymentPromiseDate", "paymentPromiseUpdatedAt", "operationalReviewStatus", "operationalReviewedAt", "operationalReviewChecks", "dailyContactAttemptsByDate", "priorityDebtCap", "priorityDebtCapUpdatedAt", "updatedAt", ...ROUTE_DRAFT_FIELDS]);
export function applyDraftOperations(current: Record<string, unknown>, operations: DraftOperation[], includeRoute = false): Record<string, unknown> {
  const result = JSON.parse(JSON.stringify(current)) as Record<string, unknown>;
  for (const op of operations) {
    if (!Array.isArray(op.path) || !op.path.length || op.path.length > 8 || !op.path.every(k => typeof k === "string" && safe(k))
      || !EDITABLE_FIELDS.has(op.path[0]) || !includeRoute && ROUTE_DRAFT_FIELDS.has(op.path[0])) continue;
    // Route transitions always return to a reviewable form rather than replaying publication.
    if (op.path[0] === "status" && ["route", "route_collection", "route_not_sent"].includes(String(op.value)) && !includeRoute) continue;
    let target = result;
    for (const key of op.path.slice(0,-1)) { if (!plain(target[key])) target[key] = {}; target = target[key] as Record<string, unknown>; }
    const key = op.path[op.path.length - 1]; if (op.present) target[key] = op.value; else delete target[key];
  }
  return result;
}
export function describeManagementDraft(row: ManagementDraft): Array<{ label: string; value: string }> {
  const labels: Record<string,string> = { status:"Resultado", comment:"Comentario", supportNote:"Notas", contactTime:"Hora de contacto",
    paymentPromiseDate:"Fecha prometida", priorityDebtCap:"Tope de deuda", operationalReviewChecks:"Revisión de la unidad",
    gpsReviewed:"GPS revisado", billingGroupAbsent:"Sin grupo de facturación", whatsAppBalancesReviewed:"Saldos revisados en el grupo de WhatsApp", workshopConfirmed:"Auto confirmado en el taller", amount:"Monto", releaseAmount:"Monto para liberar",
    routeReleaseAmount:"Monto para liberar", routeAssignment:"Ruta", managementType:"Tipo de gestión", type:"Tipo de gestión",
    managementComment:"Comentario", urgency:"Urgencia", routeUrgency:"Urgencia", contactTimeDraft:"Hora de contacto",
    whatsAppMessageText:"Mensaje de WhatsApp", dailyContactAttemptsByDate:"Check de contacto" };
  const translate: Record<string,string> = { contacted:"Contactado", pending:"Pendiente", unassigned:"Sin gestionar", morning:"Mañana", afternoon:"Tarde", night:"Noche", normal:"Normal", urgent:"Urgente", very_urgent:"Muy urgente", solo_cobrar:"Solo cobrar", cobrar_o_quitar:"Cobrar o quitar", quitar:"Quitar", desiste:"Desiste" };
  const output: Array<{ label: string; value: string }> = [];
  const add = (prefix: string, key: string, value: unknown) => {
    if (key.endsWith("At") || !labels[key] || value === undefined || value === null) return;
    if (plain(value)) { for (const [k,v] of Object.entries(value)) add(prefix, k, v); return; }
    output.push({ label: `${prefix}${labels[key]}`, value: typeof value === "boolean" ? value ? "Marcado" : "Sin marcar" : translate[String(value)] ?? String(value) });
  };
  const root = row.data.sections.workspace?.value as { changes?: Record<string, DraftOperation[]>; forms?: Record<string, unknown>; contacts?: Array<{ clientId:string;date:string;shift:string;result:string }> } | undefined;
  for (const [id,ops] of Object.entries(root?.changes ?? {})) if (Array.isArray(ops)) for (const op of ops) if (Array.isArray(op.path)) add(`${id} · `, op.path[op.path.length-1], op.present ? op.value : "Sin valor");
  for (const contact of root?.contacts ?? []) output.push({ label: `${contact.clientId} · ${contact.date} · ${translate[contact.shift] ?? contact.shift}`, value: translate[contact.result] ?? contact.result });
  for (const [key,section] of Object.entries(row.data.sections)) {
    const value = section.value as Record<string, unknown> | null; if (!value) continue;
    const prefix = section.unitId ? `${section.unitId} · ` : "";
    if (key.startsWith("row:")) { add(prefix,"contactTimeDraft",value.contactTimeDraft); for (const [k,v] of Object.entries(plain(value.routePreparationDraft) ? value.routePreparationDraft : {})) add(prefix,k,v); }
  }
  for (const [key,value] of Object.entries(root?.forms ?? {})) {
    if (plain(value) && /Draft$/.test(key)) for (const [k,v] of Object.entries(value)) add("",k,v);
    if (key === "fieldManagementDraftByClient" && plain(value)) for (const [id,fields] of Object.entries(value)) if (plain(fields)) for (const [k,v] of Object.entries(fields)) add(`${id} · `,k,v);
  }
  return output.length ? output : [{ label: "Gestión", value: "Formulario abierto para continuar" }];
}
