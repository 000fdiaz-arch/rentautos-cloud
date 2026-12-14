// Invalidate route reads only after the server confirms a CxC decision.
export const ROUTE_DECISION_SAVED = "rentautos:route-decision-saved";
export const ROUTE_DECISION_STORAGE_KEY = "rentautos.route-decision-saved.v1";

export function notifyRouteDecisionSaved(owner: string): void {
  window.dispatchEvent(new CustomEvent(ROUTE_DECISION_SAVED, { detail: { owner } }));
  try {
    localStorage.setItem(ROUTE_DECISION_STORAGE_KEY, JSON.stringify({ owner, revision: crypto.randomUUID() }));
  } catch { /* Realtime and periodic validation also cover unavailable storage. */ }
}
