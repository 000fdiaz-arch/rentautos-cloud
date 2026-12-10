export type RoutePaymentAmounts = {
  businessDate: string; receivedToday: number; rentFromTodayPayments: number | null;
  previousPendingAmount: number; previousPayments: Array<{ date: string; amount: number }>;
};
type ReviewEvent = { amount: number; at: string; rent?: number };

// Presentation only: preserve the original events and review fingerprints.
export function routePaymentAmounts(events: Record<string, ReviewEvent>, seen: Record<string, ReviewEvent> | undefined,
  today: string, rentByEvent: Record<string, number | null> = {}): RoutePaymentAmounts {
  let receivedToday = 0, rentToday = 0, knownRent = true;
  const previous = new Map<string, number>();
  const round = (amount: number) => Math.round(amount * 100) / 100;
  const dateFormat = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Panama", year: "numeric", month: "2-digit", day: "2-digit" });
  for (const [key, event] of Object.entries(events)) {
    const date = dateFormat.format(new Date(event.at));
    if (date === today) {
      receivedToday += event.amount;
      const rent = key in rentByEvent ? rentByEvent[key] : event.rent;
      if (rent == null) knownRent = false;
      else rentToday += Math.min(event.amount, Math.max(0, rent));
    }
    if (date < today && JSON.stringify(event) !== JSON.stringify(seen?.[key])) {
      const pending = Math.max(0, event.amount - (seen?.[key]?.amount ?? 0));
      if (pending > 0) previous.set(date, (previous.get(date) ?? 0) + pending);
    }
  }
  const previousPayments = [...previous].sort(([a], [b]) => a.localeCompare(b)).map(([date, amount]) => ({ date, amount: round(amount) }));
  return { businessDate: today, receivedToday: round(receivedToday), rentFromTodayPayments: knownRent ? round(rentToday) : null,
    previousPendingAmount: round(previousPayments.reduce((sum, row) => sum + row.amount, 0)), previousPayments };
}

export type RoutePaymentReview = {
  clientId: string; unitId: string; name: string; publishedAt: string;
  routeVersion: string; sourceKey: string; confirmedAmount: number;
  lastConfirmedAt: string; rentPaidToday: number; releaseAmount: number;
  remainingAmount: number; instructions: string; hasUnconfirmedPart: boolean;
  routeAssignment?: string; zone?: string; amounts?: RoutePaymentAmounts;
};
export type RoutePaymentDecision = { action: "keep" | "edit" | "remove"; note: string; remainingAmount?: number };
export function validateRoutePaymentDecision(review: RoutePaymentReview, decision: RoutePaymentDecision): RoutePaymentDecision {
  const note = decision.note.trim();
  if (!["keep", "edit", "remove"].includes(decision.action)) throw new Error("Selecciona qué debe pasar con la unidad.");
  if (note.length > 2000) throw new Error("La nota puede tener hasta 2.000 caracteres.");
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
    if (row.amounts !== undefined) {
      const a = row.amounts;
      const date = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
      const amount = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0;
      if (!a || !date(a.businessDate) || !amount(a.receivedToday) || !amount(a.previousPendingAmount)
        || !(a.rentFromTodayPayments === null || amount(a.rentFromTodayPayments) && a.rentFromTodayPayments <= a.receivedToday)
        || !Array.isArray(a.previousPayments) || a.previousPayments.some((p: { date: unknown; amount: unknown } | null) => !p || !date(p.date) || p.date >= a.businessDate || !amount(p.amount))
        || Math.abs(a.previousPayments.reduce((sum: number, p: { amount: number }) => sum + p.amount, 0) - a.previousPendingAmount) > .005) {
        throw new Error("No se pudo comprobar el desglose de los pagos. Actualiza antes de decidir.");
      }
    }
    return { ...row, name: typeof row.name === "string" ? row.name : "" } as RoutePaymentReview;
  });
}
