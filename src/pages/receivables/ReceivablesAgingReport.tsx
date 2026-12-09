import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ReceivableRow } from "../../receivables";
import { PLAN_LABEL } from "../../receivables";
import type { Client } from "../../types";
import { formatCurrency } from "../../format";
import { getBusinessDateKey } from "../../billing";
import {
  AGING_PAYMENT_OPTIONS, AGING_TENURE_OPTIONS, DEFAULT_AGING_FILTERS, DEFAULT_AGING_SORT,
  buildAgingEntries, filterAgingEntries, sortAgingEntries, summarizeAgingEntries, type AgingFilters, type AgingSort, type AgingSortField
} from "./receivablesAging";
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
    onRefresh: () => Promise<void>;
  };
};

export function ReceivablesAgingReport(props: Props) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="button ghost cxc-aging-entry" onClick={() => setOpen(true)}>Antigüedad y saldos</button>
    {open && <AgingDialog {...props} onClose={() => setOpen(false)} />}
  </>;
}

function AgingDialog({ onClose, ...props }: Props & { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return createPortal(<dialog ref={dialog} className="cxc-aging-dialog" aria-label="Antigüedad y saldos" onClose={onClose}>
    <ReceivablesAgingTable {...props} onClose={() => dialog.current?.close()} />
  </dialog>, document.body);
}

export function ReceivablesAgingTable({ rows, clients, now, scope, route, checkStorageKey, paymentLookup, rentOnly = false, onClose }: Props & { onClose?: () => void }) {
  const titleId = useId();
  const defaultFilters: AgingFilters = { ...DEFAULT_AGING_FILTERS, route: route ? "outside_route" : "all" };
  const [filters, setFilters] = useState<AgingFilters>(defaultFilters);
  const [sort, setSort] = useState<AgingSort>(DEFAULT_AGING_SORT);
  const [groupByTenure, setGroupByTenure] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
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
  const routeClientIds = route?.status === "ready" ? route.clientIds : undefined;
  const entries = useMemo(() => buildAgingEntries(rows, clients, now, routeClientIds, rentOnly), [rows, clients, now, routeClientIds, rentOnly]);
  const paymentLookupReady = !paymentLookup || paymentLookup.status === "ready";
  const missingPaymentLabel = paymentLookupReady ? "Sin pagos registrados" : paymentLookup?.status === "error" ? "Sin confirmar" : "Consultando pagos…";
  const filtered = useMemo(() => !paymentLookupReady && filters.payment !== "all" ? [] : filterAgingEntries(entries, filters), [entries, filters, paymentLookupReady]);
  const checkedVisibleCount = filtered.filter(entry => checkedIds.has(entry.row.id)).length;
  const allVisibleChecked = filtered.length > 0 && checkedVisibleCount === filtered.length;
  const someVisibleChecked = checkedVisibleCount > 0 && !allVisibleChecked;
  function selectAllVisible(checked: boolean) {
    setCheckedIds(current => {
      const next = new Set(current);
      for (const entry of filtered) {
        if (checked) next.add(entry.row.id); else next.delete(entry.row.id);
      }
      return next;
    });
  }
  const ordered = useMemo(() => sortAgingEntries(filtered, sort, checkedIds), [filtered, sort, checkedIds]);
  const summary = summarizeAgingEntries(filtered);
  const groups = groupByTenure ? AGING_TENURE_OPTIONS.map(option => ({ ...option, entries: ordered.filter(entry => entry.tenure === option.value) }))
    .filter(group => group.entries.length > 0) : ordered.length ? [{ value: "all", label: "Listado de clientes", entries: ordered }] : [];
  const invalidRange = filters.minBalance !== "" && filters.maxBalance !== "" && Number(filters.minBalance) > Number(filters.maxBalance);
  function change<K extends keyof AgingFilters>(key: K, value: AgingFilters[K]) {
    setFilters(current => ({ ...current, [key]: value }));
  }
  async function downloadExcel() {
    setExporting(true);
    setExportError("");
    const snapshot = {
      entries: groups.flatMap(group => group.entries), checkedIds, filters, sort, grouped: groupByTenure,
      includeRoute: !!route, missingPaymentLabel, now, scope
    };
    try {
      const { downloadRentAgingExcel } = await import("./receivablesAgingExport");
      await downloadRentAgingExcel(snapshot);
    } catch (error) {
      console.error("No se pudo descargar la tabla de saldos de renta.", error);
      setExportError("No se pudo descargar el Excel. Vuelve a intentar.");
    } finally { setExporting(false); }
  }
  function sortHeader(field: AgingSortField, label: string, bulkSelect = false) {
    const active = sort.field === field;
    const nextDirection = active && sort.direction === "desc" ? "asc" : "desc";
    const content = <>
      <button type="button" className="cxc-aging-sort" aria-label={`Ordenar por ${label.toLowerCase()}`} title={nextDirection === "desc" ? "Ordenar de mayor a menor" : "Ordenar de menor a mayor"} onClick={() => setSort({ field, direction: nextDirection })}>
        {label}<span aria-hidden="true">{active ? sort.direction === "desc" ? "↓" : "↑" : "↕"}</span>
      </button>
      {bulkSelect ? <label className="cxc-aging-select-all" title="Seleccionar o desmarcar todas las unidades que muestran los filtros actuales, incluidos los grupos de antigüedad.">
        <input type="checkbox" aria-label="Seleccionar todos" checked={allVisibleChecked}
          aria-checked={someVisibleChecked ? "mixed" : allVisibleChecked} disabled={filtered.length === 0}
          ref={element => { if (element) element.indeterminate = someVisibleChecked; }}
          onChange={event => selectAllVisible(event.target.checked)} />
        <span>Todos</span>
      </label> : null}
    </>;
    return <th scope="col" className={field === "checked" ? "cxc-aging-check-cell" : ["rent", "charges", "balance"].includes(field) ? "cxc-aging-money-cell" : undefined} aria-sort={active ? sort.direction === "desc" ? "descending" : "ascending" : "none"}>
      {field === "checked" ? <div className="cxc-aging-check-heading">{content}</div> : content}
    </th>;
  }

  return <section className="cxc-aging-report" aria-labelledby={titleId}>
    <header className="cxc-aging-heading">
      <div><h2 id={titleId}>Antigüedad y saldos</h2><p>Días desde el último abono · {getBusinessDateKey(now).split("-").reverse().join("/")}{scope ? ` · ${scope}` : ""}</p></div>
      {onClose && <button type="button" className="button ghost" onClick={onClose} aria-label="Cerrar antigüedad y saldos">Cerrar ×</button>}
    </header>
    <div className="cxc-aging-content">
      <div className="cxc-aging-filters">
        <label>Unidad o cliente<input type="search" value={filters.search} onChange={event => change("search", event.target.value)} placeholder="Buscar unidad o nombre" /></label>
        <label>Días sin abonar<select aria-label="Días sin abonar" disabled={!paymentLookupReady} value={filters.payment} onChange={event => change("payment", event.target.value as AgingFilters["payment"])}>{AGING_PAYMENT_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
        <label>Antigüedad del cliente<select aria-label="Antigüedad del cliente" value={filters.tenure} onChange={event => change("tenure", event.target.value as AgingFilters["tenure"])}><option value="all">Toda la antigüedad</option>{AGING_TENURE_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
        <label>Tipo de plan<select aria-label="Tipo de plan" value={filters.plan} onChange={event => change("plan", event.target.value as AgingFilters["plan"])}><option value="all">Todos los planes</option>{Object.entries(PLAN_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label>{rentOnly ? "Saldo de renta mínimo ($)" : "Saldo mínimo ($)"}<input type="number" min="0" step="0.01" value={filters.minBalance} onChange={event => change("minBalance", event.target.value)} placeholder="Sin mínimo" /></label>
        <label>{rentOnly ? "Saldo de renta máximo ($)" : "Saldo máximo ($)"}<input type="number" min="0" step="0.01" value={filters.maxBalance} onChange={event => change("maxBalance", event.target.value)} placeholder="Sin máximo" /></label>
        <label>Estado operativo<select aria-label="Estado operativo" value={filters.activeOnly ? "active" : "all"} onChange={event => change("activeOnly", event.target.value === "active")}><option value="active">Solo activos</option><option value="all">Todos con saldo</option></select></label>
        {route && <label>Estado de ruta<select aria-label="Estado de ruta" value={filters.route} disabled={route.status !== "ready"} onChange={event => change("route", event.target.value as AgingFilters["route"])}><option value="all">Todos</option><option value="in_route">En ruta</option><option value="outside_route">Fuera de ruta</option></select></label>}
        <div className="cxc-aging-filter-actions">
          <button type="button" className="button ghost" onClick={() => setFilters(defaultFilters)}>Limpiar filtros</button>
          {route && <button type="button" className="button ghost" disabled={route.status === "loading"} onClick={() => void route.onRefresh()}>Actualizar ruta</button>}
          {paymentLookup && <button type="button" className="button ghost" disabled={paymentLookup.status === "loading"} onClick={paymentLookup.onRefresh}>Actualizar pagos</button>}
          {rentOnly && <button type="button" className="button" disabled={exporting || filtered.length === 0 || invalidRange} onClick={() => void downloadExcel()}>{exporting ? "Descargando…" : "Descargar Excel"}</button>}
        </div>
      </div>
      {route?.status === "loading" && <p className="cxc-aging-note" role="status">Consultando la ruta publicada…</p>}
      {route?.status === "error" && <p role="alert">No se pudo confirmar el estado de ruta. Pulsa Actualizar ruta para reintentar.</p>}
      {paymentLookup?.status === "loading" && <p className="cxc-aging-note" role="status">Consultando los últimos abonos en la base de datos…</p>}
      {paymentLookup?.status === "error" && <p role="alert">No se pudieron confirmar los últimos abonos. Pulsa Actualizar pagos para reintentar.</p>}
      {invalidRange && <p role="alert">El saldo mínimo debe ser menor o igual al máximo.</p>}
      {exportError && <p role="alert">{exportError}</p>}
      <div className={`cxc-aging-summary${rentOnly ? " cxc-aging-summary--rent" : ""}`} aria-live="polite">
        <div><span>{rentOnly ? "Unidades con saldo de renta" : "Unidades con saldo"}</span><strong>{summary.count}</strong></div>
        <div><span>{rentOnly ? "Saldo de renta a la fecha" : "Saldo a la fecha"}</span><strong>{formatCurrency(summary.balance)}</strong></div>
        {!rentOnly && <><div><span>Renta pendiente</span><strong>{formatCurrency(summary.rent)}</strong></div>
        <div><span>Cargos pendientes</span><strong>{formatCurrency(summary.charges)}</strong></div></>}
      </div>
      <div className="cxc-aging-check-summary">
        <span role="status">{checkedVisibleCount} de {filtered.length} filas visibles marcadas</span>
        <div className="cxc-aging-list-actions">
          <label>Agrupar <select aria-label="Agrupar clientes" value={groupByTenure ? "tenure" : "all"} onChange={event => setGroupByTenure(event.target.value === "tenure")}><option value="all">Lista completa</option><option value="tenure">Por antigüedad</option></select></label>
          <button type="button" className="button ghost small" disabled={checkedIds.size === 0} onClick={() => setCheckedIds(new Set())}>Limpiar checks</button>
        </div>
      </div>
      {groups.map((group, groupIndex) => {
        const total = summarizeAgingEntries(group.entries);
        return <section className="cxc-aging-group" key={group.value} aria-label={group.value === "all" ? group.label : `Antigüedad: ${group.label}`}>
          <div className="cxc-aging-group-heading"><h3>{group.label}</h3><span>{total.count} unidad{total.count === 1 ? "" : "es"} · <strong>{formatCurrency(total.balance)}</strong></span></div>
          <div className="cxc-aging-table-scroll" tabIndex={0} role="region" aria-label={`Unidades de ${group.label}`}>
            <table><thead><tr>{sortHeader("checked", "Check", groupIndex === 0)}{sortHeader("unit", "Unidad")}{sortHeader("client", "Cliente")}{sortHeader("plan", "Tipo de plan")}{sortHeader("tenure", "Antigüedad")}{sortHeader("lastPayment", "Último abono")}{sortHeader("paymentDays", "Días sin abonar")}{route && sortHeader("route", "Estado de ruta")}{!rentOnly && <>{sortHeader("rent", "Renta")}{sortHeader("charges", "Cargos")}</>}{sortHeader("balance", rentOnly ? "Saldo de renta" : "Saldo a la fecha")}</tr></thead>
              <tbody>{group.entries.map(entry => <tr key={entry.row.id} className={checkedIds.has(entry.row.id) ? "cxc-aging-row--checked" : undefined}>
                <td className="cxc-aging-check-cell"><input type="checkbox" aria-label={`Marcar unidad ${entry.row.unitId}`} checked={checkedIds.has(entry.row.id)} onChange={event => {
                  const checked = event.target.checked;
                  setCheckedIds(current => {
                    const next = new Set(current);
                    if (checked) next.add(entry.row.id); else next.delete(entry.row.id);
                    return next;
                  });
                }} /></td>
                <td><strong>{entry.row.unitId}</strong></td>
                <td className="cxc-aging-client-cell">{entry.row.name}{entry.row.operationalStatus && entry.row.operationalStatus !== "activo" && <small>{entry.row.operationalStatus}</small>}</td>
                <td>{PLAN_LABEL[entry.row.plan]}</td>
                <td>{entry.tenureDays === null ? "Sin datos" : `${entry.tenureDays} días`}</td>
                <td>{entry.row.lastPaymentDate ? entry.row.lastPaymentDate.split("-").reverse().join("/") : missingPaymentLabel}</td>
                <td><strong>{entry.paymentDays === null ? missingPaymentLabel : entry.paymentDays === 0 ? "Hoy" : `${entry.paymentDays} días`}</strong></td>
                {route && <td><span className={`cxc-aging-route cxc-aging-route--${entry.inRoute === null ? "unknown" : entry.inRoute ? "in" : "out"}`}>{entry.inRoute === null ? "Sin confirmar" : entry.inRoute ? "En ruta" : "Fuera de ruta"}</span></td>}
                {!rentOnly && <><td className="cxc-aging-money-cell">{formatCurrency(entry.rentCents / 100)}</td><td className="cxc-aging-money-cell">{formatCurrency(entry.chargesCents / 100)}</td></>}<td className="cxc-aging-money-cell"><strong>{formatCurrency(entry.balanceCents / 100)}</strong></td>
              </tr>)}</tbody>
            </table>
          </div>
        </section>;
      })}
      {!groups.length && <p className="cxc-aging-empty" role="status">{!paymentLookupReady && filters.payment !== "all" ? "Confirma los últimos abonos para ver los resultados de este filtro." : route && route.status !== "ready" && filters.route !== "all" ? "Confirma la ruta para ver los resultados de este filtro." : "No hay unidades con saldo que coincidan con estos filtros."}</p>}
      <details className="cxc-aging-explanation">
        <summary>Cómo se calculan los datos</summary>
        <p className="cxc-aging-note">Unidades con saldo pendiente, agrupadas por antigüedad del cliente. El tiempo sin abonar se calcula desde la fecha aplicada del último pago registrado.</p>
        <p className="cxc-aging-note">{rentOnly ? "El saldo corresponde a la renta pendiente a la fecha. La antigüedad usa las cuotas generadas del cliente." : "El saldo incluye renta, otros cargos, mora, multas y boletas pendientes. La antigüedad usa las cuotas generadas del cliente, como en la gestión de cobro."}</p>
        {route && <p className="cxc-aging-note">El estado de ruta corresponde a la ruta publicada vigente; excluye unidades retiradas o liberadas por pago.</p>}
      </details>
    </div>
  </section>;
}
