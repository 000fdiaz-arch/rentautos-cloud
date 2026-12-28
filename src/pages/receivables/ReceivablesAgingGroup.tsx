import { useId, useState } from "react";
import { PLAN_LABEL } from "../../receivables";
import { formatCurrency } from "../../format";
import {
  AGING_NEXT_PAYMENT_OPTIONS, AGING_PAYMENT_OPTIONS, AGING_TENURE_OPTIONS, DEFAULT_AGING_SORT, summarizeAgingEntries,
  type AgingEntry, type AgingFilters, type AgingSort, type AgingSortField,
} from "./receivablesAging";

export type AgingGroupView = { filters: AgingFilters; sort: AgingSort };
export type AgingGroupData = AgingGroupView & {
  value: AgingFilters["tenure"];
  label: string;
  source: AgingEntry[];
  entries: AgingEntry[];
};

type Props = {
  group: AgingGroupData;
  checkedIds: ReadonlySet<string>;
  onSelect: (entries: AgingEntry[], checked: boolean) => void;
  onViewChange: (update: (current: AgingGroupView) => AgingGroupView) => void;
  defaultFilters: AgingFilters;
  rentOnly: boolean;
  paymentLookupReady: boolean;
  missingPaymentLabel: string;
  now: Date;
  scope?: string;
};

export function ReceivablesAgingGroup({ group, checkedIds, onSelect, onViewChange, defaultFilters, rentOnly, paymentLookupReady, missingPaymentLabel, now, scope }: Props) {
  const { entries, filters, sort } = group;
  const bodyId = useId();
  const [collapsed, setCollapsed] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const total = summarizeAgingEntries(entries);
  const checkedCount = entries.filter(entry => checkedIds.has(entry.row.id)).length;
  const allChecked = entries.length > 0 && checkedCount === entries.length;
  const someChecked = checkedCount > 0 && !allChecked;
  const groupCheckedCount = group.source.filter(entry => checkedIds.has(entry.row.id)).length;
  const hasGroupChecks = groupCheckedCount > 0;
  const groupComplete = group.source.length > 0 && groupCheckedCount === group.source.length;
  const invalidRange = filters.minBalance !== "" && filters.maxBalance !== "" && Number(filters.minBalance) > Number(filters.maxBalance);
  const filtersChanged = Object.keys(defaultFilters).some(key => filters[key as keyof AgingFilters] !== defaultFilters[key as keyof AgingFilters]);
  function change<K extends keyof AgingFilters>(key: K, value: AgingFilters[K]) {
    onViewChange(current => ({ ...current, filters: { ...current.filters, [key]: value } }));
  }
  async function downloadExcel() {
    setExporting(true);
    setExportError("");
    const snapshot = {
      entries, checkedIds, filters, sort, grouped: group.value !== "all", includeRoute: false,
      missingPaymentLabel, now, scope: [scope, group.value !== "all" ? `Antigüedad: ${group.label}` : ""].filter(Boolean).join(" · "),
    };
    try {
      const { downloadRentAgingExcel } = await import("./receivablesAgingExport");
      await downloadRentAgingExcel(snapshot);
    } catch (error) {
      console.error("No se pudo descargar el Excel del grupo.", error);
      setExportError("No se pudo descargar el Excel de este grupo. Vuelve a intentar.");
    } finally { setExporting(false); }
  }
  function sortHeader(field: AgingSortField, label: string) {
    const active = sort.field === field;
    const nextDirection = active && sort.direction === "desc" ? "asc" : "desc";
    return <th scope="col" className={field === "checked" ? "cxc-aging-check-cell" : ["rent", "charges", "balance"].includes(field) ? "cxc-aging-money-cell" : undefined} aria-sort={active ? sort.direction === "desc" ? "descending" : "ascending" : "none"}>
      <div className={field === "checked" ? "cxc-aging-check-heading" : undefined}>
        <button type="button" className="cxc-aging-sort" aria-label={`Ordenar por ${label.toLowerCase()}`} title={nextDirection === "desc" ? "Ordenar de mayor a menor en este grupo" : "Ordenar de menor a mayor en este grupo"} onClick={() => onViewChange(current => ({ ...current, sort: { field, direction: nextDirection } }))}>
          {label}<span aria-hidden="true">{active ? sort.direction === "desc" ? "↓" : "↑" : "↕"}</span>
        </button>
        {field === "checked" && <label className="cxc-aging-select-all" title="Seleccionar o desmarcar solo las unidades visibles de este grupo.">
          <input type="checkbox" aria-label={group.value === "all" ? "Seleccionar todos" : `Seleccionar todos de ${group.label}`} checked={allChecked}
            aria-checked={someChecked ? "mixed" : allChecked} disabled={entries.length === 0}
            ref={element => { if (element) element.indeterminate = someChecked; }} onChange={event => onSelect(entries, event.target.checked)} />
          <span>Todos</span>
        </label>}
      </div>
    </th>;
  }

  return <section className="cxc-aging-group" aria-label={group.value === "all" ? group.label : `Antigüedad: ${group.label}`}>
    <div className="cxc-aging-group-heading">
      <h3>{group.label}</h3>
      <div className="cxc-aging-group-heading-actions">
        <span className={`cxc-aging-group-progress${groupComplete ? " cxc-aging-group-progress--complete" : ""}`} role="status" title="Checks de todo el grupo, incluidas las unidades ocultas por filtros.">
          {groupComplete ? "✓ Todos con check" : `${groupCheckedCount} de ${group.source.length} con check`}
        </span>
        <span>{total.count} de {group.source.length} unidades · <strong>{formatCurrency(total.balance)}</strong></span>
        <button type="button" className="button ghost small cxc-aging-group-toggle" aria-expanded={!collapsed} aria-controls={bodyId}
          aria-label={`${collapsed ? "Expandir" : "Contraer"} grupo ${group.label}`} onClick={() => setCollapsed(current => !current)}>
          <span aria-hidden="true">{collapsed ? "▸" : "▾"}</span> {collapsed ? "Expandir" : "Contraer"}
        </button>
      </div>
    </div>
    <div id={bodyId} className="cxc-aging-group-body" hidden={collapsed}>
    <div className="cxc-aging-group-tools">
      <details className="cxc-aging-group-filters">
        <summary>Filtros de este grupo{filtersChanged ? " · Aplicados" : ""}</summary>
        <div className="cxc-aging-filters">
          <label>Unidad o cliente<input type="search" value={filters.search} onChange={event => change("search", event.target.value)} placeholder="Buscar en este grupo" /></label>
          <label>Días sin abonar<select aria-label="Días sin abonar" disabled={!paymentLookupReady} value={filters.payment} onChange={event => change("payment", event.target.value as AgingFilters["payment"])}>{AGING_PAYMENT_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
          <label>Próximo pago<select aria-label="Próximo pago" value={filters.nextPayment} onChange={event => change("nextPayment", event.target.value as AgingFilters["nextPayment"])} title="Los próximos días se cuentan desde mañana.">{AGING_NEXT_PAYMENT_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
          {group.value === "all" && <label>Antigüedad del cliente<select aria-label="Antigüedad del cliente" value={filters.tenure} onChange={event => change("tenure", event.target.value as AgingFilters["tenure"])}><option value="all">Toda la antigüedad</option>{AGING_TENURE_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>}
          <label>Tipo de plan<select aria-label="Tipo de plan" value={filters.plan} onChange={event => change("plan", event.target.value as AgingFilters["plan"])}><option value="all">Todos los planes</option>{Object.entries(PLAN_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <label>{rentOnly ? "Saldo de renta mínimo ($)" : "Saldo mínimo ($)"}<input type="number" min="0" step="0.01" value={filters.minBalance} onChange={event => change("minBalance", event.target.value)} placeholder="Sin mínimo" /></label>
          <label>{rentOnly ? "Saldo de renta máximo ($)" : "Saldo máximo ($)"}<input type="number" min="0" step="0.01" value={filters.maxBalance} onChange={event => change("maxBalance", event.target.value)} placeholder="Sin máximo" /></label>
          <div className="cxc-aging-filter-actions"><button type="button" className="button ghost" onClick={() => onViewChange(current => ({ ...current, filters: defaultFilters }))}>Limpiar filtros</button></div>
        </div>
      </details>
      <div className="cxc-aging-check-summary">
        <span role="status">{checkedCount} de {entries.length} filas visibles marcadas</span>
        <div className="cxc-aging-list-actions">
          {(sort.field !== DEFAULT_AGING_SORT.field || sort.direction !== DEFAULT_AGING_SORT.direction) && <button type="button" className="button ghost small" onClick={() => onViewChange(current => ({ ...current, sort: DEFAULT_AGING_SORT }))}>Restaurar orden</button>}
          <button type="button" className="button ghost small" disabled={!hasGroupChecks} onClick={() => onSelect(group.source, false)}>Limpiar checks</button>
          {rentOnly && <button type="button" className="button small" disabled={exporting || entries.length === 0 || invalidRange} onClick={() => void downloadExcel()}>{exporting ? "Descargando…" : "Descargar Excel"}</button>}
        </div>
      </div>
      {invalidRange && <p role="alert">El saldo mínimo debe ser menor o igual al máximo.</p>}
      {exportError && <p role="alert">{exportError}</p>}
    </div>
    <div className="cxc-aging-table-scroll" tabIndex={0} role="region" aria-label={`Unidades de ${group.label}`}>
      <table><thead><tr>{sortHeader("checked", "Check")}{sortHeader("unit", "Unidad")}{sortHeader("client", "Cliente")}{sortHeader("plan", "Tipo de plan")}{sortHeader("tenure", "Antigüedad")}{sortHeader("lastPayment", "Último abono")}{sortHeader("paymentDays", "Días sin abonar")}{sortHeader("nextPaymentDays", "Días para próximo pago")}{!rentOnly && <>{sortHeader("rent", "Renta")}{sortHeader("charges", "Cargos")}</>}{sortHeader("balance", rentOnly ? "Saldo de renta" : "Saldo a la fecha")}</tr></thead>
        <tbody>{entries.map(entry => <tr key={entry.row.id} className={checkedIds.has(entry.row.id) ? "cxc-aging-row--checked" : undefined}>
          <td className="cxc-aging-check-cell"><input type="checkbox" aria-label={`Marcar unidad ${entry.row.unitId}`} checked={checkedIds.has(entry.row.id)} onChange={event => onSelect([entry], event.target.checked)} /></td>
          <td><strong>{entry.row.unitId}</strong></td>
          <td className="cxc-aging-client-cell">{entry.row.name}{entry.row.operationalStatus && entry.row.operationalStatus !== "activo" && <small>{entry.row.operationalStatus}</small>}</td>
          <td>{PLAN_LABEL[entry.row.plan]}</td>
          <td>{entry.tenureDays === null ? "Sin datos" : `${entry.tenureDays} días`}</td>
          <td>{entry.row.lastPaymentDate ? entry.row.lastPaymentDate.split("-").reverse().join("/") : missingPaymentLabel}</td>
          <td><strong className={`cxc-aging-payment-days${entry.paymentDays === null ? " cxc-aging-payment-days--unknown" : ""}`}>{entry.paymentDays === null ? missingPaymentLabel : entry.paymentDays === 0 ? "Hoy" : `${entry.paymentDays} ${entry.paymentDays === 1 ? "día" : "días"}`}</strong></td>
          <td><strong>{entry.nextPaymentDays === null ? "Sin fecha" : entry.nextPaymentDays === 0 ? "Hoy" : `En ${entry.nextPaymentDays} ${entry.nextPaymentDays === 1 ? "día" : "días"}`}</strong>{entry.nextPaymentDate && <small>{entry.nextPaymentDate.split("-").reverse().join("/")}</small>}</td>
          {!rentOnly && <><td className="cxc-aging-money-cell">{formatCurrency(entry.rentCents / 100)}</td><td className="cxc-aging-money-cell">{formatCurrency(entry.chargesCents / 100)}</td></>}
          <td className="cxc-aging-money-cell"><strong>{formatCurrency(entry.balanceCents / 100)}</strong></td>
        </tr>)}</tbody>
      </table>
    </div>
    {entries.length === 0 && <p className="cxc-aging-empty" role="status">{!paymentLookupReady && filters.payment !== "all" ? "Confirma los últimos abonos para ver los resultados de este filtro." : "No hay unidades con saldo que coincidan con los filtros de este grupo."}</p>}
    </div>
  </section>;
}
