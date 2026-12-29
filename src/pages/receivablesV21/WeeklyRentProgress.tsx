import { formatCurrency, formatDate } from "../../format";
import type { WeeklyRentSummary } from "./weeklyRentSummary";
import "./weeklyRentProgress.css";

export function WeeklyRentProgress({ summary, ready, isParts = false }: { summary: WeeklyRentSummary; ready: boolean; isParts?: boolean }) {
  const dateLabel = (date: string) => formatDate(new Date(`${date}T12:00:00`));
  const complete = ready && summary.unclassifiedPayments === 0;
  const countReady = complete && summary.dailyRent > 0;
  const covered = Math.min(summary.paidInstallments, summary.chargeDays);
  const ahead = Math.max(0, summary.paidInstallments - summary.chargeDays);
  return <section className={`ar-weekly-rent ${countReady && summary.target > 0 && summary.remaining === 0 ? "is-covered" : ""}`} aria-label={isParts ? "Cumplimiento de piezas semanal" : "Cumplimiento de renta semanal"} title={`Cuenta las letras completas cubiertas con lo aplicado a ${isParts ? "piezas" : "renta"} desde el lunes hasta hoy. No incluye otros cargos, multas ni boletas.`}>
    <div className="ar-weekly-rent-heading"><h3>{isParts ? "Piezas de esta semana" : "Renta de esta semana"}</h3></div>
    <strong className="ar-weekly-rent-installments" aria-live="polite">{!ready ? "Verificando pagos…" : !complete ? "Renta por verificar" : summary.dailyRent <= 0 ? "Falta definir el monto de la letra" : summary.chargeDays === 0 ? "Sin letras exigibles hasta hoy" : `${covered} de ${summary.chargeDays} ${summary.chargeDays === 1 ? "letra pagada" : "letras pagadas"}`}</strong>
    <div className="ar-weekly-rent-values">
      <div><span>{isParts ? "Aplicado a piezas" : ready && !complete ? "Renta identificada" : "Solo a renta"}</span><strong>{ready ? formatCurrency(summary.paid) : "…"}</strong></div>
      <div><span>Falta hasta hoy</span><strong>{complete ? formatCurrency(summary.remaining) : "…"}</strong></div>
    </div>
    <details className="ar-weekly-rent-details">
      <summary>Ver desglose</summary>
      <p className="ar-weekly-rent-dates">{dateLabel(summary.start)} — hoy, {dateLabel(summary.asOf)}</p>
      <dl className="ar-weekly-rent-detail-values">
        <div><dt>Total recibido</dt><dd>{ready ? formatCurrency(summary.received) : "…"}</dd></div>
        <div><dt>Exigible hasta hoy</dt><dd>{formatCurrency(summary.target)}</dd></div>
        {ready && summary.otherChargesPaid > 0 ? <div><dt>Otros cargos</dt><dd>{formatCurrency(summary.otherChargesPaid)}</dd></div> : null}
        {ready && summary.savingsPaid > 0 ? <div><dt>Ahorro</dt><dd>{formatCurrency(summary.savingsPaid)}</dd></div> : null}
      </dl>
      <div className="ar-weekly-rent-foot"><span>Letra diaria: {formatCurrency(summary.dailyRent)}</span>
        {countReady && ahead > 0 ? <strong>{ahead} {ahead === 1 ? "letra adelantada" : "letras adelantadas"}</strong> : null}
        {countReady && summary.partialPayment > 0 ? <span>Abono parcial: {formatCurrency(summary.partialPayment)} para la siguiente letra.</span> : null}
      </div>
    </details>
    {ready && summary.unclassifiedPayments > 0 ? <small>{summary.unclassifiedPayments} pagos sin desglose de renta.</small> : null}
  </section>;
}
