type Props = {
  canKeep: boolean; canRemove: boolean; canEdit?: boolean; disabled?: boolean;
  selected?: "keep" | "edit" | "remove";
  onKeep: () => void; onRemove: () => void; onEdit?: () => void;
};

// Shared by Cobro en ruta and its compulsory payment review in CxC 2.1.
export function RouteCollectionDecisionActions({ canKeep, canRemove, canEdit, disabled, selected, onKeep, onRemove, onEdit }: Props) {
  return <>
    {canKeep ? <button type="button" className="button primary" disabled={disabled} aria-pressed={selected === undefined ? undefined : selected === "keep"} onClick={onKeep}>Debe pagar más</button> : null}
    {canEdit ? <button type="button" className="button ghost" disabled={disabled} aria-pressed={selected === undefined ? undefined : selected === "edit"} onClick={onEdit}>Editar instrucciones y monto</button> : null}
    {canRemove ? <button type="button" className="button ghost route-collection-remove" disabled={disabled} aria-pressed={selected === undefined ? undefined : selected === "remove"} onClick={onRemove}>Sacar de ruta</button> : null}
  </>;
}
