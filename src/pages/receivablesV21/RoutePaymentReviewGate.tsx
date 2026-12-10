import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { supabase } from "../../lib/supabase";
import { formatCurrency } from "../../format";
import { RouteCollectionDecisionActions } from "../RouteCollectionDecisionActions";
import { formatRouteDateTime } from "../../routeTimeUrgency";
import "../routeTimeUrgency.css";
import { isLocalContactCopy } from "./contactCopyMode";
import { unitInPortfolio, type CollectorPortfolios } from "./collectorPortfolio";
import { readRoutePaymentReviews, saveRoutePaymentDecision } from "./routePaymentReviewData";
import { validateRoutePaymentDecision, type RoutePaymentReview, type RoutePaymentDecision } from "./routePaymentReview";
import "./routePaymentReview.css";

type Snapshot = { key: string; rows: RoutePaymentReview[]; status: "loading" | "ready" | "error"; failure?: string };
type Props = { owner?: string | null; identity: string; scope: string; config: CollectorPortfolios; admin: boolean; readOnly?: boolean; children: ReactNode };
export function RoutePaymentReviewGate({ owner, identity, scope, config, admin, readOnly = false, children }: Props) {
  const key = `${owner ?? ""}:${identity}:${scope}:${JSON.stringify(config)}`;
  const enabled = Boolean(owner && supabase);
  const [snapshot, setSnapshot] = useState<Snapshot>({ key: "", rows: [], status: "loading" });
  const [adminOpen, setAdminOpen] = useState(false);
  const [revision, setRevision] = useState(0);
  const refreshRef = useRef<() => Promise<void>>(async () => {});
  useEffect(() => {
    if (!enabled || !owner) return;
    let stopped = false, running = false, queued = false;
    let controller: AbortController | undefined;
    let timer: number | undefined;
    setSnapshot({ key, rows: [], status: "loading" });
    const refresh = async () => {
      if (stopped) return;
      if (running) { queued = true; return; }
      running = true; controller = new AbortController();
      try {
        const rows = await readRoutePaymentReviews(owner, AbortSignal.any([controller.signal, AbortSignal.timeout(25000)]));
        if (!stopped) setSnapshot({ key, rows: rows.filter(row => unitInPortfolio(row.unitId, scope, config)), status: "ready" });
      } catch (failure) {
        if (!stopped && !controller.signal.aborted) {
          const error = failure as { code?: string; message?: string; name?: string };
          const category = /timeout|abort/i.test(`${error?.name} ${error?.message}`) ? "timeout" : /jwt|auth|token|permission/i.test(error?.message ?? "") ? "access" : "read";
          const code = String(error?.code ?? "unknown").replace(/[^a-zA-Z0-9_]/g, "").slice(0, 24);
          console.warn(`[Cuentas 2.1] Revisión de pagos sin comprobar: ${category}; code=${code}`);
          setSnapshot(current => ({ key, rows: current.key === key ? current.rows : [], status: "error", failure: `${category}:${code}` }));
        }
      } finally {
        running = false;
        if (!stopped && queued) { queued = false; void refresh(); }
      }
    };
    refreshRef.current = refresh;
    const changed = () => { window.clearTimeout(timer); timer = window.setTimeout(() => { void refresh(); }, 200); };
    void refresh();
    let channel = supabase?.channel(`cxc-v21-route-payments:${owner}:${identity}:${scope}`);
    for (const table of ["payments_cloud", "route_payment_reports", "active_route_items_cloud", "cxc_v21_route_payment_decisions", "receivables_portfolios_cloud"]) {
      channel = channel?.on("postgres_changes", { event: "*", schema: "public", table, filter: `user_id=eq.${owner}` }, changed);
    }
    channel?.subscribe();
    const interval = window.setInterval(changed, 20000);
    window.addEventListener("focus", changed); window.addEventListener("online", changed); window.addEventListener("storage", changed);
    return () => { stopped = true; controller?.abort(); window.clearTimeout(timer); window.clearInterval(interval);
      window.removeEventListener("focus", changed); window.removeEventListener("online", changed); window.removeEventListener("storage", changed);
      if (channel) void supabase?.removeChannel(channel); };
  }, [enabled, owner, key, identity, scope, config]);
  const retry = useCallback(() => { void refreshRef.current(); }, []);
  const save = async (review: RoutePaymentReview, decision: RoutePaymentDecision) => {
    if (!owner || readOnly) throw new Error("No tienes permiso para guardar esta revisión.");
    await saveRoutePaymentDecision(owner, review, decision);
    setRevision(value => value + 1);
    await refreshRef.current();
  };
  if (!enabled) return <>{children}</>;
  const current: Snapshot = snapshot.key === key ? snapshot : { key, rows: [], status: "loading" };
  const force = !admin && !readOnly;
  const needsAttention = current.status !== "ready" || current.rows.length > 0;
  const open = needsAttention && (force || adminOpen);
  // Mount the workspace only after the compulsory review, so old route state
  // cannot automatically republish a unit that the decision just withdrew.
  return <>
    {admin || readOnly || !needsAttention ? <div key={revision}>
      <div className="cxc-route-review-entry" data-read-failure={current.failure}>
        {current.status === "error" ? <><span>No se pudieron comprobar los pagos confirmados.</span><button type="button" onClick={retry}>Reintentar</button></>
          : <button type="button" disabled={current.status !== "ready" || !current.rows.length} onClick={() => setAdminOpen(true)}>
            Pagos por revisar <strong>{current.status === "ready" ? current.rows.length : "…"}</strong></button>}
        {isLocalContactCopy() ? <small>Prueba local: las decisiones no modifican Ruta en calle.</small> : null}
      </div>{children}
    </div> : <section className="panel cxc-route-review-wait"><h2>Pagos confirmados por revisar</h2><p>Atiende los pagos de tu cartera para continuar con la cobranza.</p></section>}
    {open ? <ReviewDialog admin={admin || readOnly} onClose={() => setAdminOpen(false)}>
      {current.status !== "ready" && current.rows.length === 0 ? <div className="cxc-route-review-loading" role="status">
        <h2>{current.status === "error" ? "No se pudieron comprobar los pagos confirmados" : "Comprobando pagos confirmados…"}</h2>
        <p>{current.status === "error" ? "Reintenta la consulta para continuar con la información actualizada." : "Estamos revisando los pagos de tu cartera."}</p>
        {current.status === "error" ? <button type="button" onClick={retry}>Reintentar consulta</button> : null}
      </div> : <ReviewForm key={JSON.stringify([current.rows[0].clientId, current.rows[0].publishedAt])}
        review={current.rows[0]} count={current.rows.length} readOnly={readOnly} readError={current.status === "error"} onSave={save} onRefresh={retry} />}
    </ReviewDialog> : null}
  </>;
}

function ReviewDialog({ children, admin, onClose }: { children: ReactNode; admin: boolean; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    let stopped = false;
    const escape = (event: KeyboardEvent) => { if (!admin && event.key === "Escape") { event.preventDefault(); event.stopPropagation(); } };
    // Repeated browser close requests can emit a non-cancelable cancel event.
    // Keep the obligation visible until its parent removes it after a save.
    const closed = () => { if (!admin && !stopped && element && !element.open) element.showModal(); };
    element?.showModal(); element?.addEventListener("close", closed);
    document.addEventListener("keydown", escape, true);
    return () => { stopped = true; document.removeEventListener("keydown", escape, true); element?.removeEventListener("close", closed); element?.close(); };
  }, [admin]);
  return createPortal(<dialog ref={dialog} className="cxc-route-payment-dialog" aria-label="Revisar pagos confirmados de tu cartera"
    onCancel={event => { event.preventDefault(); if (admin) onClose(); }}>
    <div className="cxc-route-review-top"><strong>Pagos confirmados · revisión de ruta</strong>
      {admin ? <button type="button" onClick={onClose} aria-label="Cerrar revisión de pagos">Cerrar</button> : <span>Completa la decisión para continuar</span>}</div>
    {children}
  </dialog>, document.body);
}

function ReviewForm({ review, count, readOnly, readError, onSave, onRefresh }: { review: RoutePaymentReview; count: number; readOnly: boolean; readError: boolean;
  onSave: (review: RoutePaymentReview, decision: RoutePaymentDecision) => Promise<void>; onRefresh: () => void }) {
  const [shown, setShown] = useState(review);
  const [action, setAction] = useState<RoutePaymentDecision["action"] | "">("");
  const [note, setNote] = useState("");
  const [amount, setAmount] = useState(review.remainingAmount.toFixed(2));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const changed = shown.sourceKey !== review.sourceKey || shown.routeVersion !== review.routeVersion
    || shown.remainingAmount !== review.remainingAmount || shown.hasUnconfirmedPart !== review.hasUnconfirmedPart
    || JSON.stringify(shown.amounts) !== JSON.stringify(review.amounts);
  const amounts = shown.amounts;
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving || readOnly || changed || readError) return;
    setError("");
    try {
      const decision = validateRoutePaymentDecision(shown, { action: action as RoutePaymentDecision["action"], note, remainingAmount: amount.trim() ? Number(amount) : undefined });
      setSaving(true); await onSave(shown, decision);
    } catch (failure) { setError(failure instanceof Error ? failure.message : "No se pudo guardar la decisión. Reintenta sin salir de esta revisión."); }
    finally { setSaving(false); }
  }
  return <form className="cxc-route-review-form route-search-page--compact" onSubmit={submit}>
    <p className="cxc-route-review-count">{count} unidad{count === 1 ? "" : "es"} por revisar</p>
    <article className="route-search-card route-collection-card route-collection-card--attention route-collection-card--workflow-list route-collection-card--review-list" aria-label={`${shown.unitId} · ${shown.name}`}>
      <div className="route-collection-identity"><div>
        <h2 aria-label={`${shown.unitId} ${shown.name}`}>{shown.unitId} <span>· {shown.name.trim().split(/\s+/)[0]}</span></h2>
        <span className="route-collection-route-time">En ruta desde {formatRouteDateTime(shown.publishedAt)}</span>
      </div><span className="route-collection-route">{shown.routeAssignment || "Sin ruta"}</span></div>
      <div className="route-collection-field"><span>Zona</span><input aria-label={`Zona de ${shown.unitId}`} value={shown.zone || "Sin zona"} readOnly /></div>
      <div className="route-collection-summary">
        <span className="route-collection-tag">Decisión pendiente</span>
        <p className="route-collection-amount">{amounts ? amounts.receivedToday > 0
          ? `Pagó hoy ${formatCurrency(amounts.receivedToday)}` : "Sin pagos recibidos hoy"
          : `Confirmado por revisar: ${formatCurrency(shown.confirmedAmount)}`}</p>
        {amounts && amounts.receivedToday > 0 && amounts.rentFromTodayPayments !== null ?
          <p className="route-collection-context">A renta: {formatCurrency(amounts.rentFromTodayPayments)} · Otros: {formatCurrency(Math.max(0, amounts.receivedToday - amounts.rentFromTodayPayments))}</p> : null}
        <p className="route-collection-context"><strong>Faltan {formatCurrency(shown.remainingAmount)} en ruta</strong></p>
      </div>
      <p className="route-collection-saved-comment"><small>Comentario</small>{shown.instructions || "Sin instrucciones registradas."}</p>
      <div className="route-collection-actions" role="group" aria-label="Decisión de cobro en ruta">
        <RouteCollectionDecisionActions canKeep={shown.remainingAmount > 0} canEdit={!shown.hasUnconfirmedPart} canRemove
          disabled={saving || readOnly} selected={action || undefined}
          onKeep={() => { setAction("keep"); setError(""); }} onEdit={() => { setAction("edit"); setError(""); }} onRemove={() => { setAction("remove"); setError(""); }} />
      </div>
    </article>
    <div className="cxc-route-review-amounts">
      <p>Objetivo de ruta <strong>{formatCurrency(shown.releaseAmount)}</strong>
        {shown.rentPaidToday <= shown.releaseAmount ? <> − renta aplicada hoy <strong>{formatCurrency(shown.rentPaidToday)}</strong> = faltante <strong>{formatCurrency(shown.remainingAmount)}</strong>.</>
          : <> · renta aplicada hoy <strong>{formatCurrency(shown.rentPaidToday)}</strong> · objetivo cubierto.</>}</p>
      {amounts && amounts.rentFromTodayPayments !== null && Math.abs(amounts.rentFromTodayPayments - shown.rentPaidToday) > .005 ?
        <p>La fecha de aplicación del recibo puede ser distinta de la fecha en que se recibió el pago.</p> : null}
      {amounts && amounts.previousPendingAmount > 0 ? <details key={`${shown.clientId}:${shown.publishedAt}`}>
        <summary>Ver pagos anteriores por revisar: {formatCurrency(amounts.previousPendingAmount)}</summary>
        <p>{amounts.previousPayments.map(payment =>
          `${new Intl.DateTimeFormat("es-PA", { timeZone: "America/Panama", day: "numeric", month: "short" }).format(new Date(`${payment.date}T12:00:00Z`))}: ${formatCurrency(payment.amount)}`).join(" · ")}</p>
        <p>Total confirmado por revisar: {formatCurrency(shown.confirmedAmount)}. El faltante de ruta usa la renta aplicada hoy.</p>
      </details> : null}
    </div>
    {isLocalContactCopy() ? <p className="cxc-route-review-local">Prueba local: guardar aquí no cambia la ruta real.</p> : null}
    {readError ? <div className="cxc-route-review-warning" role="alert">No se pudo actualizar la información. Se conservó tu borrador.
      <button type="button" disabled={saving} onClick={onRefresh}>Reintentar actualización</button></div> : null}
    {changed ? <div className="cxc-route-review-warning" role="alert">El pago o la ruta cambió. Se conservó lo que escribiste.
      <button type="button" disabled={saving} onClick={() => { setShown(review); setAmount(review.remainingAmount.toFixed(2)); setError(""); }}>Actualizar importes e instrucciones</button></div> : null}
    {action ? <p className="cxc-route-review-selection" role="status">Decisión: <strong>{action === "keep" ? "Debe pagar más" : action === "edit" ? "Editar instrucciones y monto" : "Sacar de ruta"}</strong></p> : <p className="cxc-route-review-selection">Elige una acción de Cobro en ruta para continuar.</p>}
    {shown.hasUnconfirmedPart ? <p className="cxc-route-review-warning">Una parte del pago sigue sin confirmar. La revisión incluye solo lo confirmado; el monto podrá editarse cuando se confirme el resto.</p> : null}
    {action === "edit" ? <label className="route-collection-field cxc-route-review-field">Nuevo monto que falta cobrar en ruta
      <input aria-label="Nuevo monto que falta cobrar en ruta" inputMode="decimal" type="number" step="0.01" min="0.01" value={amount} disabled={saving || readOnly} onChange={e => setAmount(e.target.value)} />
      <small>Es el faltante a cobrar, después del pago confirmado. No cambia el recibo ni la deuda del cliente.</small></label> : null}
    <label className="route-collection-field cxc-route-review-field">{action === "edit" || action === "keep" ? "Instrucciones para el equipo de ruta (opcional)" : "Motivo y acuerdo con el cliente (opcional)"}
      <textarea aria-label="Instrucciones o acuerdo de la revisión" maxLength={2000} rows={3} value={note} disabled={saving || readOnly} onChange={e => setNote(e.target.value)} placeholder="Puedes agregar una nota si hace falta." />
      <small>Si lo dejas vacío, se conservan las instrucciones actuales.</small></label>
    {error ? <div role="alert" className="cxc-route-review-warning"><span>{error}</span><button type="button" onClick={onRefresh} disabled={saving}>Actualizar revisión</button></div> : null}
    {readOnly ? <p>Tu cuenta tiene acceso de lectura. Un cobrador con permiso de edición debe atender esta revisión.</p> : null}
    <footer className="modal-actions"><span>{isLocalContactCopy() ? "La decisión se guardará en esta copia local." : "La revisión termina cuando el guardado se confirme."}</span>
      <button type="submit" className="button primary" disabled={saving || readOnly || readError || changed || !action}>{saving ? "Guardando decisión…" : "Guardar decisión y continuar"}</button></footer>
  </form>;
}
