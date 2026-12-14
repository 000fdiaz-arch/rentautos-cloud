import type { Page } from "tesseract.js";
import type { FleetExtractedVehicleData } from "./fleetVehicleDocumentParsing";
import { FLEET_READING_LABELS, normalizeFleetReading } from "./fleetDocumentAnalysisRules";
import type { FleetVisionBox, FleetVisionField, FleetVisionKind } from "../../../supabase/functions/_shared/fleetDocumentVisionContract";
import { findPanapassNumberBounds } from "./fleetPanapassHandwriting";
import { loadFleetDocumentImage } from "./fleetDocumentImage";

const labels: Record<FleetVisionField, RegExp> = {
  brand_model: /\bMARCA|MODELO\b/i, year: /\bA[NÑ]O\b/i, plate: /\bPLACA\b/i,
  engine_serial: /\bMOTOR\s*:/i, chassis_serial: /\b[CG]HASIS|\bVIN\b/i,
  color: /\bCOLOR\b/i, transmission: /TRANSM|AUTOMAT|MANUAL|MECANIC/i,
  panapass_number: /\b(?:NO\.?|NUMERO).{0,12}(?:PANAPASS|CUENTA)\b/i
};
export type FleetEvidenceLine = { text: string; bbox: { x0: number; y0: number; x1: number; y1: number }; confidence: number; words?: { text: string; confidence: number }[] };
function draw(image: HTMLImageElement, box: FleetVisionBox | null, longest: number, quality: number): string {
  const x = box ? image.naturalWidth * box.x : 0, y = box ? image.naturalHeight * box.y : 0;
  const width = box ? image.naturalWidth * box.width : image.naturalWidth, height = box ? image.naturalHeight * box.height : image.naturalHeight;
  const scale = Math.min(box ? 3 : 1, longest / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(width * scale)); canvas.height = Math.max(1, Math.ceil(height * scale));
  canvas.getContext("2d")!.drawImage(image, x, y, width, height, 0, 0, canvas.width, canvas.height);
  const result = canvas.toDataURL("image/jpeg", quality); canvas.width = canvas.height = 1;
  return result;
}
export async function cropFleetVisionEvidence(imageDataUrl: string, box: FleetVisionBox): Promise<string> {
  const image = new Image(); image.src = imageDataUrl; await image.decode();
  return draw(image, box, 1600, 0.94);
}
export async function buildFleetPageEvidence(source: string | HTMLImageElement, data: FleetExtractedVehicleData, kind: FleetVisionKind | null, page?: Page, nativeLines: FleetEvidenceLine[] = []) {
  const image = await loadFleetDocumentImage(source);
  const preview = draw(image, null, 1400, 0.85), visionImage = draw(image, null, 2100, 0.94);
  const evidence: Partial<Record<FleetVisionField, string>> = {}, confidence: Partial<Record<FleetVisionField, number>> = {};
  const lines: FleetEvidenceLine[] = page?.blocks?.flatMap(block => block.paragraphs.flatMap(paragraph => paragraph.lines)) ?? nativeLines;
  for (const field of Object.keys(FLEET_READING_LABELS) as FleetVisionField[]) {
    const token = data[field] ? normalizeFleetReading(data[field]!) : "";
    const line = lines.find(line => labels[field].test(line.text) && (!token || normalizeFleetReading(line.text).includes(token)))
      ?? (token ? lines.find(line => normalizeFleetReading(line.text) === token || line.words?.some(word => normalizeFleetReading(word.text) === token)) : undefined)
      ?? lines.find(line => labels[field].test(line.text));
    if (line) {
      const x0 = Math.max(0, line.bbox.x0 - 12), y0 = Math.max(0, line.bbox.y0 - 12);
      const x1 = Math.min(image.naturalWidth, line.bbox.x1 + 12), y1 = Math.min(image.naturalHeight, line.bbox.y1 + 12);
      evidence[field] = draw(image, { x: x0 / image.naturalWidth, y: y0 / image.naturalHeight, width: (x1 - x0) / image.naturalWidth, height: (y1 - y0) / image.naturalHeight }, 1600, 0.94);
      if (token) confidence[field] = line.words?.find(word => normalizeFleetReading(word.text).includes(token))?.confidence ?? line.confidence;
    } else if (field === "transmission" && kind === "registro") evidence[field] = draw(image, { x: 0.1, y: 0.4, width: 0.3, height: 0.085 }, 1600, 0.94);
    else evidence[field] = preview;
  }
  if (kind === "panapass" && page) {
    const box = findPanapassNumberBounds(page, image.naturalWidth, image.naturalHeight);
    if (box) {
      // Keep the account label in the close-up. Without it the adjoining
      // password/sticker rows and crossed-out writing have no reliable context.
      const label = lines.find(line => labels.panapass_number.test(line.text));
      const x0 = Math.max(0, Math.min(box.x0, (label?.bbox.x0 ?? box.x0) - 12));
      evidence.panapass_number = draw(image, { x: x0 / image.naturalWidth, y: box.y0 / image.naturalHeight,
        width: (box.x1 - x0) / image.naturalWidth, height: (box.y1 - box.y0) / image.naturalHeight }, 2400, 0.97);
    }
  }
  return { preview, visionImage, evidence, confidence };
}
