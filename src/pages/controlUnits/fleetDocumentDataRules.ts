import type { FleetExtractedVehicleData } from "./fleetVehicleDocumentParsing";

export const FLEET_DOCUMENT_DATA_COLUMNS = {
  brand_model: "brand_model", year: "model_year", plate: "plate", engine_serial: "engine_serial",
  chassis_serial: "chassis_serial", color: "color", transmission: "transmission_type", panapass_number: "panapass_number"
} as const;
export type FleetDocumentDataKey = keyof typeof FLEET_DOCUMENT_DATA_COLUMNS;
const identifier = (value: unknown) => String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const empty = (value: unknown) => value === null || value === undefined || String(value).trim() === "";

export function missingFleetDocumentPatch(current: Record<string, unknown>, detected: FleetExtractedVehicleData, skip: readonly FleetDocumentDataKey[] = []): Record<string, string | number> {
  for (const [key, label] of [["plate", "placa"], ["engine_serial", "motor"], ["chassis_serial", "chasis"]] as const) {
    if (!empty(current[key]) && detected[key] && identifier(current[key]) !== identifier(detected[key])) throw new Error(`El documento no coincide con la ${label} de este auto.`);
  }
  const patch: Record<string, string | number> = {};
  for (const key of Object.keys(FLEET_DOCUMENT_DATA_COLUMNS) as FleetDocumentDataKey[]) {
    const column = FLEET_DOCUMENT_DATA_COLUMNS[key], value = detected[key]?.trim();
    if (skip.includes(key) || !empty(current[column]) || !value) continue;
    if (key === "year") {
      const year = Number(value);
      if (Number.isInteger(year) && year >= 1900 && year <= 2099) patch[column] = year;
    } else if (key === "panapass_number") {
      if (/^\d{7,14}$/.test(value)) patch[column] = value;
    } else if (key === "transmission") {
      if (value === "Automático" || value === "Manual") patch[column] = value;
    } else patch[column] = key === "plate" ? value.toUpperCase() : value;
  }
  return patch;
}
