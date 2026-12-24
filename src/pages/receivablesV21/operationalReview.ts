import type { CollectionStatusRecord, OperationalReviewChecks } from "./receivablesTypes";
import { getBusinessDateKey } from "../../billing";

export function normalizeReviewValue(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
}

export function parseOperationalReviewChecks(value: unknown): OperationalReviewChecks | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const row = value as Record<string, unknown>;
  if (typeof row.unitId !== "string" || !row.unitId.trim() || typeof row.status !== "string" || !row.status.trim()) return undefined;
  return {
    unitId: row.unitId.trim().toUpperCase(),
    status: normalizeReviewValue(row.status),
    gpsReviewed: row.gpsReviewed === true,
    billingGroupAbsent: row.billingGroupAbsent === true,
    whatsAppBalancesReviewed: row.whatsAppBalancesReviewed === true,
    workshopConfirmed: row.workshopConfirmed === true,
    updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : ""
  };
}

export function operationalReviewProgress(record: Pick<CollectionStatusRecord, "operationalReviewChecks"> | undefined, unitId: string, status: string, today?: string) {
  const normalizedStatus = normalizeReviewValue(status);
  const requiresWhatsAppCheck = normalizedStatus === "activo";
  const requiresWorkshopCheck = ["taller", "chapisteria", "custodia", "libre"].includes(normalizedStatus);
  const requiresBillingGroupCheck = normalizedStatus === "libre";
  const checks = record?.operationalReviewChecks;
  const reviewedAt = new Date(checks?.updatedAt ?? "");
  // Active units review WhatsApp balances once per business day.
  const currentDay = !today || !requiresWhatsAppCheck
    || Number.isFinite(reviewedAt.getTime()) && getBusinessDateKey(reviewedAt) === today;
  const matches = checks && normalizeReviewValue(checks.unitId) === normalizeReviewValue(unitId)
    && checks.status === normalizeReviewValue(status) && currentDay;
  // A legacy blanket confirmation does not prove the required checks.
  const gpsReviewed = Boolean(matches && checks.gpsReviewed === true);
  const billingGroupAbsent = Boolean(matches && checks.billingGroupAbsent === true);
  const whatsAppBalancesReviewed = Boolean(matches && checks.whatsAppBalancesReviewed === true);
  const workshopConfirmed = Boolean(matches && checks.workshopConfirmed === true);
  const required = requiresWhatsAppCheck ? [whatsAppBalancesReviewed]
    : [gpsReviewed, ...(requiresWorkshopCheck ? [workshopConfirmed] : []), ...(requiresBillingGroupCheck ? [billingGroupAbsent] : [])];
  return {
    gpsReviewed, billingGroupAbsent, whatsAppBalancesReviewed, workshopConfirmed,
    requiresWhatsAppCheck, requiresWorkshopCheck, requiresBillingGroupCheck,
    total: required.length,
    completed: required.filter(Boolean).length,
    complete: required.every(Boolean)
  };
}
