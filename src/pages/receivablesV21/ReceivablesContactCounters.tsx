import type { CollectionContactFilter, CollectionContactSummary } from "./collectionContactSummary";
import "./collectionContactCounters.css";
import type { ContactShiftAccess } from "./contactShiftAccess";

export function ReceivablesContactCounters({ summary, paymentsReady, paymentError, onRetry, activeFilter = "all", onFilterChange, shiftAccess, collectionsReady = true, paymentReviewUnits = [] }: {
  summary: CollectionContactSummary; paymentsReady: boolean; paymentError?: string; onRetry?: () => void;
  activeFilter?: CollectionContactFilter; onFilterChange?: (filter: CollectionContactFilter) => void;
  shiftAccess?: ContactShiftAccess;
  collectionsReady?: boolean;
  paymentReviewUnits?: string[];
}) {
  return <section className="ar-contact-counters" aria-label="Resumen de contactos de hoy">
    <div className="ar-contact-counter-group" role="group" aria-label="Contactos pendientes por turno" title="Contactos pendientes de la cartera y, en Mañana, revisiones operativas de autos. Las unidades activas que ya figuran como Contactado no vuelven a asignarse.">
      <div className="ar-contact-counter-heading"><span className="ar-contact-counter-caption">Contactos que faltan por turno</span></div>
      <p className="ar-contact-counter-help">Mañana incluye revisiones de autos pendientes. Ver todas: cartera completa.</p>
      <div className="ar-contact-counter-items">
        {(["morning", "afternoon", "night"] as const).map((shift, index) => {
          const access = shiftAccess?.[shift];
          const label = ["Mañana", "Tarde", "Noche"][index];
          const description = !collectionsReady ? `Contacto por la ${label.toLowerCase()}: comprobando compromisos` : access?.locked ? `Contacto por la ${label.toLowerCase()}: bloqueado. ${access.reason}` : `Contacto por la ${label.toLowerCase()}: ${summary[shift]} pendientes`;
          return <button key={shift} type="button" className={`ar-contact-counter ${access?.locked ? "ar-contact-counter--locked" : collectionsReady && summary[shift] === 0 ? "ar-contact-counter--complete" : ""}`} disabled={access?.locked || !collectionsReady}
            aria-pressed={activeFilter === shift} onClick={() => { if (!access?.locked) onFilterChange?.(shift); }} aria-label={description} title={access?.reason}>
            <strong>{!collectionsReady ? "…" : access?.locked ? "🔒" : summary[shift]}</strong><span>{label}</span>{access?.locked ? <small>{!collectionsReady ? "Comprobando el período" : access.reason}</small> : null}
          </button>;
        })}
      </div>
    </div>
    <div className="ar-contact-counter-group" role="group" aria-label="Resultados del contacto" title="Toda la cartera activa según Resultado del contacto. Los abonos se agrupan por la fecha aplicada de hoy.">
      <div className="ar-contact-counter-heading"><span className="ar-contact-counter-caption">Resultado de la gestión</span><button type="button" className="ar-contact-show-all" aria-pressed={activeFilter === "all"} onClick={() => onFilterChange?.("all")}>Ver todas</button></div>
      <p className="ar-contact-counter-help">Incluye Contactado. El check no cambia el resultado de gestión.</p>
      <div className="ar-contact-counter-items ar-contact-counter-items--results">
        <button type="button" className="ar-contact-counter" aria-pressed={activeFilter === "pending"} disabled={!collectionsReady} onClick={() => onFilterChange?.("pending")} aria-label={collectionsReady ? `Sin marcar Contactado: ${summary.pending}` : "Sin marcar Contactado: comprobando compromisos"}><strong>{collectionsReady ? summary.pending : "…"}</strong><span>Sin marcar Contactado</span></button>
        <button type="button" className="ar-contact-counter ar-contact-counter--paid" aria-pressed={activeFilter === "contactedPaid"} onClick={() => onFilterChange?.("contactedPaid")} disabled={!paymentsReady} aria-label={paymentsReady ? `Contactado, pagó hoy: ${summary.contactedPaid}` : "Contactado, pagó hoy: verificando abonos"}><strong>{paymentsReady ? summary.contactedPaid : "…"}</strong><span>Contactado · pagó hoy</span></button>
        <button type="button" className="ar-contact-counter ar-contact-counter--unpaid-balance" aria-pressed={activeFilter === "contactedUnpaidWithBalance"} onClick={() => onFilterChange?.("contactedUnpaidWithBalance")} disabled={!paymentsReady} aria-label={paymentsReady ? `Contactado, no pagó hoy, debe renta: ${summary.contactedUnpaidWithBalance}` : "Contactado, no pagó hoy, debe renta: verificando abonos"} title="Contactados sin pago aplicado hoy que conservan saldo pendiente de renta. Solo cuenta la renta."><strong>{paymentsReady ? summary.contactedUnpaidWithBalance : "…"}</strong><span>No pagó hoy<br /><b>Debe renta</b></span></button>
        <button type="button" className="ar-contact-counter" aria-pressed={activeFilter === "contactedUnpaidWithoutBalance"} onClick={() => onFilterChange?.("contactedUnpaidWithoutBalance")} disabled={!paymentsReady} aria-label={paymentsReady ? `Contactado, no pagó hoy, renta al día: ${summary.contactedUnpaidWithoutBalance}` : "Contactado, no pagó hoy, renta al día: verificando abonos"} title="Contactados sin pago aplicado hoy y sin saldo pendiente de renta, aunque tengan otros cargos, multas o boletas."><strong>{paymentsReady ? summary.contactedUnpaidWithoutBalance : "…"}</strong><span>No pagó hoy<br /><b>Renta al día</b></span></button>
      </div>
    </div>
    {paymentReviewUnits.length > 0 ? <p className="ar-contact-counter-error" role="status">Pagos por revisar: {paymentReviewUnits.join(", ")}. Estas unidades quedan fuera de los pendientes hasta confirmar el desglose de sus pagos.</p> : null}
    {paymentError ? <p className="ar-contact-counter-error" role="alert">{paymentError} <button type="button" onClick={onRetry}>Reintentar</button></p> : null}
  </section>;
}
