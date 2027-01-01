import type { UnitFormState } from "./controlUnitsRules";
import { UNIT_GROUP_MAX } from "./controlUnitsRules";

const VEHICLE_FIELDS = ["brand_model", "year", "plate", "panapass_number", "engine_serial", "chassis_serial", "color", "transmission", "key_coded"] as const;
export type PendingFleetField = typeof VEHICLE_FIELDS[number] | "unit_id";

export function getPendingFleetFields(form: UnitFormState, includeUnitId: boolean): PendingFleetField[] {
  const pending: PendingFleetField[] = VEHICLE_FIELDS.filter(key => !form[key].trim());
  if (includeUnitId && (!/^[A-Z]\d{1,3}$/.test(form.unit_id) || Number(form.unit_id.slice(1)) < 1 || Number(form.unit_id.slice(1)) > UNIT_GROUP_MAX)) pending.unshift("unit_id");
  return pending;
}
