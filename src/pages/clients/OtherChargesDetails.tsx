import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { formatCurrency } from "../../format";
import { otherChargeDateKey, sortOtherChargesOldestFirst } from "../../otherCharges";
import type { Client, OtherCharge } from "../../types";
import "./otherChargesDetails.css";

export function OtherChargesList({ charges }: { charges: OtherCharge[] }) {
  const sorted = sortOtherChargesOldestFirst(charges);
  if (sorted.length === 0) return <p className="hint">Sin otros cargos registrados.</p>;

  return (
    <div className="client-charges-details">
      <dl className="client-charges-list">
        {sorted.map((charge, index) => (
          <div key={charge.id ?? index}>
            <dt><small>{otherChargeDateKey(charge) || "Sin fecha"}</small><span>{charge.label || "Sin concepto"}</span></dt>
            <dd>{formatCurrency(charge.amount)}</dd>
          </div>
        ))}
      </dl>
      <p className="client-charges-total"><span>Total de otros cargos</span><strong>{formatCurrency(sorted.reduce((sum, charge) => sum + charge.amount, 0))}</strong></p>
    </div>
  );
}

export function OtherChargesDetails({ client }: { client: Client }) {
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
      // The close button is the only interactive control in this read-only dialog.
      if (event.key === "Tab") {
        event.preventDefault();
        closeRef.current?.focus();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      triggerRef.current?.focus();
    };
  }, [open]);

  return (
    <>
      <button ref={triggerRef} type="button" className="button ghost small" onClick={() => setOpen(true)}>
        Ver otros cargos
      </button>
      {open && createPortal(
        <div className="modal-overlay" onClick={() => setOpen(false)}>
          <div className="modal client-data-modal client-charges-modal" role="dialog" aria-modal="true" aria-labelledby={titleId} onClick={(event) => event.stopPropagation()}>
            <div className="modal-header">
              <h2 id={titleId}>Otros cargos · {client.unitId}</h2>
              <button ref={closeRef} type="button" className="modal-close" aria-label="Cerrar otros cargos" onClick={() => setOpen(false)}>X</button>
            </div>
            <div className="modal-body client-data-modal-body">
              <p><strong>{client.name}</strong></p>
              <p className="hint">Consulta de solo lectura.</p>
              <OtherChargesList charges={client.otherCharges} />
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
}
