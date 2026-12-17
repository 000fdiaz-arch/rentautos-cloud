import type { CollectionStatusRecord, OperationalReviewChecks } from "./receivablesTypes";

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
    updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : ""
  };
}

export function operationalReviewProgress(record: Pick<CollectionStatusRecord, "operationalReviewChecks"> | undefined, unitId: string, status: string) {
  const requiresBillingGroupCheck = normalizeReviewValue(status) === "libre";
  const checks = record?.operationalReviewChecks;
  const matches = checks && normalizeReviewValue(checks.unitId) === normalizeReviewValue(unitId)
    && checks.status === normalizeReviewValue(status);
  // A legacy blanket confirmation does not prove the required checks.
  const gpsReviewed = Boolean(matches && checks.gpsReviewed === true);
  const billingGroupAbsent = Boolean(matches && checks.billingGroupAbsent === true);
  return {
    gpsReviewed, billingGroupAbsent, requiresBillingGroupCheck,
    total: requiresBillingGroupCheck ? 2 : 1,
    completed: Number(gpsReviewed) + (requiresBillingGroupCheck ? Number(billingGroupAbsent) : 0),
    complete: gpsReviewed && (!requiresBillingGroupCheck || billingGroupAbsent)
  };
}
