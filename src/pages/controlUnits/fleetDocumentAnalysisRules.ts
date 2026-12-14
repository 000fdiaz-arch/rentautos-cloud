import type { FleetExtractedVehicleData } from "./fleetVehicleDocumentParsing";
import type { FleetVisionField, FleetVisionKind } from "../../../supabase/functions/_shared/fleetDocumentVisionContract";

export const FLEET_READING_LABELS: Record<FleetVisionField, string> = { brand_model: "Marca / Modelo", year: "Año", plate: "Placa", engine_serial: "Serial Motor", chassis_serial: "Serial Chasis", color: "Color", transmission: "Transmisión", panapass_number: "Número de Panapass" };
export type FleetReadingSource = {
  fileIndex: number; fileName: string; pageNumber: number; kind: FleetVisionKind | null;
  method: "pdf" | "ocr" | "vision" | "handwriting";
  data: FleetExtractedVehicleData; confidence?: Partial<Record<FleetVisionField, number>>;
  evidence?: Partial<Record<FleetVisionField, string>>; preview?: string;
};
export type FleetReadingCandidate = { value: string; sources: FleetReadingSource[] };
export type FleetReadingIssue = { field: FleetVisionField; reason: "conflict" | "uncertain"; candidates: FleetReadingCandidate[] };
export type FleetDocumentAnalysisReport = {
  data: FleetExtractedVehicleData; sources: FleetReadingSource[]; issues: FleetReadingIssue[];
  pagesRead: number; vision: "not-needed" | "used" | "unavailable" | "failed" | "limited";
  reviewedFields?: FleetVisionField[];
};
const identity = new Set<FleetVisionField>(["plate", "engine_serial", "chassis_serial", "panapass_number", "year", "transmission"]);
const priority = { revisado: 0, registro: 1, panapass: 2, seguro: 3 };
export const normalizeFleetReading = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]/g, "");

export function reconcileFleetReadings(sources: FleetReadingSource[]): Pick<FleetDocumentAnalysisReport, "data" | "issues"> {
  const data: FleetExtractedVehicleData = {}, issues: FleetReadingIssue[] = [];
  for (const field of Object.keys(FLEET_READING_LABELS) as FleetVisionField[]) {
    if (field === "panapass_number") continue; // The account is entered manually.
    const groups = new Map<string, FleetReadingCandidate>();
    const ordered = [...sources].sort((a, b) => (a.kind ? priority[a.kind] : 4) - (b.kind ? priority[b.kind] : 4) || Number(a.method === "vision") - Number(b.method === "vision"));
    for (const source of ordered) {
      const value = source.data[field];
      if (!value) continue;
      const token = normalizeFleetReading(value);
      const group = groups.get(token);
      if (group) group.sources.push(source); else groups.set(token, { value, sources: [source] });
    }
    const candidates = [...groups.values()];
    if (!candidates.length) continue;
    if (identity.has(field) && candidates.length > 1) { issues.push({ field, reason: "conflict", candidates }); continue; }
    const selected = candidates[0];
    const trustedOcr = selected.sources.some(source => source.method !== "vision" && (source.confidence?.[field] ?? 100) >= 75);
    const distinctDocuments = new Set(selected.sources.map(source => source.fileIndex)).size;
    if (!trustedOcr && distinctDocuments < 2) { issues.push({ field, reason: "uncertain", candidates }); continue; }
    data[field] = selected.value;
  }
  return { data, issues };
}

const expected: Record<FleetVisionKind, FleetVisionField[]> = {
  registro: ["brand_model", "year", "plate", "engine_serial", "chassis_serial", "color", "transmission"],
  revisado: ["brand_model", "year", "plate", "engine_serial", "chassis_serial", "color"],
  seguro: ["brand_model", "year", "plate", "engine_serial", "chassis_serial"], panapass: []
};
export function fleetVisionTargets(kind: FleetVisionKind | null, report: Pick<FleetDocumentAnalysisReport, "data" | "issues">): FleetVisionField[] {
  const fields = kind ? expected[kind] : Object.keys(FLEET_READING_LABELS) as FleetVisionField[];
  return fields.filter(field => field !== "panapass_number" && (!report.data[field] || report.issues.some(issue => issue.field === field)));
}

export class FleetDocumentReviewCancelled extends Error {
  constructor() { super("Lectura cancelada. No se aplicaron los datos pendientes de revisión."); this.name = "FleetDocumentReviewCancelled"; }
}
