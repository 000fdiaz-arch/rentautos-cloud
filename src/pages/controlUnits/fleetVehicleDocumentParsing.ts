import type { UnitFormState } from "./controlUnitsRules";

export type FleetExtractedVehicleData = Partial<Pick<
  UnitFormState,
  "brand_model" | "year" | "plate" | "panapass_number" | "engine_serial" | "chassis_serial" | "color" | "transmission"
>>;

function normalizeOcrText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\r/g, "")
    .replace(/[ \t]+/g, " ")
    .toUpperCase();
}

function cleanCode(value: string): string {
  return value.replace(/[^A-Z0-9-]/g, "").replace(/-/g, "");
}

function cleanWords(value: string): string {
  return value
    .replace(/[^A-Z0-9 /.-]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/[ ./-]+$/g, "")
    .trim();
}

// PDF text layers can list adjacent form labels before their values. A label
// must never become a model, color or engine number and suppress the image OCR.
function vehicleWords(value: string): string {
  return cleanWords(value).split(/\b(?:MARCA|MODELO|COLOR|TIPO|NUMERO|CHASIS|COMBUSTIBLE|CILINDRADA|TRANSM(?:ISION|I)?|ANO)\b/)[0].trim();
}

function firstMatch(text: string, patterns: RegExp[]): string {
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match?.[1]) return match[1];
  }
  return "";
}

function editDistance(left: string, right: string): number {
  const previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let leftIndex = 1; leftIndex <= left.length; leftIndex += 1) {
    let diagonal = previous[0];
    previous[0] = leftIndex;
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex += 1) {
      const above = previous[rightIndex];
      previous[rightIndex] = left[leftIndex - 1] === right[rightIndex - 1]
        ? diagonal
        : Math.min(diagonal, above, previous[rightIndex - 1]) + 1;
      diagonal = above;
    }
  }
  return previous[right.length];
}

function normalizeTransmission(value: string): string {
  const words = value.match(/[A-Z0-9]{2,}/g) ?? [];
  const candidates = words.flatMap((word, index) => [word, `${word}${words[index + 1] ?? ""}`]);
  if (
    /AUT[A-Z0-9]{0,3}MATI/.test(value) ||
    candidates.some((candidate) => (
      candidate.startsWith("A") &&
      candidate.length >= 7 &&
      candidate.length <= 12 &&
      editDistance(candidate, "AUTOMATICA") <= 3
    ))
  ) return "Automático";
  if (/MANUAL|MECAN/.test(value)) return "Manual";
  return "";
}

function normalizePanapassNumber(value: string, minimumLength = 8): string {
  const digits = value.replace(/\D/g, "");
  return digits.length >= minimumLength && digits.length <= 14 ? digits : "";
}

function normalizeChassis(value: string, allowLegacySerial = false): string {
  const code = cleanCode(value);
  if (code.length === 17) {
    // Correct O/0 only in a complete, labeled VIN; leave other ambiguities unset.
    const vin = code.replace(/O/g, "0");
    return /^[A-HJ-NPR-Z0-9]{17}$/.test(vin) ? vin : "";
  }
  return allowLegacySerial && /^[A-HJ-NPR-Z0-9]{12,24}$/.test(code) ? code : "";
}

export function extractFleetVehicleDataFromText(rawText: string): FleetExtractedVehicleData {
  const text = normalizeOcrText(rawText);
  const brand = vehicleWords(firstMatch(text, [/(?:^|\n)\s*MARCA\s*:\s*([^\n]{2,30})/m]));
  const model = vehicleWords(firstMatch(text, [/(?:^|\n)\s*MODELO\s*:\s*([^\n]{1,30})/m]));
  const plate = cleanCode(firstMatch(text, [
    /(?:^|\n)\s*PLACA(?:\s+UNICA)?\s*:\s*([A-Z]{1,3}\s*-?\s*\d{3,6})\b/m,
    /(?:^|\n)\s*(?:NO\.?\s+DE\s+)?PLACA\s*:\s*([A-Z]{1,3}\s*-?\s*\d{3,6})\b/m
  ]));
  const vin = normalizeChassis(firstMatch(text, [
    /\bVIN\s*\)?\s*[:;]\s*([A-Z0-9][A-Z0-9 -]{11,35})/,
    /\bVIN\s*\([^)]*\)\s*[:;]\s*([A-Z0-9][A-Z0-9 -]{11,35})/
  ]));
  const chassis = vin || normalizeChassis(firstMatch(text, [
    /(?:NUMERO|NO\.?)\s+(?:DE\s+)?CHASIS\s*[:;]\s*([A-Z0-9][A-Z0-9 -]{11,35})/,
    /(?:^|\n)\s*CHASIS\s*[:;]\s*([A-Z0-9][A-Z0-9 -]{11,35})/
  ]), true);
  const engine = cleanCode(vehicleWords(firstMatch(text, [
    /\b(?:NUMERO|NO\.?)\s+(?:DE\s+)?MOTOR\s*:\s*([A-Z0-9][A-Z0-9 -]{4,79})/,
    /(?:^|\n)\s*MOTOR\s*:\s*([A-Z0-9][A-Z0-9 -]{4,79})/m
  ])));
  const year = firstMatch(text, [/(?:^|\n)\s*A[NÑ]O\s*:\s*((?:19|20)\d{2})\b/m]);
  const color = vehicleWords(firstMatch(text, [/(?:^|\n)\s*COLOR\s*:\s*([A-Z ]{2,24})/m]));
  const transmissionText = firstMatch(text, [
    /(?:^|\n)\s*(?:TIPO\s+DE\s+)?TRANSMISION\s*:\s*([^\n]{3,24})/m,
    /\b(AUT[A-Z0-9]{0,3}MATI[A-Z]*)\b/
  ]);
  const transmission = normalizeTransmission(
    transmissionText || (text.length <= 120 ? text : "")
  );
  const panapassText = firstMatch(text, [
    /(?:NO\.?|NUMERO)\s+DE\s+PANAPASS\s*:?\s*([0-9 OIL|.-]{7,30})/m,
    /PANAPASS(?:\s+NO\.?)?\s*:?\s*([0-9 OIL|.-]{8,30})/m
  ]);
  const panapassAccount = /PANAPASS|DATOS DE LA CUENTA/.test(text) ? firstMatch(text, [
    /(?:NUMERO|NO\.?)\s+DE\s+CUENTA\s*:?\s*([0-9][0-9 .-]{6,24})/m
  ]) : "";
  const panapassNumber = normalizePanapassNumber(
    panapassText || panapassAccount || (text.length <= 80 && /^[0-9\s.OIL|\-]+$/.test(text) ? text : ""),
    panapassText || panapassAccount ? 7 : 8
  );

  const result: FleetExtractedVehicleData = {};
  const brandModel = [brand, model].filter(Boolean).join(" ");
  if (brandModel) result.brand_model = brandModel;
  if (year) result.year = year;
  if (plate) result.plate = plate;
  if (panapassNumber) result.panapass_number = panapassNumber;
  if (/^[A-Z0-9]{5,24}$/.test(engine) && /\d/.test(engine)) result.engine_serial = engine;
  if (chassis) result.chassis_serial = chassis;
  if (color) result.color = color;
  if (transmission) result.transmission = transmission;
  return result;
}

export function mergeFleetVehicleData(
  current: FleetExtractedVehicleData,
  incoming: FleetExtractedVehicleData
): FleetExtractedVehicleData {
  const merged = { ...current };
  for (const [key, value] of Object.entries(incoming)) {
    if (value && !merged[key as keyof FleetExtractedVehicleData]) {
      Object.assign(merged, { [key]: value });
    }
  }
  return merged;
}

export function resolveFocusedFleetField(
  field: "engine_serial" | "chassis_serial" | "transmission",
  readings: readonly { text: string; confidence: number }[]
): string | undefined {
  if (readings.length < 2 || readings.some(reading => !Number.isFinite(reading.confidence) || reading.confidence < 75)) return;
  const values = readings.map(reading => extractFleetVehicleDataFromText(reading.text)[field]);
  return values[0] && values.every(value => value === values[0]) ? values[0] : undefined;
}

export function hasCoreFleetVehicleData(data: FleetExtractedVehicleData): boolean {
  return Boolean(
    data.brand_model &&
    data.year &&
    data.plate &&
    data.engine_serial &&
    data.chassis_serial &&
    data.color
  );
}
