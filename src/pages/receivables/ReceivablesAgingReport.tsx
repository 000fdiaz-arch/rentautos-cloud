import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ReceivableRow } from "../../receivables";
import type { Client } from "../../types";
import { formatCurrency } from "../../format";
import { getBusinessDateKey } from "../../billing";
import {
  AGING_TENURE_OPTIONS, DEFAULT_AGING_FILTERS, DEFAULT_AGING_SORT,
  buildAgingEntries, filterAgingEntries, sortAgingEntries, summarizeAgingEntries,
  type AgingEntry, type AgingFilters,
} from "./receivablesAging";
import { ReceivablesAgingGroup, type AgingGroupData, type AgingGroupView } from "./ReceivablesAgingGroup";
import "./receivablesAging.css";

type Props = {
  rows: ReceivableRow[];
  clients: Client[];
  now: Date;
  scope?: string;
  checkStorageKey?: string;
  rentOnly?: boolean;
  paymentLookup?: { status: "loading" | "ready" | "error"; onRefresh: () => void };
  route?: {
    clientIds: ReadonlySet<string>;
    status: "loading" | "error" | "ready";
    hasConfirmedSnapshot?: boolean;
    onRefresh: () => Promise<void>;
  };
};

export function ReceivablesAgingReport(props: Props) {
  const [open, setOpen] = useState(false);
  const [hasOpened, setHasOpened] = useState(false);
  return <>
    <button type="button" className="button ghost cxc-aging-entry" onClick={() => { setHasOpened(true); setOpen(true); }}>Antigüedad y saldos</button>
    {hasOpened && <AgingDialog {...props} open={open} onClose={() => setOpen(false)} />}
  </>;
}

function AgingDialog({ open, onClose, ...props }: Props & { open: boolean; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const position = useRef<{ top: number; anchor: HTMLElement | null; anchorOffset: number; tables: Map<string, number> }>();
  function rememberPosition() {
    const element = dialog.current;
    if (!element?.open) return;
    const box = element.getBoundingClientRect();
    const anchor = Array.from(element.querySelectorAll<HTMLElement>("tbody tr")).find(row => {
      const bounds = row.getBoundingClientRect();
      return row.getClientRects().length > 0 && bounds.bottom > box.top && bounds.top < box.bottom;
    }) ?? null;
    position.current = {
      top: element.scrollTop, anchor, anchorOffset: anchor ? anchor.getBoundingClientRect().top - box.top : 0,
      tables: new Map(Array.from(element.querySelectorAll<HTMLElement>(".cxc-aging-table-scroll"), table => [table.getAttribute("aria-label") ?? "", table.scrollLeft])),
    };
  }
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element || !open) return;
    const restorePosition = () => {
      const saved = position.current;
      if (!saved || !element.open) return;
      element.scrollTop = saved.top;
      for (const table of element.querySelectorAll<HTMLElement>(".cxc-aging-table-scroll")) {
        table.scrollLeft = saved.tables.get(table.getAttribute("aria-label") ?? "") ?? 0;
      }
      if (saved.anchor?.isConnected && saved.anchor.getClientRects().length > 0) {
        element.scrollTop += saved.anchor.getBoundingClientRect().top - element.getBoundingClientRect().top - saved.anchorOffset;
      }
    };
    element.showModal();
    restorePosition();
    const frame = requestAnimationFrame(restorePosition);
    return () => cancelAnimationFrame(frame);
  }, [open]);
  // Keep the dialog mounted while closed so filters, sorting, grouping and
  // each group's expanded state remain available when it is opened again.
  return createPortal(<dialog ref={dialog} className="cxc-aging-dialog" aria-label="Antigüedad y saldos" onCancel={rememberPosition} onClose={onClose}>
    <ReceivablesAgingTable {...props} onClose={() => { rememberPosition(); dialog.current?.close(); }} />
  </dialog>, document.body);
}

export function ReceivablesAgingTable({ rows, clients, now, scope, route, checkStorageKey, paymentLookup, rentOnly = false, onClose }: Props & { onClose?: () => void }) {
  const titleId = useId();
  const [groupByTenure, setGroupByTenure] = useState(true);
  const [views, setViews] = useState<Partial<Record<AgingFilters["tenure"], AgingGroupView>>>({});
  const [checkedIds, setCheckedIds] = useState<Set<string>>(() => {
    try {
      const saved: unknown = checkStorageKey ? JSON.parse(localStorage.getItem(checkStorageKey) ?? "[]") : [];
      return new Set(Array.isArray(saved) ? saved.filter((id): id is string => typeof id === "string") : []);
    } catch { return new Set(); }
  });
  useEffect(() => {
    if (!checkStorageKey) return;
    try { localStorage.setItem(checkStorageKey, JSON.stringify([...checkedIds])); } catch { /* Keep the checks available for this session. */ }
  }, [checkStorageKey, checkedIds]);
  // Background refreshes must not unmount the groups or reset their scroll,
  // filters and totals. Initial loads still require a confirmed route.
  const routeClientIds = route && (route.status === "ready" || route.hasConfirmedSnapshot) ? route.clientIds : undefined;
  const allEntries = useMemo(() => buildAgingEntries(rows, clients, now, routeClientIds, rentOnly), [rows, clients, now, routeClientIds, rentOnly]);
  // Only active units outside the route can belong to a group or its check totals.
  const entries = filterAgingEntries(allEntries, {
    ...DEFAULT_AGING_FILTERS, activeOnly: true, route: route ? "outside_route" : "all",
  });
  const paymentLookupReady = !paymentLookup || paymentLookup.status === "ready";
  const missingPaymentLabel = paymentLookupReady ? "Sin pagos registrados" : paymentLookup?.status === "error" ? "Sin confirmar" : "Consultando pagos…";
  function defaultView(value: AgingFilters["tenure"]): AgingGroupView {
    return { filters: { ...DEFAULT_AGING_FILTERS, tenure: value, route: route ? "outside_route" : "all" }, sort: DEFAULT_AGING_SORT };
  }
  function updateView(value: AgingFilters["tenure"], update: (current: AgingGroupView) => AgingGroupView) {
    setViews(current => ({ ...current, [value]: update(current[value] ?? defaultView(value)) }));
  }
  function selectEntries(selected: AgingEntry[], checked: boolean) {
    setCheckedIds(current => {
      const next = new Set(current);
      for (const entry of selected) {
        if (checked) next.add(entry.row.id); else next.delete(entry.row.id);
      }
      return next;
    });
  }
  const definitions = groupByTenure
    ? AGING_TENURE_OPTIONS.map(option => ({ ...option, source: entries.filter(entry => entry.tenure === option.value) }))
    : [{ value: "all" as const, label: "Listado de clientes", source: entries }];
  const groups: AgingGroupData[] = definitions.filter(group => group.source.length > 0).map(group => {
    const view = views[group.value] ?? defaultView(group.value);
    const filtered = !paymentLookupReady && view.filters.payment !== "all" ? [] : filterAgingEntries(group.source, view.filters);
    return { ...group, ...view, entries: sortAgingEntries(filtered, view.sort, checkedIds) };
  });
  const summary = summarizeAgingEntries(groups.flatMap(group => group.entries));

  return <section className="cxc-aging-report" aria-labelledby={titleId}>
    <header className="cxc-aging-heading">
      <div><h2 id={titleId}>Antigüedad y saldos</h2><p>Antigüedad del cliente · Saldo pendiente · Días sin abonar · {getBusinessDateKey(now).split("-").reverse().join("/")}{scope ? ` · ${scope}` : ""}</p></div>
      {onClose && <button type="button" className="button ghost" onClick={onClose} aria-label="Cerrar antigüedad y saldos">Cerrar ×</button>}
    </header>
    <div className="cxc-aging-content">
      <div className="cxc-aging-overview-actions">
        <p>Solo unidades activas. Cada grupo tiene sus propios filtros, orden, checks y Excel.</p>
        <div className="cxc-aging-list-actions">
          <label>Agrupar <select aria-label="Agrupar clientes" value={groupByTenure ? "tenure" : "all"} onChange={event => setGroupByTenure(event.target.value === "tenure")}><option value="all">Lista completa</option><option value="tenure">Por antigüedad</option></select></label>
          {route && <button type="button" className="button ghost small" disabled={route.status === "loading"} aria-busy={route.status === "loading"} onClick={() => void route.onRefresh()}>Actualizar ruta</button>}
          {paymentLookup && <button type="button" className="button ghost small" disabled={paymentLookup.status === "loading"} onClick={paymentLookup.onRefresh}>Actualizar pagos</button>}
        </div>
      </div>
      {route?.status === "loading" && !route.hasConfirmedSnapshot && <p className="cxc-aging-note" role="status">Consultando la ruta publicada…</p>}
      {route?.status === "error" && <p role="alert">{route.hasConfirmedSnapshot ? "No se pudo actualizar la ruta. Se conserva la última ruta confirmada. Pulsa Actualizar ruta para reintentar." : "No se pudo confirmar el estado de ruta. Pulsa Actualizar ruta para reintentar."}</p>}
      {paymentLookup?.status === "loading" && <p className="cxc-aging-note" role="status">Consultando los últimos abonos en la base de datos…</p>}
      {paymentLookup?.status === "error" && <p role="alert">No se pudieron confirmar los últimos abonos. Pulsa Actualizar pagos para reintentar.</p>}
      <div className={`cxc-aging-summary${rentOnly ? " cxc-aging-summary--rent" : ""}`} aria-live="polite">
        <div><span>{rentOnly ? "Unidades visibles con saldo de renta" : "Unidades visibles con saldo"}</span><strong>{summary.count}</strong></div>
        <div><span>{rentOnly ? "Saldo de renta visible" : "Saldo visible a la fecha"}</span><strong>{formatCurrency(summary.balance)}</strong><span>{summary.count} {summary.count === 1 ? "cuenta compone este monto" : "cuentas componen este monto"}</span></div>
        {!rentOnly && <><div><span>Renta pendiente visible</span><strong>{formatCurrency(summary.rent)}</strong></div><div><span>Cargos pendientes visibles</span><strong>{formatCurrency(summary.charges)}</strong></div></>}
      </div>
      {groups.map(group => <ReceivablesAgingGroup key={group.value} group={group} checkedIds={checkedIds} onSelect={selectEntries}
        onViewChange={update => updateView(group.value, update)} defaultFilters={defaultView(group.value).filters}
        rentOnly={rentOnly} paymentLookupReady={paymentLookupReady} missingPaymentLabel={missingPaymentLabel} now={now} scope={scope} />)}
      {!groups.length && <p className="cxc-aging-empty" role="status">{route && route.status !== "ready" ? "Confirma la ruta para ver las unidades fuera de ruta." : "No hay unidades con saldo fuera de ruta para mostrar."}</p>}
      <details className="cxc-aging-guide">
        <summary>Cómo trabajar esta lista: antigüedad del cliente, saldo y días sin abonar</summary>
        <div className="cxc-aging-guide-steps">
          <div><strong>1. Ubica al cliente</strong><span>Los grupos van de menor a mayor antigüedad del cliente.</span></div>
          <div><strong>2. Revisa el saldo</strong><span>Al abrir, los saldos más altos aparecen primero en cada grupo.</span></div>
          <div><strong>3. Mira sus abonos</strong><span>Los días sin abonar ayudan a decidir el seguimiento.</span></div>
          <p>La antigüedad es el tiempo del cliente según sus cuotas generadas. Los días sin abonar se cuentan desde su último pago; no indican los días de atraso de la deuda.</p>
        </div>
      </details>
      <details className="cxc-aging-explanation">
        <summary>Cómo se calculan los datos</summary>
        <p className="cxc-aging-note">Cada grupo filtra y ordena sus unidades por separado. Los totales superiores suman los resultados visibles de todos los grupos. Limpiar checks afecta solo al grupo correspondiente, incluidas sus filas ocultas por filtros.</p>
        <p className="cxc-aging-note">Los días para el próximo pago se calculan desde hoy según el calendario de cobro y los anticipos del cliente. La fecha corresponde a su próxima cuota programada; el saldo puede incluir cuotas anteriores pendientes.</p>
        <p className="cxc-aging-note">{rentOnly ? "El saldo corresponde a la renta pendiente a la fecha. La antigüedad usa las cuotas generadas del cliente." : "El saldo incluye renta, otros cargos, mora, multas y boletas pendientes. La antigüedad usa las cuotas generadas del cliente, como en la gestión de cobro."}</p>
        {route && <p className="cxc-aging-note">Solo se muestran unidades fuera de la ruta publicada vigente; se excluyen las unidades que siguen en ruta.</p>}
      </details>
    </div>
  </section>;
}
