import { useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import { formatCurrency } from "../../format";
import { createClientPaymentEvidenceViewUrl } from "../../cloud/clientPortalCloudData";
import { ROUTE_DELTAS, routeDeltaLabel, type RouteDeltaKey } from "../../routeDeltaTracking";
import "./NotifiedPaymentsPanel.css";
import type { Client } from "../../types";
import type {
  NotifiedPayment,
  NotifiedPaymentForm,
  NotifiedSortField,
  SortDirection
} from "./paymentTypes";

type DeltaFilter = "all" | "none" | RouteDeltaKey;

type Props = {
  notifiedSectionRef: RefObject<HTMLElement>;
  isNotifiedOpen: boolean;
  notifiedForm: NotifiedPaymentForm;
  setNotifiedForm: Dispatch<SetStateAction<NotifiedPaymentForm>>;
  notifiedClientMatch?: Client;
  notifiedErrors: string[];
  notifiedSavingId: string | null;
  handleAddNotifiedPayment: () => void;
  notifiedUntilNoonOnly: boolean;
  setNotifiedUntilNoonOnly: Dispatch<SetStateAction<boolean>>;
  notifiedRowsFiltered: NotifiedPayment[];
  routeReviewRows: NotifiedPayment[];
  routeReviewError: string;
  handleSortNotified: (field: NotifiedSortField) => void;
  notifiedSortField: NotifiedSortField;
  notifiedSortDirection: SortDirection;
  clients: Client[];
  editingNotifiedId: string | null;
  editingNotifiedForm: NotifiedPaymentForm;
  setEditingNotifiedForm: Dispatch<SetStateAction<NotifiedPaymentForm>>;
  editingNotifiedClientMatch?: Client;
  handleSaveEditNotified: (row: NotifiedPayment) => void;
  handleCancelEditNotified: () => void;
  handleStartEditNotified: (row: NotifiedPayment) => void;
  handleDeleteNotifiedPayment: (row: NotifiedPayment) => void;
  handleDeleteNotifiedPayments: (rows: NotifiedPayment[]) => Promise<void>;
};

export default function NotifiedPaymentsPanel({
  notifiedSectionRef,
  isNotifiedOpen,
  notifiedForm,
  setNotifiedForm,
  notifiedClientMatch,
  notifiedErrors,
  notifiedSavingId,
  handleAddNotifiedPayment,
  notifiedUntilNoonOnly,
  setNotifiedUntilNoonOnly,
  notifiedRowsFiltered,
  routeReviewRows,
  routeReviewError,
  handleSortNotified,
  notifiedSortField,
  notifiedSortDirection,
  clients,
  editingNotifiedId,
  editingNotifiedForm,
  setEditingNotifiedForm,
  editingNotifiedClientMatch,
  handleSaveEditNotified,
  handleCancelEditNotified,
  handleStartEditNotified,
  handleDeleteNotifiedPayment,
  handleDeleteNotifiedPayments
}: Props) {
  const [openingEvidenceId, setOpeningEvidenceId] = useState<string | null>(null);
  const [evidenceError, setEvidenceError] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [deltaFilter, setDeltaFilter] = useState<DeltaFilter>("all");

  async function openEvidence(row: NotifiedPayment): Promise<void> {
    if (!row.evidencePath || openingEvidenceId) return;
    setOpeningEvidenceId(row.id);
    setEvidenceError("");
    try {
      const url = await createClientPaymentEvidenceViewUrl(row.evidencePath);
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (cause) {
      setEvidenceError(cause instanceof Error ? cause.message : "No se pudo abrir el comprobante.");
    } finally {
      setOpeningEvidenceId(null);
    }
  }

  const confirmedReportIds = new Set(routeReviewRows
    .filter((row) => row.routeBankConfirmedAt)
    .map((row) => row.routeReportId)
    .filter(Boolean));
  const notifiedRows = notifiedRowsFiltered.filter((row) => (
    !confirmedReportIds.has(row.routeReportId)
  ));
  const linkedReportIds = new Set(notifiedRows.map((row) => row.routeReportId).filter(Boolean));
  const visibleRouteRows = routeReviewRows.filter((row) => {
    if (row.routeReportId && linkedReportIds.has(row.routeReportId)) return false;
    if (!notifiedUntilNoonOnly) return true;
    const createdAt = new Date(row.createdAt);
    return !Number.isNaN(createdAt.getTime()) && (
      createdAt.getHours() < 12 || (
        createdAt.getHours() === 12 && createdAt.getMinutes() === 0 && createdAt.getSeconds() === 0
      )
    );
  });
  const direction = notifiedSortDirection === "asc" ? 1 : -1;
  const getDeclaredBy = (row: NotifiedPayment) => routeReviewRows.find((report) => report.routeReportId
    && report.routeReportId === row.routeReportId)?.routeDeclaredBy ?? row.routeDeclaredBy;
  const rows = [...notifiedRows, ...visibleRouteRows]
    .filter((row) => {
      if (deltaFilter === "all") return true;
      const declaredBy = getDeclaredBy(row);
      return deltaFilter === "none"
        ? !ROUTE_DELTAS.some((delta) => delta.key === declaredBy)
        : declaredBy === deltaFilter;
    })
    .sort((left, right) => {
    const getClient = (clientId: string) => clients.find((client) => client.id === clientId);
    if (notifiedSortField === "amount") {
      const comparison = (left.amount - right.amount) * direction;
      if (comparison !== 0) return comparison;
    } else if (notifiedSortField === "unit") {
      const comparison = (getClient(left.clientId)?.unitId ?? "").localeCompare(getClient(right.clientId)?.unitId ?? "") * direction;
      if (comparison !== 0) return comparison;
    } else if (notifiedSortField === "client") {
      const comparison = (getClient(left.clientId)?.name ?? "").localeCompare(getClient(right.clientId)?.name ?? "") * direction;
      if (comparison !== 0) return comparison;
    } else {
      const comparison = left.createdAt.localeCompare(right.createdAt) * direction;
      if (comparison !== 0) return comparison;
    }
    return right.createdAt.localeCompare(left.createdAt);
  });
  const filteredTotal = rows.reduce((total, row) => total + Math.round(row.amount * 100), 0) / 100;
  const deletableRows = rows.filter((row) => !row.routeBankConfirmedAt);
  const selectedRows = deletableRows.filter((row) => selectedIds.includes(row.id));
  const allSelected = deletableRows.length > 0 && selectedRows.length === deletableRows.length;
  const isSaving = Boolean(notifiedSavingId);

  function confirmDelete(targets: NotifiedPayment[], all = false): void {
    if (isSaving || targets.length === 0) return;
    const description = targets.length === 1
      ? `el pago notificado de ${clients.find((client) => client.id === targets[0].clientId)?.unitId ?? "esta unidad"} por ${formatCurrency(targets[0].amount)}`
      : `${all ? "TODOS los " : "los "}${targets.length} pagos notificados ${all ? "visibles" : "seleccionados"}`;
    const routeWarning = targets.some((row) => row.routeBankConfirmedAt)
      ? " Se cancelará el aviso confirmado en Ruta. Solo se permite si no tiene un pago aplicado ni recibo vinculado. Los datos de la confirmación se conservarán en el historial."
      : targets.some((row) => row.routeReportId)
      ? " Los avisos vinculados a Ruta también se cancelarán allí."
      : "";
    if (!window.confirm(`¿Eliminar ${description}?${routeWarning}`)) return;
    if (targets.length === 1) handleDeleteNotifiedPayment(targets[0]);
    else void handleDeleteNotifiedPayments(targets);
  }

  return (
    <section id="payment-panel-notified" role="tabpanel" aria-labelledby="payment-tab-notified" ref={notifiedSectionRef} className="panel" style={{ display: isNotifiedOpen ? undefined : "none" }}>
            <div className="panel-head">
              <h2>Pagos notificados</h2>
            </div>

            {isNotifiedOpen && (
            <>
            <p className="hint">Ingresa la unidad y el monto. Si la unidad está activa en Ruta en calle, también aparecerá allí como Pago notificado. Los pagos confirmados en banco permanecen visibles hasta que se registre el pago real con su recibo. Puedes eliminar individualmente un aviso bancario confirmado si no tiene un pago aplicado ni recibo vinculado.</p>

            <div className="payment-form-grid" style={{ marginTop: 12 }}>
              <div className="payment-field-group">
                <label className="payment-label">Unidad</label>
                <input
                  type="text"
                  className="payment-input"
                  placeholder="Ej. T01"
                  value={notifiedForm.unitId}
                  onChange={(e) => setNotifiedForm((f) => ({ ...f, unitId: e.target.value }))}
                />
              </div>

              <div className="payment-field-group">
                <label className="payment-label">Monto notificado (USD)</label>
                <input
                  type="number"
                  className="payment-input payment-input--amount"
                  min="0.01"
                  step="0.01"
                  placeholder="0.00"
                  value={notifiedForm.amount}
                  onChange={(e) => setNotifiedForm((f) => ({ ...f, amount: e.target.value }))}
                />
              </div>
            </div>

            <div className="hint" style={{ marginTop: 6 }}>
              {notifiedForm.unitId.trim() === ""
                ? "Cliente detectado: -"
                : notifiedClientMatch
                  ? `Cliente detectado: ${notifiedClientMatch.unitId} - ${notifiedClientMatch.name}`
                  : "Cliente detectado: unidad no encontrada"}
            </div>

            {notifiedErrors.length > 0 && (
              <ul className="error-list">{notifiedErrors.map((e) => <li key={e}>{e}</li>)}</ul>
            )}
            {routeReviewError ? <p className="error-list">{routeReviewError}</p> : null}
            {evidenceError ? <p className="error-list">{evidenceError}</p> : null}

            <div style={{ marginTop: 14 }}>
              <button type="button" className="button primary" disabled={isSaving} onClick={handleAddNotifiedPayment}>
                {notifiedSavingId === "new" ? "Guardando..." : "Guardar pago notificado"}
              </button>
            </div>

            <div style={{ marginTop: 14, display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
              <label className="notified-delta-filter">
                <span>Declarado por Delta</span>
                <select className="payment-input" value={deltaFilter} disabled={isSaving}
                  onChange={(event) => {
                    setDeltaFilter(event.target.value as DeltaFilter);
                    setSelectedIds([]);
                  }}>
                  <option value="all">Todos</option>
                  {ROUTE_DELTAS.map((delta) => <option key={delta.key} value={delta.key}>{delta.label}</option>)}
                  <option value="none">Sin Delta</option>
                </select>
              </label>
              <label style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                <input
                  type="checkbox"
                  checked={notifiedUntilNoonOnly}
                  onChange={(e) => setNotifiedUntilNoonOnly(e.target.checked)}
                />
                Solo registros hasta 12:00 PM
              </label>
            </div>

            <div className="notified-filter-summary" role="status" aria-label="Resumen del filtro">
              <div>
                <span>Cantidad de pagos</span>
                <strong className="notified-summary-count">{rows.length}</strong>
              </div>
              <div>
                <span>Monto total</span>
                <strong className="notified-summary-total">{formatCurrency(filteredTotal)}</strong>
              </div>
            </div>

            {deletableRows.length > 0 && (
              <div className="notified-bulk-actions">
                <label>
                  <input type="checkbox" checked={allSelected} disabled={isSaving}
                    onChange={(event) => setSelectedIds(event.target.checked ? deletableRows.map((row) => row.id) : [])} />
                  Seleccionar todos ({deletableRows.length})
                </label>
                <span>{selectedRows.length} seleccionados</span>
                <button type="button" className="button danger small" disabled={isSaving || selectedRows.length === 0}
                  onClick={() => confirmDelete(selectedRows)}>
                  Eliminar seleccionados ({selectedRows.length})
                </button>
                <button type="button" className="button danger small" disabled={isSaving}
                  onClick={() => confirmDelete(deletableRows, true)}>
                  Eliminar todos los pendientes ({deletableRows.length})
                </button>
                {notifiedSavingId === "bulk-delete" && <span role="status">Eliminando pagos…</span>}
              </div>
            )}

            {rows.length === 0 ? (
              <p className="empty">{deltaFilter === "all" ? "No hay pagos notificados." : deltaFilter === "none" ? "No hay pagos notificados sin Delta con los filtros actuales." : "No hay pagos notificados para este Delta con los filtros actuales."}</p>
            ) : (
              <div className="table-scroll" style={{ marginTop: 14 }}>
                <table>
                  <thead>
                    <tr>
                      <th>
                        <button type="button" className="button ghost small" onClick={() => handleSortNotified("unit")}>
                          Unidad {notifiedSortField === "unit" ? (notifiedSortDirection === "desc" ? "v" : "^") : ""}
                        </button>
                      </th>
                      <th>
                        <button type="button" className="button ghost small" onClick={() => handleSortNotified("client")}>
                          Cliente {notifiedSortField === "client" ? (notifiedSortDirection === "desc" ? "v" : "^") : ""}
                        </button>
                      </th>
                      <th>
                        <button type="button" className="button ghost small" onClick={() => handleSortNotified("amount")}>
                          Monto {notifiedSortField === "amount" ? (notifiedSortDirection === "desc" ? "v" : "^") : ""}
                        </button>
                      </th>
                      <th>
                        <button type="button" className="button ghost small" onClick={() => handleSortNotified("createdAt")}>
                          Fecha y hora {notifiedSortField === "createdAt" ? (notifiedSortDirection === "desc" ? "v" : "^") : ""}
                        </button>
                      </th>
                      <th>Estado</th>
                      <th>Equipo</th>
                      <th>Acciones</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => {
                      const client = clients.find((c) => c.id === row.clientId);
                      const isEditing = editingNotifiedId === row.id;
                      const isRouteReview = Boolean(row.routeReportId);
                      const isRouteBankConfirmed = Boolean(row.routeBankConfirmedAt);
                      const declaredBy = getDeclaredBy(row);
                      const isClientPortal = row.source === "client-portal";
                      const portalMethodLabel = row.portalPaymentChannel === "ach_xpress"
                        ? "ACH Xpress"
                        : row.portalPaymentChannel === "regular_transfer" ? "Transferencia regular" : "Método por revisar";
                      const routeMethodLabel = row.routePaymentMethod === "cash"
                        ? "Efectivo"
                        : row.routePaymentMethod === "mixed" ? "Mixto" : "Banca";
                      return (
                        <tr key={row.id}>
                          <td>
                            <input type="checkbox" className="notified-row-select"
                              aria-label={`Seleccionar pago de ${client?.unitId ?? "unidad desconocida"} por ${formatCurrency(row.amount)}`}
                              checked={!isRouteBankConfirmed && selectedIds.includes(row.id)} disabled={isSaving || isRouteBankConfirmed}
                              onChange={(event) => setSelectedIds((current) => event.target.checked
                                ? [...current, row.id] : current.filter((id) => id !== row.id))} />
                            {isEditing ? (
                              <input
                                type="text"
                                className="payment-input"
                                value={editingNotifiedForm.unitId}
                                onChange={(e) => setEditingNotifiedForm((prev) => ({ ...prev, unitId: e.target.value }))}
                                placeholder="Unidad"
                                style={{ minWidth: 90 }}
                              />
                            ) : (
                              client?.unitId ?? "-"
                            )}
                          </td>
                          <td>
                            {isEditing
                              ? (editingNotifiedClientMatch?.name ?? "Cliente no encontrado")
                              : (client?.name ?? "Cliente no encontrado")}
                          </td>
                          <td>
                            {isEditing ? (
                              <input
                                type="number"
                                className="payment-input payment-input--amount"
                                min="0.01"
                                step="0.01"
                                value={editingNotifiedForm.amount}
                                onChange={(e) => setEditingNotifiedForm((prev) => ({ ...prev, amount: e.target.value }))}
                                style={{ minWidth: 100 }}
                              />
                            ) : (
                              <span className="amount-good">{formatCurrency(row.amount)}</span>
                            )}
                          </td>
                          <td>{new Date(row.createdAt).toLocaleString("es-PA", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true })}</td>
                          <td>
                            <div>
                              <div>{isRouteBankConfirmed ? "Confirmado en banco" : isClientPortal ? `Portal · ${portalMethodLabel}` : isRouteReview ? `Pago notificado · ${routeMethodLabel}` : row.paymentMethod === "bank" ? "Por confirmar banca" : "Notificado"}</div>
                              {declaredBy && (
                                <span className="badge notified-declaration-badge">
                                  Declarado por {routeDeltaLabel(declaredBy)}
                                </span>
                              )}
                            </div>
                          </td>
                          <td>{row.routeAssignment || row.collectionTeam || "—"}</td>
                          <td className="actions-cell">
                            {row.evidencePath && (
                              <button type="button" className="button ghost small" disabled={openingEvidenceId === row.id} onClick={() => void openEvidence(row)}>
                                {openingEvidenceId === row.id ? "Abriendo…" : "Ver comprobante"}
                              </button>
                            )}
                            {isEditing ? (
                              <>
                                <button
                                  type="button"
                                  className="button primary small"
                                  disabled={isSaving}
                                  onClick={() => handleSaveEditNotified(row)}
                                >
                                  Guardar
                                </button>
                                <button
                                  type="button"
                                  className="button ghost small"
                                  onClick={handleCancelEditNotified}
                                >
                                  Cancelar
                                </button>
                              </>
                            ) : !isRouteBankConfirmed && !isRouteReview && !isClientPortal ? (
                              <button
                                type="button"
                                className="button ghost small"
                                disabled={isSaving}
                                onClick={() => handleStartEditNotified(row)}
                              >
                                Editar
                              </button>
                            ) : null}
                            <button
                              type="button"
                              className="button danger small"
                              disabled={isSaving}
                              onClick={() => confirmDelete([row])}
                            >
                              {notifiedSavingId === row.id ? "Eliminando..." : "Eliminar"}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            </>
            )}
          </section>
  );
}
