import { memo } from "react";
import type { ControlUnitRow } from "../../cloudData";
import { optionalString, toGroup } from "./controlUnitsRules";
import { FleetStatusControl } from "./FleetStatusControl";

type Props = {
  rows: ControlUnitRow[];
  readOnly: boolean;
  canEditStatus: boolean;
  onEditUnit: (row: ControlUnitRow) => void;
  onRenameUnit: (row: ControlUnitRow) => void;
  onRetireUnit: (row: ControlUnitRow) => void;
  onShowHistory: (row: ControlUnitRow) => void;
  onOpenStatusDialog: (row: ControlUnitRow) => void;
  onDocuments?: (row: ControlUnitRow) => void;
};

export const FleetMobileList = memo(function FleetMobileList({
  rows,
  readOnly,
  canEditStatus,
  onEditUnit,
  onRenameUnit,
  onRetireUnit,
  onShowHistory,
  onOpenStatusDialog,
  onDocuments
}: Props) {
  return (
    <div className="fleet-mobile-list">
      {rows.length === 0 ? (
        <p className="empty">No hay unidades para los filtros seleccionados.</p>
      ) : (
        rows.map((row) => {
          const year = optionalString(row, ["year", "model_year"]);
          const color = optionalString(row, ["color"]);
          const transmission = optionalString(row, ["transmission", "transmission_type"]);
          return (
            <article className="fleet-mobile-card" key={`mobile-${row.fleet_id || `${row.user_id}-${row.unit_id}`}`}>
              <div className="fleet-mobile-card-head">
                <div>
                  <span className="fleet-mobile-kicker">Unidad</span>
                  <strong>{row.unit_id}</strong>
                </div>
                <FleetStatusControl
                  row={row}
                  readOnly={readOnly}
                  canEditStatus={canEditStatus}
                  onOpenStatusDialog={onOpenStatusDialog}
                />
              </div>
              <div className="fleet-mobile-main">
                <span>{row.brand_model ?? "Sin marca/modelo"}</span>
                <span>{row.plate ? `Placa ${row.plate}` : "Sin placa"}</span>
              </div>
              <dl className="fleet-mobile-details">
                <div><dt>Empresa</dt><dd>{row.company ?? "-"}</dd></div>
                <div><dt>Año</dt><dd>{year || "-"}</dd></div>
                <div><dt>Color</dt><dd>{color || "-"}</dd></div>
              </dl>
              <details className="fleet-mobile-tech">
                <summary>Ficha técnica</summary>
                <dl className="fleet-mobile-details">
                  <div><dt>Grupo</dt><dd>{toGroup(row.unit_id)}</dd></div>
                  <div><dt>Motor</dt><dd>{row.engine_serial ?? "-"}</dd></div>
                  <div><dt>Chasis</dt><dd>{row.chassis_serial ?? "-"}</dd></div>
                  <div><dt>Panapass</dt><dd>{row.panapass_number ?? "-"}</dd></div>
                  <div><dt>Transmisión</dt><dd>{transmission || "-"}</dd></div>
                  <div><dt>Llave</dt><dd>{row.key_coded === true ? "Codificada" : row.key_coded === false ? "No codificada" : "Sin confirmar"}</dd></div>
                </dl>
              </details>
              {onDocuments && <button type="button" className="button ghost small fleet-documents-button" onClick={() => onDocuments(row)}>Documentos</button>}
              {readOnly && <button type="button" className="button ghost small" onClick={() => onShowHistory(row)}>Historial</button>}
              {!readOnly && (
                <div className="fleet-mobile-actions">
                  <button type="button" className="button ghost small fleet-mobile-edit" onClick={() => onEditUnit(row)}>Editar</button>
                  <button type="button" className="button ghost small" onClick={() => onRenameUnit(row)}>Cambiar nomenclatura</button>
                  <button type="button" className="button ghost small" onClick={() => onRetireUnit(row)}>Dar de baja</button>
                  <button type="button" className="button ghost small" onClick={() => onShowHistory(row)}>Historial</button>
                </div>
              )}
            </article>
          );
        })
      )}
    </div>
  );
});
