export type RoutePaymentReview = {
  clientId: string; unitId: string; name: string; publishedAt: string;
  routeVersion: string; sourceKey: string; confirmedAmount: number;
  lastConfirmedAt: string; rentPaidToday: number; releaseAmount: number;
  remainingAmount: number; instructions: string; hasUnconfirmedPart: boolean;
  routeAssignment?: string; zone?: string;
};
export type RoutePaymentDecision = { action: "keep" | "edit" | "remove"; note: string; remainingAmount?: number };
export function validateRoutePaymentDecision(review: RoutePaymentReview, decision: RoutePaymentDecision): RoutePaymentDecision {
  const note = decision.note.trim();
  if (!["keep", "edit", "remove"].includes(decision.action)) throw new Error("Selecciona qué debe pasar con la unidad.");
  if (!note || note.length > 2000) throw new Error("Escribe las instrucciones o lo acordado, hasta 2.000 caracteres.");
  if (decision.action === "keep" && review.remainingAmount <= 0) throw new Error("Ya se cubrió lo solicitado. Retira la unidad o edita lo que debe cobrarse.");
  if (decision.action === "edit") {
    if (review.hasUnconfirmedPart) throw new Error("Falta confirmar una parte del pago. Puedes mantener o retirar la unidad; el monto se podrá editar cuando se confirme.");
    const amount = decision.remainingAmount;
    if (amount === undefined || !Number.isFinite(amount) || amount <= 0 || amount > 999999999.99 || Math.abs(amount * 100 - Math.round(amount * 100)) > .00001) {
      throw new Error("El monto que falta cobrar debe ser mayor que cero y tener máximo dos decimales.");
    }
  }
  return { ...decision, note };
}
export function parseRoutePaymentReviews(value: unknown): RoutePaymentReview[] {
  if (!Array.isArray(value)) throw new Error("No se pudo comprobar la lista de pagos confirmados.");
  return value.map(row => {
    if (!row || ["clientId", "unitId", "publishedAt", "routeVersion", "sourceKey", "lastConfirmedAt"].some(key => typeof row[key] !== "string" || !row[key])
      || ["confirmedAmount", "rentPaidToday", "releaseAmount", "remainingAmount"].some(key => !Number.isFinite(row[key]) || row[key] < 0)
      || typeof row.hasUnconfirmedPart !== "boolean" || typeof row.instructions !== "string") throw new Error("La información de la revisión está incompleta. Actualiza antes de decidir.");
    return { ...row, name: typeof row.name === "string" ? row.name : "" } as RoutePaymentReview;
  });
}
