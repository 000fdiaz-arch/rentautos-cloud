import { memo, useState } from "react";
import type { ControlUnitRow } from "../../cloudData";
import { effectiveStatus, normalizeText, optionalString, statusBadgeClass, statusLabel } from "./controlUnitsRules";
import { FleetDocumentsPanel } from "./FleetDocumentsPanel";

const moneyFormatter = new Intl.NumberFormat("es-PA", { style: "currency", currency: "USD", maximumFractionDigits: 2 });

type Props = {
  rows: ControlUnitRow[];
  readOnly: boolean;
  onEdit: (row: ControlUnitRow) => void;
  onHistory?: (row: ControlUnitRow) => void;
  onDocuments?: (row: ControlUnitRow) => void;
  showInternalDetails?: boolean;
  showFullFleet?: boolean;
};

function money(value: unknown): string {
  if (value === null || value === undefined || value === "") return "Por definir";
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number) || number < 0) return "Por definir";
  return moneyFormatter.format(number);
}

function numberValue(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function transmission(row: ControlUnitRow): string {
  const value = optionalString(row, ["transmission", "transmission_type"]);
  return value || "Por definir";
}

function CatalogPhoto({ row, large = false }: { row: ControlUnitRow; large?: boolean }) {
  const photoUrl = normalizeText(row.catalog_photo_url);
  if (photoUrl) {
    return <img className={`fleet-catalog-photo ${large ? "fleet-catalog-photo--large" : ""}`} src={photoUrl} alt={`${normalizeText(row.brand_model) || "Auto"} en catálogo`} />;
  }
  return (
    <div className={`fleet-catalog-photo fleet-catalog-photo--empty ${large ? "fleet-catalog-photo--large" : ""}`} role="img" aria-label="Auto sin foto real asignada">
      <span className="fleet-catalog-photo-icon" aria-hidden="true">📷</span>
      <strong>Sin foto real</strong>
      <small>Abre Editar para tomarla o elegirla</small>
    </div>
  );
}

function Plans({ row, compact = false }: { row: ControlUnitRow; compact?: boolean }) {
  const plans = [
    ["Diario", row.catalog_daily_rate, row.catalog_daily_management_fee],
    ["Semanal", row.catalog_weekly_rate, row.catalog_weekly_management_fee],
    ["Quincenal", row.catalog_biweekly_rate, row.catalog_biweekly_management_fee]
  ] as const;
  return (
    <div className={`fleet-catalog-plans ${compact ? "fleet-catalog-plans--compact" : ""}`}>
      {plans.map(([label, rate, managementFee]) => {
        const rateAmount = numberValue(rate);
        const managementAmount = numberValue(managementFee);
        const total = rateAmount !== null && managementAmount !== null ? rateAmount + managementAmount : null;
        return (
          <div className="fleet-catalog-plan" key={label}>
            <strong className="fleet-catalog-plan-title">Plan {label.toLocaleLowerCase("es")}</strong>
            <div><span>Alquiler</span><b>{money(rate)}</b></div>
            <div><span>Gestión</span><b>{money(managementFee)}</b></div>
            <div className="fleet-catalog-plan-total"><span>Total al iniciar</span><b>{money(total)}</b></div>
          </div>
        );
      })}
    </div>
  );
}

function ContractDuration({ row }: { row: ControlUnitRow }) {
  const months = numberValue(row.catalog_contract_months);
  return (
    <div className="fleet-catalog-duration">
      <span aria-hidden="true">▣</span>
      <div><small>Duración del contrato</small><strong>{months === null ? "Por definir" : `${months} meses`}</strong></div>
    </div>
  );
}

export const FleetCatalog = memo(function FleetCatalog({ rows, readOnly, onEdit, onHistory, onDocuments, showInternalDetails = false, showFullFleet = false }: Props) {
  const [detail, setDetail] = useState<ControlUnitRow | null>(null);
  const [detailTab, setDetailTab] = useState<"plans" | "documents">("plans");
  if (rows.length === 0) {
    return (
      <div className="fleet-catalog-empty">
        <strong>{showFullFleet ? "No hay autos para mostrar." : "No hay autos disponibles en el catálogo."}</strong>
        <p>{showFullFleet ? "Si estás buscando, prueba con otra nomenclatura o modelo." : "Los autos libres aparecen aquí automáticamente. Los que estén en custodia se publican al cumplir 24 horas."}</p>
      </div>
    );
  }

  return (
    <>
      <div className={`fleet-catalog-grid ${showInternalDetails ? "fleet-catalog-grid--internal" : ""}`}>
        {rows.map((row) => (
          <article className="fleet-catalog-card" key={row.fleet_id || row.unit_id}>
            <CatalogPhoto row={row} />
            <div className="fleet-catalog-card-body">
              {showInternalDetails && (
                <p className="fleet-catalog-meta">
                  <strong>{row.unit_id}</strong>
                  <span className={statusBadgeClass(effectiveStatus(row))}>{statusLabel(effectiveStatus(row))}</span>
                </p>
              )}
              <h3>{normalizeText(row.brand_model) || "Auto sin modelo"}</h3>
              <p className="fleet-catalog-meta">
                <span>{optionalString(row, ["year", "model_year"]) || "Año por definir"}</span>
                <span aria-hidden="true">·</span>
                <span className="fleet-catalog-transmission"><span aria-hidden="true">⚙</span> {transmission(row)}</span>
              </p>
              <ContractDuration row={row} />
              {showInternalDetails ? <div className="fleet-catalog-rate-overview">{([
                ["Diario", row.catalog_daily_rate], ["Semanal", row.catalog_weekly_rate], ["Quincenal", row.catalog_biweekly_rate]
              ] as const).map(([label, rate]) => <div key={label}><span>{label}</span><strong>{money(rate)}</strong></div>)}<small>Alquiler por período · Consulta la gestión en la ficha</small></div> : <Plans row={row} compact />}
              <div className="fleet-catalog-actions">
                <button type="button" className="button primary" onClick={() => { setDetail(row); setDetailTab("plans"); }}>Ver ficha</button>
                {onDocuments && <button type="button" className="button ghost" onClick={() => onDocuments(row)}>Documentos</button>}
                {!readOnly && <button type="button" className="button ghost" onClick={() => onEdit(row)}>Editar</button>}
              </div>
            </div>
          </article>
        ))}
      </div>

      {detail && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="fleet-catalog-detail-title">
          <div className="modal fleet-catalog-detail-modal">
            <div className="modal-header">
              <div>
                <span className="fleet-catalog-eyebrow">Ficha del auto</span>
                <h2 id="fleet-catalog-detail-title">{normalizeText(detail.brand_model) || "Auto sin modelo"}</h2>
              </div>
              <button type="button" className="modal-close" onClick={() => setDetail(null)} aria-label="Cerrar">X</button>
            </div>
            {showInternalDetails && detail.fleet_id && detail.user_id && <div className="fleet-form-tabs fleet-catalog-detail-tabs" role="tablist" aria-label="Ficha del auto">
              <button type="button" role="tab" aria-selected={detailTab === "plans"} className={detailTab === "plans" ? "is-active" : ""} onClick={() => setDetailTab("plans")}>Datos y planes</button>
              <button type="button" role="tab" aria-selected={detailTab === "documents"} className={detailTab === "documents" ? "is-active" : ""} onClick={() => setDetailTab("documents")}>Documentos</button>
            </div>}
            <div className="modal-body fleet-catalog-detail-body">
              {detailTab === "documents" && showInternalDetails ? <section className="fleet-catalog-document-section">
                <FleetDocumentsPanel unitId={detail.unit_id} ownerId={detail.user_id} fleetId={detail.fleet_id} readOnly={readOnly} />
              </section> : <>
              <CatalogPhoto row={detail} large />
              <div className="fleet-catalog-detail-info">
                {showInternalDetails && (
                  <>
                    <p className="fleet-catalog-meta">
                      <strong>{detail.unit_id}</strong>
                      <span className={statusBadgeClass(effectiveStatus(detail))}>{statusLabel(effectiveStatus(detail))}</span>
                    </p>
                    <p className="hint">Placa: {normalizeText(detail.plate) || "Por definir"} · Empresa: {normalizeText(detail.company) || "Por definir"}</p>
                  </>
                )}
                <p className="fleet-catalog-meta fleet-catalog-meta--large">
                  <span>{optionalString(detail, ["year", "model_year"]) || "Año por definir"}</span>
                  <span aria-hidden="true">·</span>
                  <span className="fleet-catalog-transmission"><span aria-hidden="true">⚙</span> {transmission(detail)}</span>
                </p>
                <ContractDuration row={detail} />
                <h3>Planes disponibles</h3>
                <Plans row={detail} />
                <div className="fleet-catalog-actions">
                  {!readOnly && <button type="button" className="button primary" onClick={() => { setDetail(null); onEdit(detail); }}>Editar ficha</button>}
                  {onHistory && <button type="button" className="button ghost" onClick={() => { setDetail(null); onHistory(detail); }}>Ver historial</button>}
                  {showInternalDetails && detail.fleet_id && detail.user_id && <button type="button" className="button ghost" onClick={() => setDetailTab("documents")}>Ver documentos</button>}
                </div>
              </div>
              </>}
            </div>
          </div>
        </div>
      )}
    </>
  );
});
