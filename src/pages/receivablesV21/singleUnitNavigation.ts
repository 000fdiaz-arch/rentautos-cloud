export type UnitSelection = { group: string; rowId: string | null; rowIds: string[] };

export function reconcileUnitSelection(selection: UnitSelection, group: string, rowIds: string[]): UnitSelection {
  if (selection.group !== group) return { group, rowId: rowIds[0] ?? null, rowIds };
  // Preserve the position while a group is empty or its payments are being checked.
  if (rowIds.length === 0 || (selection.rowIds.length === rowIds.length && selection.rowIds.every((id, index) => id === rowIds[index]))) return selection;
  const remaining = new Set(rowIds);
  const previousIndex = selection.rowIds.indexOf(selection.rowId ?? "");
  const rowId = selection.rowId && remaining.has(selection.rowId)
    ? selection.rowId
    : selection.rowIds.slice(previousIndex + 1).find(id => remaining.has(id))
      // At the end, keep the nearest remaining unit instead of restarting the list.
      ?? selection.rowIds.slice(0, previousIndex).reverse().find(id => remaining.has(id))
      ?? rowIds[0];
  return { group, rowId, rowIds };
}
