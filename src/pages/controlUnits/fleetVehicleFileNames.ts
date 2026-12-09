export function detectFleetUnitFromFileNames(fileNames: string[], maxUnitNumber: number): {
  unitId: string | null;
  conflictingUnitIds: string[];
} {
  const units = new Set<string>();
  for (const name of fileNames) {
    const match = name.trim().toUpperCase().match(/^([A-Z])[ _-]*(\d{1,3})(?=$|[\s_.-])/);
    if (!match) continue;
    const number = Number(match[2]);
    if (number < 1 || number > maxUnitNumber) continue;
    units.add(`${match[1]}${match[2]}`);
  }
  const unitIds = [...units];
  return {
    unitId: unitIds.length === 1 ? unitIds[0] : null,
    conflictingUnitIds: unitIds.length > 1 ? unitIds : []
  };
}
