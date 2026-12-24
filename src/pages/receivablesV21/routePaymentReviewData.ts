import { refreshCloudDailyRouteMinimums } from "../../cloud/routeDailyMinimums";
import { getCloudClient } from "../../cloud/cloudClient";
import { isLocalContactCopy } from "./contactCopyMode";
import { parseRoutePaymentReviews, validateRoutePaymentDecision, type RoutePaymentReview, type RoutePaymentDecision } from "./routePaymentReview";

export async function readRoutePaymentReviews(owner: string, signal: AbortSignal): Promise<RoutePaymentReview[]> {
  if (isLocalContactCopy()) {
    const local = await import("./routePaymentReviewLocal");
    return local.readLocalRoutePaymentReviews(owner, signal);
  }
  await refreshCloudDailyRouteMinimums(owner);
  signal.throwIfAborted();
  const { data, error } = await getCloudClient().rpc("read_cxc_v21_route_payment_reviews", { p_user_id: owner }).abortSignal(signal);
  if (error) throw error;
  return parseRoutePaymentReviews(data);
}
export async function saveRoutePaymentDecision(owner: string, review: RoutePaymentReview, input: RoutePaymentDecision): Promise<void> {
  const decision = validateRoutePaymentDecision(review, input);
  if (isLocalContactCopy()) {
    const local = await import("./routePaymentReviewLocal");
    await local.saveLocalRoutePaymentDecision(owner, review, decision); return;
  }
  await refreshCloudDailyRouteMinimums(owner, review.clientId);
  const { data, error } = await getCloudClient().rpc("resolve_cxc_v21_route_payment_review", {
    p_user_id: owner, p_client_id: review.clientId, p_published_at: review.publishedAt,
    p_source_key: review.sourceKey, p_route_version: review.routeVersion,
    p_action: decision.action, p_note: decision.note, p_remaining_amount: decision.action === "edit" ? decision.remainingAmount : null
  });
  if (error) throw error;
  if (!data || data.action !== decision.action || data.clientId !== review.clientId || data.publishedAt !== review.publishedAt || !data.savedAt) {
    throw new Error("No se pudo confirmar el guardado. Actualiza la revisión antes de continuar.");
  }
}
