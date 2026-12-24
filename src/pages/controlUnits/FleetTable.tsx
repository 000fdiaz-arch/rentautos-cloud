import { Fragment, memo, useState } from "react";
import type { ControlUnitRow } from "../../cloudData";
import { optionalString, toGroup, type SortField } from "./controlUnitsRules";
import { FleetStatusControl } from "./FleetStatusControl";

type Props = {
  rows: ControlUnitRow[]; readOnly: boolean; canEditStatus: boolean;
  onToggleSort: (field: SortField) => void;
  onEditUnit: (row: ControlUnitRow) => void;
  onRenameUnit: (row: ControlUnitRow) => void;
  onRetireUnit: (row: ControlUnitRow) => void;
  onShowHistory: (row: ControlUnitRow) => void;
  onOpenStatusDialog: (row: ControlUnitRow) => void;
  onDocuments?: (row: ControlUnitRow) => void;
  showDirectEdit?: boolean;
};

export const FleetTable = memo(function FleetTable({ rows, readOnly, canEditStatus, onToggleSort, onEditUnit, onRenameUnit, onRetireUnit, onShowHistory, onOpenStatusDialog, onDocuments, showDirectEdit = false }: Props) {
  const [expanded, setExpanded] = useState<string | null>(null);
  return <div className="table-scroll fleet-table-scroll">
    <table className="ar-table fleet-compact-table">
      <colgroup><col style={{ width: "15%" }} /><col style={{ width: "28%" }} /><col style={{ width: "18%" }} /><col style={{ width: "21%" }} /><col style={{ width: "18%" }} /></colgroup>
      <thead><tr>
        <th><button type="button" className="sort-button" onClick={() => onToggleSort("unit_id")}>Unidad / placa</button></th>
        <th><button type="button" className="sort-button" onClick={() => onToggleSort("brand_model")}>Vehículo</button></th>
        <th><button type="button" className="sort-button" onClick={() => onToggleSort("operational_status")}>Estado</button></th>
        <th><button type="button" className="sort-button" onClick={() => onToggleSort("company")}>Empresa</button></th>
        <th>Acciones</th>
      </tr></thead>
      <tbody>{rows.length === 0 ? <tr><td colSpan={5}><p className="hint">No hay unidades para los filtros seleccionados.</p></td></tr> : rows.map((row) => {
        const id = row.fleet_id || row.unit_id;
        const open = expanded === id;
        const detailsId = `fleet-tech-${id}`;
        return <Fragment key={id}>
          <tr className={open ? "is-expanded" : ""}>
            <td><strong className="fleet-table-unit">{row.unit_id}</strong><span className="fleet-cell-secondary">{row.plate || "Sin placa"}</span></td>
            <td><strong>{row.brand_model || "Modelo por definir"}</strong><span className="fleet-cell-secondary">{[optionalString(row, ["year", "model_year"]), optionalString(row, ["color"]), optionalString(row, ["transmission", "transmission_type"])].filter(Boolean).join(" · ") || "Datos por completar"}</span></td>
            <td><FleetStatusControl row={row} readOnly={readOnly} canEditStatus={canEditStatus} onOpenStatusDialog={onOpenStatusDialog} /></td>
            <td>{row.company || "Sin empresa"}</td>
            <td><div className="fleet-table-actions">
              {showDirectEdit && !readOnly && <button type="button" className="button primary small" onClick={() => onEditUnit(row)}>Editar</button>}
              <button type="button" className="button ghost small" aria-expanded={open} aria-controls={open ? detailsId : undefined} aria-label={`${open ? "Ocultar" : "Ver"} detalle de ${row.unit_id}`} onClick={() => setExpanded(open ? null : id)}>{open ? "Cerrar detalle" : "Ver detalle"}</button>
              {onDocuments && <button type="button" className="button ghost small fleet-documents-button" onClick={() => onDocuments(row)}>Documentos</button>}
            </div></td>
          </tr>
          {open && <tr className="fleet-table-detail-row"><td colSpan={5}>
            <div id={detailsId} className="fleet-table-detail">
              <h4 className="fleet-detail-heading">Ficha técnica · {row.unit_id}</h4>
              <dl className="fleet-technical-grid">
                <div><dt>Grupo</dt><dd>{toGroup(row.unit_id)}</dd></div>
                <div><dt>Panapass</dt><dd>{row.panapass_number || "Sin registrar"}</dd></div>
                <div><dt>Motor</dt><dd>{row.engine_serial || "Sin registrar"}</dd></div>
                <div><dt>Chasis</dt><dd>{row.chassis_serial || "Sin registrar"}</dd></div>
                <div><dt>Llave</dt><dd>{row.key_coded === true ? "Codificada" : row.key_coded === false ? "No codificada" : "Sin confirmar"}</dd></div>
              </dl>
              <div className="fleet-detail-actions">
                {!readOnly && <>{!showDirectEdit && <button type="button" className="button primary small" onClick={() => onEditUnit(row)}>Editar auto</button>}<button type="button" className="button ghost small" onClick={() => onRenameUnit(row)}>Cambiar nomenclatura</button></>}
                <button type="button" className="button ghost small" onClick={() => onShowHistory(row)}>Historial</button>
                {!readOnly && <button type="button" className="button ghost small fleet-retire-action" onClick={() => onRetireUnit(row)}>Dar de baja</button>}
              </div>
            </div>
          </td></tr>}
        </Fragment>;
      })}</tbody>
    </table>
  </div>;
});
