import { applyDraftOperations, ROUTE_DRAFT_FIELDS, type DraftOperation } from "./managementDraftModel";
import { stableSerialize } from "../../stableSerialize";
import type { CollectionStatusRecord, DailyContactShift, FieldManagementType, RouteUrgency } from "./receivablesTypes";
export type PendingContactDraft = { clientId: string; date: string; shift: DailyContactShift; result: "contacted" | "pending";
  expected?: import("./managementActivityData").ContactVersion | null; conflict?: boolean };
export type RecoveredRouteDraft = { clientId: string; unitId: string; clientName: string; amount: string; routeAssignment: string; customRoute: boolean; managementType: FieldManagementType; urgency: RouteUrgency; comment: string };
export type DraftFieldConflict = { clientId: string; unitId: string; operation: DraftOperation; current: unknown };
export type ReceivablesWorkspaceDraft = {
  navigationOnly?: boolean;
  changes: Record<string, DraftOperation[]>; contacts: PendingContactDraft[]; conflicts?: DraftFieldConflict[];
  navigation: { rowId: string | null; unitId: string | null; search: string; searchDraft: string; filter: string; workflowTab: string };
  forms: { managementRouteDraft: RecoveredRouteDraft | null; recoveredRoutes: Record<string, RecoveredRouteDraft>;
    fieldManagementModalClientId: string | null; fieldManagementDraftByClient: Record<string, { type: FieldManagementType | ""; amount: string; comment: string }>;
    unitStatusRowId: string | null; unitStatusDraft: string;
    publishedRouteAmountDraftByClient: Record<string,string>; publishedRouteCommentDraftByClient: Record<string,string>;
    isAddPublishedRouteOpen: boolean; publishedRouteDraft: { clientId: string; type: FieldManagementType; amount: string; comment: string; routeAssignment: string; urgency: RouteUrgency };
    customPublishedRoute: boolean };
};
export function recoverReceivablesRecords(confirmed: Record<string, CollectionStatusRecord>, changes: ReceivablesWorkspaceDraft["changes"], units: Map<string,{ unitId:string;name:string;status?:string }>) {
  const records = { ...confirmed }, changed: string[] = [], routes: Record<string,RecoveredRouteDraft> = {},conflicts:DraftFieldConflict[]=[];
  const stamp = new Date().toISOString();
  for (const [id,ops] of Object.entries(changes ?? {})) {
    if (!units.has(id) || !Array.isArray(ops)) continue;
    const base = confirmed[id] ?? { status: "unassigned", comment: "", updatedAt: stamp };
    const safe=ops.filter(op=>{
      if(!Array.isArray(op.path)||!op.path.length)return false;
      const reviewClock=op.path.length===2 && op.path[0]==="operationalReviewChecks" && op.path[1]==="updatedAt";
      if(op.path[op.path.length-1].endsWith("At") && !reviewClock)return false;
      if(reviewClock && (!op.present || typeof op.value!=="string" || !Number.isFinite(Date.parse(op.value))))return false;
      if(ROUTE_DRAFT_FIELDS.has(op.path[0]) || op.path[0]==="status" && ["route","route_collection","route_not_sent"].includes(String(op.value)))return false;
      let current:unknown=base;for(const key of op.path)current=current&&typeof current==="object"?(current as Record<string,unknown>)[key]:undefined;
      if(stableSerialize(current)===stableSerialize(op.present?op.value:undefined))return false;
      if(!op.beforePresent && [undefined,null,"",false,0,"pending","unassigned"].includes(op.value as never))return false;
      if(stableSerialize(current)!==stableSerialize(op.beforePresent?op.before:undefined)){
        conflicts.push({clientId:id,unitId:units.get(id)!.unitId,operation:op,current});return false;
      }
      return true;
    });
    const restored = applyDraftOperations(base, safe) as CollectionStatusRecord;
    if(safe.length)restored.updatedAt = stamp;
    for (const field of ["supportNote", "contactTime", "paymentPromiseDate", "priorityDebtCap"] as const) if (safe.some(op => op.path?.[0] === field)) {
      const clock = { supportNote:"supportNoteUpdatedAt",contactTime:"contactTimeUpdatedAt",paymentPromiseDate:"paymentPromiseUpdatedAt",priorityDebtCap:"priorityDebtCapUpdatedAt" }[field];
      (restored as unknown as Record<string,unknown>)[clock] = stamp;
    }
    if (restored.operationalReviewChecks && safe.some(op=>op.path?.[0]==="operationalReviewChecks")) restored.operationalReviewChecks={
      ...restored.operationalReviewChecks,unitId:units.get(id)!.unitId,status:units.get(id)!.status ?? restored.operationalReviewChecks.status ?? "activo",
      gpsReviewed:Boolean(restored.operationalReviewChecks.gpsReviewed),billingGroupAbsent:Boolean(restored.operationalReviewChecks.billingGroupAbsent),
      updatedAt:safe.some(op=>op.path?.join(".")==="operationalReviewChecks.updatedAt") ? restored.operationalReviewChecks.updatedAt : stamp};
    records[id] = restored; if(safe.length)changed.push(id);
    if (ops.some(op => ROUTE_DRAFT_FIELDS.has(op.path?.[0]) || op.path?.[0]==="status" && ["route","route_collection","route_not_sent"].includes(String(op.value)))) {
      const values = applyDraftOperations(base, ops, true), unit = units.get(id)!;
      routes[id] = { clientId:id,unitId:unit.unitId,clientName:unit.name,amount:String(values.routeReleaseAmount ?? values.managementAmount ?? ""),
        routeAssignment:String(values.routeAssignment ?? ""),customRoute:false,managementType:(values.managementType as FieldManagementType) ?? "solo_cobrar",
        urgency:(values.routeUrgency as RouteUrgency) ?? "normal",comment:String(values.managementComment ?? values.comment ?? "") };
    }
  }
  return { records, changed, routes, conflicts };
}
