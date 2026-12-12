export const FLEET_VISION_FIELDS = ["brand_model", "year", "plate", "engine_serial", "chassis_serial", "color", "transmission", "panapass_number"] as const;
export type FleetVisionField = typeof FLEET_VISION_FIELDS[number];
export type FleetVisionKind = "registro" | "revisado" | "seguro" | "panapass";
export type FleetVisionBox = { x: number; y: number; width: number; height: number };
export type FleetVisionValue = { value: string | null; quote: string | null; box: FleetVisionBox | null };
export type FleetVisionResult = { kind: FleetVisionKind | null; fields: Partial<Record<FleetVisionField, FleetVisionValue>> };

const compact = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]/g, "");
export function normalizeVisionField(field: FleetVisionField, value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim() || value.length > 120) return;
  const text = value.trim().replace(/\s+/g, " "), code = compact(text);
  if (field === "plate") return /^[A-Z]{1,3}\d{3,6}$/.test(code) ? code : undefined;
  if (field === "chassis_serial") return /^[A-HJ-NPR-Z0-9]{17}$/.test(code) ? code : undefined;
  if (field === "engine_serial") return /^[A-Z0-9]{5,24}$/.test(code) && /\d/.test(code) ? code : undefined;
  if (field === "panapass_number") return /^\d{7,14}$/.test(text) ? text : undefined;
  if (field === "year") return /^(19|20)\d{2}$/.test(text) ? text : undefined;
  if (field === "transmission") {
    if (/^AUTOMATIC[AO]?$/.test(code)) return "Automático";
    if (/^(MANUAL|MECANIC[AO])$/.test(code)) return "Manual";
    return;
  }
  return /^[\p{L}\p{N} .\/-]{2,80}$/u.test(text) ? text.toUpperCase() : undefined;
}

export function parseFleetVisionResult(input: unknown, requested: readonly FleetVisionField[]): FleetVisionResult {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Respuesta de lectura no válida.");
  const raw = input as Record<string, unknown>;
  const kind = ["registro", "revisado", "seguro", "panapass"].includes(String(raw.kind)) ? raw.kind as FleetVisionKind : null;
  if (!raw.fields || typeof raw.fields !== "object" || Array.isArray(raw.fields)) throw new Error("Respuesta de lectura incompleta.");
  const fields: FleetVisionResult["fields"] = {};
  for (const field of requested) {
    const item = (raw.fields as Record<string, unknown>)[field];
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>, value = normalizeVisionField(field, record.value);
    const quote = typeof record.quote === "string" && record.quote.length <= 240 ? record.quote.trim() : "";
    if (!value || !quote) continue;
    const visible = compact(quote);
    const supported = field === "transmission"
      ? value === "Automático" ? /AUTOMATIC/.test(visible) : /MANUAL|MECANIC/.test(visible)
      : field === "brand_model" || field === "color"
        ? value.split(/[ .\/-]+/).filter(Boolean).every(word => visible.includes(compact(word)))
        : visible.includes(compact(value));
    if (!supported) continue;
    let box: FleetVisionBox | null = null;
    if (record.box && typeof record.box === "object") {
      const b = record.box as FleetVisionBox;
      if ([b.x, b.y, b.width, b.height].every(Number.isFinite) && b.x >= 0 && b.y >= 0 && b.width > 0 && b.height > 0 && b.x + b.width <= 1.001 && b.y + b.height <= 1.001) box = { x: b.x, y: b.y, width: b.width, height: b.height };
    }
    fields[field] = { value, quote, box };
  }
  return { kind, fields };
}

export function fleetVisionSchema(requested: readonly FleetVisionField[]) {
  const value = { type: "object", additionalProperties: false, properties: {
    value: { type: ["string", "null"] }, quote: { type: ["string", "null"] },
    box: { anyOf: [{ type: "null" }, { type: "object", additionalProperties: false, properties: { x: { type: "number" }, y: { type: "number" }, width: { type: "number" }, height: { type: "number" } }, required: ["x", "y", "width", "height"] }] }
  }, required: ["value", "quote", "box"] };
  return { type: "object", additionalProperties: false, properties: {
    kind: { type: ["string", "null"], enum: ["registro", "revisado", "seguro", "panapass", null] },
    fields: { type: "object", additionalProperties: false, properties: Object.fromEntries(requested.map(field => [field, value])), required: [...requested] }
  }, required: ["kind", "fields"] };
}
