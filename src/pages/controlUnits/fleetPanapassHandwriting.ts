import type { Page } from "tesseract.js";
import { loadHandwrittenDigitModel, predictHandwrittenDigit } from "./fleetHandwrittenDigitModel";
import { loadFleetDocumentImage } from "./fleetDocumentImage";

type Point = { x: number; y: number };
type Glyph = { points: Point[]; x0: number; x1: number; y0: number; y1: number };
type Bounds = { x0: number; x1: number; y0: number; y1: number; labelHeight: number; labelTop: number; labelBottom: number };
const normalize = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();

// Locate the account label in the OCR layout, rather than guessing from other
// numbers on the form (sticker, phone, plate, customer ID or password).
export function findPanapassNumberBounds(page: Pick<Page, "blocks">, width: number, height: number): Bounds | null {
  const lines = page.blocks?.flatMap(block => block.paragraphs.flatMap(paragraph => paragraph.lines)) ?? [];
  const line = lines.find(line => /\b(?:NO|NUMERO)\s+(?:DE\s+)?(?:PANA\s*PASS|CUENTA)\b/.test(normalize(line.text)));
  if (!line) return null;
  const word = [...line.words].reverse().find(word => /PANA|PASS|CUENTA/.test(normalize(word.text)));
  if (!word) return null;
  const labelHeight = Math.max(8, word.bbox.y1 - word.bbox.y0);
  return {
    x0: Math.min(width - 1, Math.round(word.bbox.x1 + width * 0.012)), x1: Math.round(width * 0.98),
    y0: Math.max(0, Math.round(word.bbox.y0 - labelHeight * 3)),
    // Large account digits can span both rows of the printed boxes. Keep the
    // full strokes, then use the label's row to exclude a separate password.
    y1: Math.min(height, Math.round(word.bbox.y1 + labelHeight * 3)), labelHeight,
    labelTop: word.bbox.y0, labelBottom: word.bbox.y1
  };
}

function components(pixels: ImageData, mode: "blue" | "brown" | "dark", minimumHeight: number): Glyph[] {
  const { width, height, data } = pixels, mask = new Uint8Array(width * height);
  for (let index = 0; index < mask.length; index++) {
    const r = data[index * 4], g = data[index * 4 + 1], b = data[index * 4 + 2];
    mask[index] = Number(mode === "blue" ? b > r + 22 && b > g + 18 && r < 175
      : mode === "brown" ? r > g + 15 && r > b + 15 && g < 170 && b < 170 && r < 220
      : (r + g + b) / 3 < 125);
  }
  const glyphs: Glyph[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start]) continue;
    const queue = [start], glyph: Glyph = { points: [], x0: width, x1: 0, y0: height, y1: 0 };
    mask[start] = 0;
    for (let offset = 0; offset < queue.length; offset++) {
      const at = queue[offset], x = at % width, y = Math.floor(at / width);
      glyph.points.push({ x, y });
      glyph.x0 = Math.min(glyph.x0, x); glyph.x1 = Math.max(glyph.x1, x);
      glyph.y0 = Math.min(glyph.y0, y); glyph.y1 = Math.max(glyph.y1, y);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy, next = ny * width + nx;
        if (nx >= 0 && nx < width && ny >= 0 && ny < height && mask[next]) { mask[next] = 0; queue.push(next); }
      }
    }
    const glyphWidth = glyph.x1 - glyph.x0 + 1, glyphHeight = glyph.y1 - glyph.y0 + 1;
    // Discard form borders, short flecks and very long connected lines.
    if (glyphHeight >= minimumHeight && glyphWidth < glyphHeight * 6 && glyphWidth < width * 0.8 && glyph.points.length >= 15) glyphs.push(glyph);
  }
  return glyphs.sort((a, b) => (a.x0 + a.x1) - (b.x0 + b.x1));
}

function numberGroups(glyphs: Glyph[]): Glyph[][] {
  const rows: Glyph[][] = [];
  for (const glyph of glyphs) {
    const row = rows.find(row => {
      const first = row[0], h = first.y1 - first.y0 + 1, nextH = glyph.y1 - glyph.y0 + 1;
      return nextH > h * 0.45 && nextH < h * 2.2 && Math.abs(glyph.y0 + glyph.y1 - first.y0 - first.y1) < Math.max(h, nextH) * 0.8;
    });
    if (row) row.push(glyph); else rows.push([glyph]);
  }
  const groups: Glyph[][] = [];
  for (const row of rows) {
    let group: Glyph[] = [];
    for (const glyph of row) {
      const previous = group[group.length - 1];
      if (previous && glyph.x0 - previous.x1 > Math.max(glyph.y1 - glyph.y0, previous.y1 - previous.y0) * 1.1) { groups.push(group); group = []; }
      group.push(glyph);
    }
    groups.push(group);
  }
  return groups.filter(group => group.length >= 7 && group.length <= 14);
}

// Normalize the narrow crossing stroke used in handwritten sevens. The CNN
// still decides the digit; no digit is inferred solely from this stroke.
function withoutCrossbar(glyph: Glyph): Point[] {
  const width = glyph.x1 - glyph.x0 + 1, height = glyph.y1 - glyph.y0 + 1;
  const rows = Array.from({ length: height }, () => [] as number[]);
  for (const point of glyph.points) rows[point.y - glyph.y0].push(point.x);
  for (const row of rows) row.sort((a, b) => a - b);
  let top = -1, bottom = -1;
  for (let y = Math.round(height * 0.25); y < height * 0.75; y++) {
    const row = rows[y];
    if (row.length && row[row.length - 1] - row[0] > width * 0.55) { if (top < 0) top = y; bottom = y; }
  }
  if (top < 0 || bottom - top >= height * 0.22) return glyph.points;
  let above = top - 1, below = bottom + 1;
  const broad = (row: number[]) => !row.length || row[row.length - 1] - row[0] > width * 0.4;
  while (above > 0 && broad(rows[above])) above--;
  while (below < height - 1 && broad(rows[below])) below++;
  const a = rows[above], b = rows[below];
  if (!a.length || !b.length) return glyph.points;
  const ac = (a[0] + a[a.length - 1]) / 2, bc = (b[0] + b[b.length - 1]) / 2;
  const thickness = Math.max(a[a.length - 1] - a[0], b[b.length - 1] - b[0]) + Math.max(2, height * 0.06);
  return glyph.points.filter(point => {
    const y = point.y - glyph.y0;
    return y <= above || y >= below || Math.abs(point.x - ac - (bc - ac) * (y - above) / (below - above)) <= thickness / 2;
  });
}

function normalizedDigit(points: Point[], deskew: boolean): Float32Array {
  const cx = points.reduce((sum, p) => sum + p.x, 0) / points.length, cy = points.reduce((sum, p) => sum + p.y, 0) / points.length;
  const variance = points.reduce((sum, p) => sum + (p.y - cy) ** 2, 0);
  const skew = deskew && variance ? points.reduce((sum, p) => sum + (p.x - cx) * (p.y - cy), 0) / variance : 0;
  const transformed = points.map(p => ({ x: p.x - skew * (p.y - cy), y: p.y }));
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of transformed) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
  const source = document.createElement("canvas"); source.width = Math.ceil(x1 - x0 + 1); source.height = y1 - y0 + 1;
  const context = source.getContext("2d")!; context.fillStyle = "black"; context.fillRect(0, 0, source.width, source.height); context.fillStyle = "white";
  for (const p of transformed) context.fillRect(p.x - x0, p.y - y0, 1, 1);
  const canvas = document.createElement("canvas"); canvas.width = canvas.height = 28;
  const output = canvas.getContext("2d", { willReadFrequently: true })!, scale = 20 / Math.max(x1 - x0 + 1, y1 - y0 + 1);
  output.fillStyle = "black"; output.fillRect(0, 0, 28, 28);
  output.drawImage(source, (28 - source.width * scale) / 2, (28 - source.height * scale) / 2, source.width * scale, source.height * scale);
  const original = output.getImageData(0, 0, 28, 28);
  let mass = 0, mx = 0, my = 0;
  for (let index = 0; index < 784; index++) { const value = original.data[index * 4]; mass += value; mx += index % 28 * value; my += Math.floor(index / 28) * value; }
  const centered = document.createElement("canvas"); centered.width = centered.height = 28; centered.getContext("2d")!.putImageData(original, 0, 0);
  output.fillRect(0, 0, 28, 28); output.drawImage(centered, 13.5 - mx / mass, 13.5 - my / mass);
  const gray = output.getImageData(0, 0, 28, 28).data;
  return Float32Array.from({ length: 784 }, (_, index) => gray[index * 4] / 255);
}

export async function readPanapassHandwriting(source: string | HTMLImageElement, page: Pick<Page, "blocks">): Promise<string | undefined> {
  const image = await loadFleetDocumentImage(source);
  const bounds = findPanapassNumberBounds(page, image.naturalWidth, image.naturalHeight);
  if (!bounds || bounds.x1 <= bounds.x0 || bounds.y1 <= bounds.y0) return;
  const density = Math.min(4, 4600 / image.naturalHeight);
  const canvas = document.createElement("canvas"); canvas.width = Math.round((bounds.x1 - bounds.x0) * density); canvas.height = Math.round((bounds.y1 - bounds.y0) * density);
  const context = canvas.getContext("2d")!;
  context.drawImage(image, bounds.x0, bounds.y0, bounds.x1 - bounds.x0, bounds.y1 - bounds.y0, 0, 0, canvas.width, canvas.height);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  for (const mode of ["blue", "brown", "dark"] as const) {
    const groups = numberGroups(components(pixels, mode, Math.max(8, bounds.labelHeight * density * 0.9)))
      .filter(group => group.some(glyph => glyph.y0 < (bounds.labelBottom - bounds.y0) * density &&
        glyph.y1 > (bounds.labelTop - bounds.y0) * density) &&
        group.every(glyph => glyph.y0 > 0 && glyph.y1 < canvas.height - 1));
    if (!groups.length) continue;
    const model = await loadHandwrittenDigitModel(), numbers = new Set<string>();
    for (const group of groups) {
      let number = "";
      for (const glyph of group) {
        const points = withoutCrossbar(glyph);
        const normal = predictHandwrittenDigit(normalizedDigit(points, false), model), straight = predictHandwrittenDigit(normalizedDigit(points, true), model);
        if (normal.digit !== straight.digit || Math.min(normal.confidence, straight.confidence) < 0.55) { number = ""; break; }
        number += normal.digit;
      }
      if (number) numbers.add(number);
    }
    if (numbers.size === 1) return [...numbers][0];
    if (numbers.size > 1) return; // Ambiguous accounts need review, never concatenate them.
  }
}
