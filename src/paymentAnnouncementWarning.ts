import { formatCurrency } from "./format";
import type { NotifiedPayment } from "./pages/payments/paymentTypes";

export type PaymentAnnouncement = {
  amount: number;
  confirmedInBank?: boolean;
};

export type AnnouncedRoutePayment = {
  id: string;
  status: string;
  cash_amount: number;
  bank_amount: number;
  confirmed_cash_amount: number;
  confirmed_bank_amount: number;
  bank_confirmed_visually_at: string | null;
  bank_settled_payment_id: string | null;
};

export function collectPaymentAnnouncements(reports: AnnouncedRoutePayment[], notices: NotifiedPayment[]): PaymentAnnouncement[] {
  const reportIds = new Set(reports.map(report => report.id));
  const announcements: PaymentAnnouncement[] = [];
  for (const report of reports) {
    if (report.status === "cancelled") continue;
    const confirmedInBank = Boolean(report.bank_confirmed_visually_at) && !report.bank_settled_payment_id;
    const amount = Math.max(0, Number(report.cash_amount) - Number(report.confirmed_cash_amount))
      + (confirmedInBank ? Number(report.bank_amount) : Math.max(0, Number(report.bank_amount) - Number(report.confirmed_bank_amount)));
    if (amount > 0) announcements.push({ amount, confirmedInBank });
  }
  for (const notice of notices) {
    if (notice.routeReportId && reportIds.has(notice.routeReportId)) continue;
    if (notice.amount > 0) announcements.push({ amount: notice.amount, confirmedInBank: Boolean(notice.routeBankConfirmedAt) });
  }
  return announcements;
}

export function buildAdditionalPaymentConfirmation(unitId: string, amount: number, existing: PaymentAnnouncement[]): string {
  const heading = existing.length === 1 ? "un pago anunciado" : `${existing.length} pagos anunciados`;
  const details = existing.map(payment => `${formatCurrency(payment.amount)} · ${payment.confirmedInBank ? "Confirmado en banco" : "Pendiente de confirmar"}`).join("\n");
  return `${unitId} ya tiene ${heading}:\n${details}\n\n¿Este es otro pago de ${formatCurrency(amount)}? Acepta solo si es un pago adicional; si es el mismo, cancela para evitar duplicarlo.`;
}
