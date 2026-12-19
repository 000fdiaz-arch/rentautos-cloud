import type { ReceivableRow } from "../../receivablesV21";
import type { CollectionRequirement } from "./periodCommitment";
import type { CollectionStatusRecord, DailyContactAttempts, DailyContactSaveStates, DailyContactShift } from "./receivablesTypes";
import { operationalReviewProgress, normalizeReviewValue } from "./operationalReview";
import { stableEqual } from "../../stableSerialize";

export type UnitAttention = { blocked: boolean; reason: string; retry?: boolean };
const READY: UnitAttention = { blocked: false, reason: "" };
export function unitAttention({ row, admin, loaded, record, confirmed, requirement, saving, saveError, contactSaves, dailyContacts, routeConfirmed, shift = "morning" }: {
  row: ReceivableRow; admin: boolean; loaded: boolean; record?: CollectionStatusRecord; confirmed?: CollectionStatusRecord;
  requirement?: CollectionRequirement; saving?: boolean; saveError?: boolean; contactSaves?: DailyContactSaveStates;
  dailyContacts?: DailyContactAttempts; routeConfirmed?: boolean; shift?: DailyContactShift;
}): UnitAttention {
  if (admin) return READY;
  if (saveError) return { blocked: true, reason: "No se guardó la gestión. Reintenta antes de avanzar.", retry: true };
  if (Object.values(contactSaves ?? {}).includes("error")) return { blocked: true, reason: "No se guardó un check de contacto. Vuelve a marcarlo antes de avanzar." };
  if (saving || Object.values(contactSaves ?? {}).includes("saving")) return { blocked: true, reason: "Guardando… espera la confirmación para avanzar." };
  if (!loaded) return { blocked: true, reason: "Comprobando la gestión guardada de esta unidad." };
  if (!stableEqual(record ?? null,confirmed ?? null)) return { blocked: true, reason: "Guarda los cambios de esta unidad antes de avanzar." };
  const active = row.hasActiveClient && normalizeReviewValue(row.operationalStatus ?? "activo") === "activo";
  if (!active) {
    const review = operationalReviewProgress(confirmed, row.unitId, row.operationalStatus ?? "activo");
    if (review.complete) return READY;
    return { blocked: true, reason: review.requiresBillingGroupCheck && !review.gpsReviewed && !review.billingGroupAbsent ? "Completa GPS revisado y Sin grupo de facturación para avanzar."
      : !review.gpsReviewed ? "Falta confirmar GPS revisado." : "Falta confirmar Sin grupo de facturación." };
  }
  if (!requirement || requirement.status === "checking") return { blocked: true, reason: "Comprobando la renta y el compromiso del período." };
  if (record?.isRouteTagged && !routeConfirmed) return { blocked: true, reason: "Completa y confirma el envío a ruta antes de avanzar." };
  if (requirement.status === "fulfilled" || requirement.status === "review") return READY;
  if (dailyContacts?.[shift]?.result === "contacted") return READY;
  const shiftLabel = { morning: "Mañana", afternoon: "Tarde", night: "Noche" }[shift];
  if (!confirmed?.supportNote?.trim()) return { blocked: true, reason: `Marca el check de ${shiftLabel} para avanzar o anota la gestión para enviarla a ruta.` };
  if (routeConfirmed || ["contacted", "covered", "paid", "no_answer", "reminder", "call_later"].includes(confirmed.status)) return READY;
  return { blocked: true, reason: `Marca el check de ${shiftLabel} o completa el envío a ruta para avanzar.` };
}
