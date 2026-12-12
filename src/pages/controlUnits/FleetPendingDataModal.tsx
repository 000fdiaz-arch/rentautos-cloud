import { useEffect, useRef } from "react";
import type { ControlUnitRow } from "../../cloudData";
import type { UnitFormState } from "./controlUnitsRules";
import { FleetVehicleFields } from "./FleetVehicleFields";
import { getPendingFleetFields, type PendingFleetField } from "./fleetPendingFields";
import "./FleetPendingDataModal.css";
import { FleetPendingReadingEvidence } from "./FleetDocumentReadingReview";
import type { FleetDocumentAnalysisReport } from "./fleetDocumentAnalysisRules";

type Props = {
  form: UnitFormState;
  fields: PendingFleetField[];
  editTarget: ControlUnitRow | null;
  groups: string[];
  onFormChange: (updater: (current: UnitFormState) => UnitFormState) => void;
  onUnitIdChange: (value: string) => void;
  onClose: () => void;
  readingReport?: FleetDocumentAnalysisReport | null;
};

export function FleetPendingDataModal({ form, fields, editTarget, groups, onFormChange, onUnitIdChange, onClose, readingReport }: Props) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const remaining = getPendingFleetFields(form, !editTarget).filter(key => fields.includes(key)).length;

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = dialogRef.current;
    dialog?.querySelector<HTMLElement>("input:not(:disabled), select:not(:disabled)")?.focus();
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closeRef.current(); return; }
      if (event.key !== "Tab" || !dialog) return;
      const controls = Array.from(dialog.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), select:not(:disabled)"));
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener("keydown", handleKey, true);
    return () => { document.removeEventListener("keydown", handleKey, true); if (previousFocus?.isConnected) previousFocus.focus(); };
  }, []);

  return <div className="modal-overlay fleet-pending-data-overlay">
    <div className="modal fleet-pending-data-modal" role="dialog" aria-modal="true" aria-labelledby="fleet-pending-data-title" aria-describedby="fleet-pending-data-description" ref={dialogRef}>
      <div className="modal-header">
        <div><span className="fleet-pending-data-unit">{form.unit_id ? `Auto ${form.unit_id}` : "Nuevo auto"}</span><h2 id="fleet-pending-data-title">Completar datos pendientes</h2></div>
        <button type="button" className="modal-close" aria-label="Cerrar datos pendientes" onClick={onClose}>×</button>
      </div>
      <div className="modal-body">
        <p id="fleet-pending-data-description">La lectura terminó y estos datos siguen pendientes. Complétalos aquí; los datos que ya tienes se conservan.</p>
        <p className="fleet-pending-data-count" role="status">{remaining ? `${remaining} ${remaining === 1 ? "dato por completar" : "datos por completar"}` : "Datos completados. Ya puedes volver a la ficha y guardar."}</p>
        <FleetVehicleFields form={form} editTarget={editTarget} groups={groups} onlyFields={fields} onFormChange={onFormChange} onUnitIdChange={onUnitIdChange} />
        <FleetPendingReadingEvidence report={readingReport} fields={fields} />
      </div>
      <div className="modal-actions fleet-pending-data-actions">
        <button type="button" className="button ghost" onClick={onClose}>Completar después</button>
        <button type="button" className="button primary" onClick={onClose}>Volver a la ficha</button>
      </div>
    </div>
  </div>;
}
