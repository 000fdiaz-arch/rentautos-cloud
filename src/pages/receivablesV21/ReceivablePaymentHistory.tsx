import { useEffect, useMemo, useState } from "react";
import { formatCurrency, formatDate } from "../../format";
import { supabase } from "../../lib/supabase";
import type { ReceivableRow } from "../../receivablesV21";
import type { Payment } from "../../types";
import { ReceiptCardContent } from "../../components/PaymentReceipt";
import { loadReceivablePaymentHistory, RECEIVABLE_HISTORY_PAGE_SIZE, type ReceivableHistoryPage } from "./paymentHistoryData";
import "./receivablePaymentHistory.css";

type Props = { row: ReceivableRow; owner?: string | null; payments?: Payment[]; historyLoaded?: boolean; today: string; onClose: () => void };
type Snapshot = { scope: string; phase: "ready" | "error"; data?: ReceivableHistoryPage };
const money = (value: number | undefined) => typeof value === "number" && Number.isFinite(value) ? formatCurrency(value) : "No consta";
const dateLabel = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date ?? "") && Number.isFinite(new Date(`${date}T12:00:00`).getTime()) ? formatDate(new Date(`${date}T12:00:00`)) : "Sin fecha";
function hasReceiptSnapshot(payment: Payment): boolean {
  return Boolean(payment.receiptNumber) && dateLabel(payment.dateApplied) !== "Sin fecha"
    && ["daily", "weekly", "biweekly", "monthly"].includes(payment.frequency)
    && [payment.amountReceived, payment.appliedToRent, payment.rentAmount, payment.balanceAfter,
      payment.installmentsPaidAfter, payment.installmentsRemainingAfter].every(Number.isFinite);
}

export function ReceivablePaymentHistory({ row, owner, payments = [], historyLoaded = false, today, onClose }: Props) {
  const applicationLabel = row.installmentConcept === "parts" ? "Aplicado a piezas" : "Aplicado a renta";
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(0);
  const [retry, setRetry] = useState(0);
  const [invoice, setInvoice] = useState<Payment | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const validDates = !from || !to || from <= to;
  const signature = useMemo(() => JSON.stringify(payments.filter(payment => payment.clientId === row.id)), [payments, row.id]);
  const scope = JSON.stringify([owner, row.id, from, to, page, retry, today, signature]);
  const localPayments = useMemo(() => [...new Map(payments.filter(payment => payment.clientId === row.id
    && (!from || payment.dateApplied >= from) && (!to || payment.dateApplied <= to)).map(payment => [payment.id, payment])).values()]
    .sort((a, b) => String(b.dateApplied).localeCompare(String(a.dateApplied)) || String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")) || b.id.localeCompare(a.id)), [payments, row.id, from, to]);

  useEffect(() => { if (!owner && page > 0 && page * RECEIVABLE_HISTORY_PAGE_SIZE >= localPayments.length) setPage(0); }, [owner, page, localPayments.length]);

  useEffect(() => {
    if (!owner || !row.hasActiveClient || !validDates) return;
    const controller = new AbortController();
    void loadReceivablePaymentHistory(owner, row.id, today, from, to, page, controller.signal).then(data => {
      if (controller.signal.aborted) return;
      if (page > 0 && page * RECEIVABLE_HISTORY_PAGE_SIZE >= data.total) { setPage(0); return; }
      setSnapshot({ scope, phase: "ready", data });
    }).catch(() => { if (!controller.signal.aborted) setSnapshot({ scope, phase: "error" }); });
    return () => controller.abort();
  }, [scope, owner, row.id, row.hasActiveClient, validDates, today, from, to, page]);

  useEffect(() => {
    if (!owner || !row.hasActiveClient) return;
    let timer: number | undefined;
    const refresh = () => { window.clearTimeout(timer); timer = window.setTimeout(() => setRetry(value => value + 1), 200); };
    window.addEventListener("focus", refresh);
    const channel = supabase?.channel(`cxc-v21-history:${owner}:${row.id}`).on("postgres_changes",
      { event: "*", schema: "public", table: "payments_cloud", filter: `user_id=eq.${owner}` }, refresh).subscribe();
    return () => { window.clearTimeout(timer); window.removeEventListener("focus", refresh); if (channel) void supabase?.removeChannel(channel); };
  }, [owner, row.id, row.hasActiveClient]);

  const current = snapshot?.scope === scope ? snapshot : null;
  const loading = Boolean(owner && !current && row.hasActiveClient && validDates);
  const failed = current?.phase === "error";
  const data = owner ? current?.data : { payments: localPayments.slice(page * RECEIVABLE_HISTORY_PAGE_SIZE, (page + 1) * RECEIVABLE_HISTORY_PAGE_SIZE), total: localPayments.length };
  const records = data?.payments ?? [];
  const offset = page * RECEIVABLE_HISTORY_PAGE_SIZE;
  const changeDates = (value: string, field: "from" | "to") => { (field === "from" ? setFrom : setTo)(value); setPage(0); };
  if (invoice) return <section className="ar-payment-history" aria-label={`Historial de pagos de ${row.unitId}`}>
    <div className="ar-payment-history-heading"><div><h2>Factura {invoice.receiptNumber || "sin número"}</h2><p>{dateLabel(invoice.dateApplied)} · {invoice.clientUnit || row.unitId} · {invoice.clientName || row.name}</p></div>
      <button type="button" className="ar-history-back" autoFocus onClick={() => setInvoice(null)}>Volver al historial</button></div>
    <section className="ar-history-receipt-view" aria-label={`Factura ${invoice.receiptNumber || invoice.id}`}>
      {hasReceiptSnapshot(invoice) ? <div className="receipt-card receipt-card--history receipt-card--image-export">
        <ReceiptCardContent payment={invoice} format="history" />
      </div> : <p className="ar-history-message" role="alert">Este recibo no tiene los datos históricos suficientes para mostrar la factura.</p>}
    </section>
  </section>;
  return <section className="ar-payment-history" aria-label={`Historial de pagos de ${row.unitId}`}>
    <div className="ar-payment-history-heading"><div><h2>Historial de pagos</h2><p>{row.unitId} · {row.name}</p></div>
      <button type="button" className="ar-history-back" onClick={onClose}>Volver a gestión</button></div>
    {!row.hasActiveClient ? <p className="ar-history-message">Esta unidad no tiene un cliente vinculado para consultar su historial.</p> : <>
      <div className="ar-history-filters"><label>Desde<input type="date" value={from} onChange={event => changeDates(event.target.value, "from")} /></label>
        <label>Hasta<input type="date" value={to} onChange={event => changeDates(event.target.value, "to")} /></label>
        <button type="button" onClick={() => { setFrom(""); setTo(""); setPage(0); }}>Todas las fechas</button>
        <button type="button" onClick={() => setRetry(value => value + 1)} disabled={loading}>Actualizar</button></div>
      {!validDates ? <p role="alert">La fecha Desde debe ser anterior o igual a Hasta.</p> : loading ? <p className="ar-history-message" role="status">Consultando historial…</p>
        : failed ? <div className="ar-history-message" role="alert">No se pudo consultar el historial. <button type="button" onClick={() => setRetry(value => value + 1)}>Reintentar</button></div>
        : <>
          {!owner && !historyLoaded ? <p className="ar-history-local-note">Pagos disponibles en esta sesión; el historial completo requiere conexión.</p> : null}
          {!records.length ? <p className="ar-history-message">{from || to ? "No hay pagos en estas fechas." : "No hay pagos registrados para este cliente."}</p> : <div className="ar-history-records">
            <div className="ar-history-column-labels" aria-hidden="true"><span>Fecha y recibo</span><span>Monto</span><span>{applicationLabel}</span><span>Método</span><span>Consulta</span></div>
            {records.map(payment => <article className="ar-history-record" key={payment.id} aria-label={`Recibo ${payment.receiptNumber || payment.id}`}>
              <div className="ar-history-record-main"><div><strong>{dateLabel(payment.dateApplied)}</strong><small>Recibo {payment.receiptNumber || "sin número"} · {payment.clientUnit || row.unitId}</small></div>
                <div><span className="ar-history-mobile-label">Monto</span><strong className={payment.amountReceived < 0 ? "is-negative" : "ar-history-amount"}>{money(payment.amountReceived)}</strong>{payment.paymentMethod === "Descuento" ? <small>Ajuste por descuento</small> : payment.amountReceived < 0 ? <small>Reverso / devolución</small> : null}</div>
                <div><span className="ar-history-mobile-label">{applicationLabel}</span><strong>{money(payment.appliedToRent)}</strong></div>
                <div><span className="ar-history-mobile-label">Método</span><span>{payment.paymentMethod || "Sin método"}</span>{payment.paymentContext === "provisional_rental" ? <small>Alquiler provisional</small> : null}</div>
                <button type="button" aria-label={`Ver factura ${payment.receiptNumber || payment.id}`} onClick={() => setInvoice(payment)}>Ver factura</button></div>
            </article>)}
          </div>}
          <nav className="ar-history-pagination" aria-label="Páginas del historial de pagos"><button type="button" disabled={page === 0} onClick={() => setPage(value => value - 1)}>Más recientes</button>
            <span>{data?.total ? `${offset + 1}–${offset + records.length} de ${data.total} registros` : "0 registros"}</span>
            <button type="button" disabled={!data || offset + records.length >= data.total} onClick={() => setPage(value => value + 1)}>Más antiguos</button></nav>
        </>}
    </>}
  </section>;
}
