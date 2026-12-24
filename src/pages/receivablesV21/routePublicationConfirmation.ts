import { activeRouteDeltaFromPayload, type ActiveRouteDelta } from "../../cloudData";

// Do not interpret the old JSON-only response, an empty acknowledgement or
// missing custody columns as confirmation of a successful publication.
export function routePublicationConfirmation(value: unknown, clientId: string, unitId: string): ActiveRouteDelta {
  const invalid = () => new Error("La publicación no devolvió una confirmación completa de la unidad.");
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid();
  const row = value as Record<string, unknown>;
  if (row.client_id !== clientId || !row.data || typeof row.data !== "object" || Array.isArray(row.data)
    || typeof row.in_custody !== "boolean") throw invalid();
  for (const field of ["custody_since", "custody_changed_at"]) {
    if (row[field] !== null && (typeof row[field] !== "string" || !Number.isFinite(Date.parse(row[field] as string)))) throw invalid();
  }
  const delta = activeRouteDeltaFromPayload({ eventType: "UPDATE", new: row });
  if (!delta?.item || delta.clientId !== clientId || delta.item.unitId !== unitId
    || delta.item.removedAt || !(delta.item.releaseAmount > 0) || !delta.item.routeAssignment?.trim()) throw invalid();
  // Preserve server attribution even with an older shared route normalizer.
  const data = row.data as Record<string, unknown>;
  const item = {
    ...delta.item,
    publishedBy: typeof data.publishedBy === "string" ? data.publishedBy : undefined,
    publishedByName: typeof data.publishedByName === "string" ? data.publishedByName : undefined,
    publishedRecordedAt: typeof data.publishedRecordedAt === "string" ? data.publishedRecordedAt : undefined
  };
  return { ...delta, item };
}
