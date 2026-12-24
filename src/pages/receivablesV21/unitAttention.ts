import type { ReceivableRow } from "../../receivablesV21";
import type { CollectionRequirement } from "./periodCommitment";
import type { CollectionStatusRecord, DailyContactAttempts, DailyContactSaveStates, DailyContactShift } from "./receivablesTypes";
import { operationalReviewProgress, normalizeReviewValue } from "./operationalReview";
import { stableEqual } from "../../stableSerialize";

export type UnitAttention = { blocked: boolean; reason: string; retry?: boolean };
const READY: UnitAttention = { blocked: false, reason: "" };
export function unitAttention({ row, admin, loaded, record, confirmed, requirement, saving, saveError, contactSaves, dailyContacts, routeConfirmed, shift = "morning", today }: {
  row: ReceivableRow; admin: boolean; loaded: boolean; record?: CollectionStatusRecord; confirmed?: CollectionStatusRecord;
  requirement?: CollectionRequirement; saving?: boolean; saveError?: boolean; contactSaves?: DailyContactSaveStates;
  dailyContacts?: DailyContactAttempts; routeConfirmed?: boolean; shift?: DailyContactShift;
  today: string;
}): UnitAttention {
  if (admin) return READY;
  const active = row.hasActiveClient && normalizeReviewValue(row.operationalStatus ?? "activo") === "activo";
  if (saveError) return { blocked: true, reason: "No se guardó la gestión. Reintenta antes de avanzar.", retry: true };
  if (Object.values(contactSaves ?? {}).includes("error")) return { blocked: true, reason: "No se guardó un check de contacto. Vuelve a marcarlo antes de avanzar." };
  if (saving || Object.values(contactSaves ?? {}).includes("saving")) return { blocked: true, reason: "Guardando… espera la confirmación para avanzar." };
  if (!loaded) return { blocked: true, reason: "Comprobando la gestión guardada de esta unidad." };
  if (!stableEqual(record ?? null,confirmed ?? null)) return { blocked: true, reason: "Guarda los cambios de esta unidad antes de avanzar." };
  if (!active) {
    const review = operationalReviewProgress(confirmed, row.unitId, row.operationalStatus ?? "activo");
    if (review.complete) return READY;
    return { blocked: true, reason: review.requiresWhatsAppCheck ? "Revisa los saldos en el grupo de WhatsApp y confirma para avanzar."
      : !review.gpsReviewed ? "Falta confirmar GPS revisado."
      : review.requiresWorkshopCheck && !review.workshopConfirmed ? "Debes confirmar que el auto está en el taller para avanzar."
      : "Falta confirmar Sin grupo de facturación." };
  }
  if (!requirement || requirement.status === "checking") return { blocked: true, reason: "Comprobando la renta y el compromiso del período." };
  if (record?.isRouteTagged && !routeConfirmed) return { blocked: true, reason: "Completa y confirma el envío a ruta antes de avanzar." };
  if (requirement.status === "fulfilled") return operationalReviewProgress(confirmed, row.unitId, row.operationalStatus ?? "activo", today).complete
    ? READY : { blocked: true, reason: "Revisa los saldos en el grupo de WhatsApp y confirma para avanzar." };
  if (requirement.status === "review") return READY;
  if (dailyContacts?.[shift]?.result === "contacted") return READY;
  const shiftLabel = { morning: "Mañana", afternoon: "Tarde", night: "Noche" }[shift];
  if (!confirmed?.supportNote?.trim()) return { blocked: true, reason: `Marca el check de ${shiftLabel} para avanzar o anota la gestión para enviarla a ruta.` };
  if (routeConfirmed || confirmed.status === "contacted") return READY;
  return { blocked: true, reason: `Marca el check de ${shiftLabel} o completa el envío a ruta para avanzar.` };
}
