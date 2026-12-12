import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
// Load the readers with the form so a deployment during data entry cannot
// leave an open form requesting an obsolete lazy chunk after selecting files.
import * as pdfjs from "pdfjs-dist";
import * as tesseract from "tesseract.js";
import { classifyFleetVehicleDocumentContent, type FleetVehicleDocumentKind } from "./fleetVehicleDocumentClassification";
import { readPanapassHandwriting } from "./fleetPanapassHandwriting";
import { buildFleetPageEvidence, cropFleetVisionEvidence, type FleetEvidenceLine } from "./fleetDocumentEvidence";
import { fleetDocumentVisionAvailable, readFleetDocumentVision } from "../../cloud/fleetDocumentVision";
import { reconcileFleetReadings, fleetVisionTargets, type FleetDocumentAnalysisReport, type FleetReadingSource } from "./fleetDocumentAnalysisRules";
import {
  extractFleetVehicleDataFromText,
  hasCoreFleetVehicleData,
  mergeFleetVehicleData,
  resolveFocusedFleetField,
  type FleetExtractedVehicleData
} from "./fleetVehicleDocumentParsing";

type FleetDocumentOcrProgress = {
  progress: number;
  fileName: string;
};

function isPdf(file: File): boolean {
  return file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
}

async function imageFileDataUrl(file: File): Promise<string> {
  let image: Blob = file;
  if (/image\/hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name)) {
    const { default: convert } = await import("heic2any");
    const converted = await convert({ blob: file, toType: "image/jpeg", quality: 0.94 });
    image = Array.isArray(converted) ? converted[0] : converted;
  }
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === "string"
      ? resolve(reader.result)
      : reject(new Error("No se pudo preparar la imagen."));
    reader.onerror = () => reject(new Error("No se pudo leer la imagen."));
    reader.readAsDataURL(image);
  });
}

type FleetRenderedPage = { imageDataUrl: string; embeddedText: string; pageNumber: number; pageCount: number; textLines?: FleetEvidenceLine[] };
async function* renderPdfPages(file: File, startPage = 1): AsyncGenerator<FleetRenderedPage> {
  pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  const pdfDocument = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  try {
    for (let pageNumber = startPage; pageNumber <= pdfDocument.numPages; pageNumber++) {
      const page = await pdfDocument.getPage(pageNumber);
      const textContent = await page.getTextContent();
      const embeddedText = textContent.items
        .map((item) => "str" in item ? String(item.str) : "")
        .filter(Boolean)
        .join("\n");
      const baseViewport = page.getViewport({ scale: 1 });
      const scale = Math.min(2.5, 2300 / Math.max(baseViewport.width, baseViewport.height));
      const viewport = page.getViewport({ scale: Math.max(1.6, scale) });
      const textLines: FleetEvidenceLine[] = textContent.items.flatMap(item => {
        if (!("str" in item) || !item.str.trim()) return [];
        const position = pdfjs.Util.transform(viewport.transform, item.transform);
        const fontHeight = Math.hypot(position[2], position[3]);
        const x0 = Math.max(0, position[4]), y0 = Math.max(0, position[5] - fontHeight);
        const x1 = Math.min(viewport.width, x0 + Math.max(fontHeight, item.width * viewport.scale)), y1 = Math.min(viewport.height, position[5] + fontHeight * 0.25);
        return x1 > x0 && y1 > y0 ? [{ text: item.str, bbox: { x0, y0, x1, y1 }, confidence: 100 }] : [];
      });
      const canvas = window.document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      await page.render({ canvas, viewport }).promise;
      const imageDataUrl = canvas.toDataURL("image/png");
      canvas.width = 1;
      canvas.height = 1;
      yield { imageDataUrl, embeddedText, pageNumber, pageCount: pdfDocument.numPages, textLines };
      page.cleanup();
    }
  } finally {
    await pdfDocument.cleanup();
  }
}

async function renderFirstPdfPage(file: File): Promise<FleetRenderedPage> {
  const pages = renderPdfPages(file);
  try {
    const first = await pages.next();
    if (first.done) throw new Error("El PDF no contiene páginas.");
    return first.value;
  } finally { await pages.return(undefined); }
}

export type FleetDocumentAnalysisOptions = {
  ownerId?: string | null;
  vision?: boolean;
  onReport?: (report: FleetDocumentAnalysisReport) => void;
  review?: (report: FleetDocumentAnalysisReport) => Promise<FleetExtractedVehicleData>;
};

async function cropTransmissionRegion(imageDataUrl: string, legacyLayout: boolean): Promise<string> {
  const image = new Image();
  image.decoding = "async";
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error("No se pudo preparar la zona de transmisión del Registro Único."));
    image.src = imageDataUrl;
  });
  const region = legacyLayout ? [0.04, 0.405, 0.21, 0.03] : [0.14, 0.435, 0.25, 0.04];
  const cropX = Math.round(image.naturalWidth * region[0]);
  const cropY = Math.round(image.naturalHeight * region[1]);
  const cropWidth = Math.round(image.naturalWidth * region[2]);
  const cropHeight = Math.round(image.naturalHeight * region[3]);
  const scale = Math.min(3, 1800 / cropWidth);
  const canvas = window.document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(cropWidth * scale));
  canvas.height = Math.max(1, Math.round(cropHeight * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("No se pudo preparar la lectura de transmisión.");
  context.drawImage(
    image,
    cropX,
    cropY,
    cropWidth,
    cropHeight,
    0,
    0,
    canvas.width,
    canvas.height
  );
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  for (let offset = 0; offset < pixels.data.length; offset += 4) {
    const red = pixels.data[offset];
    const green = pixels.data[offset + 1];
    const blue = pixels.data[offset + 2];
    if (!legacyLayout) {
      // The current registration prints dark text over red/blue security ink.
      // Keep neutral dark strokes so that ink does not become OCR letters.
      const darkest = Math.min(red, green, blue);
      const lightest = Math.max(red, green, blue);
      const value = lightest < 165 && lightest - darkest < 50 ? 0 : 255;
      pixels.data[offset] = value;
      pixels.data[offset + 1] = value;
      pixels.data[offset + 2] = value;
    } else if (red > 120 && red > green + 18 && red > blue + 18) {
      pixels.data[offset] = 255;
      pixels.data[offset + 1] = 255;
      pixels.data[offset + 2] = 255;
    }
  }
  context.putImageData(pixels, 0, 0);
  const croppedDataUrl = canvas.toDataURL("image/png");
  canvas.width = 1;
  canvas.height = 1;
  return croppedDataUrl;
}

async function cropPanapassNumberCells(imageDataUrl: string): Promise<string[]> {
  const image = new Image();
  image.decoding = "async";
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error("No se pudo preparar la zona del número de Panapass."));
    image.src = imageDataUrl;
  });
  const startX = image.naturalWidth * 0.19;
  const cropY = Math.round(image.naturalHeight * 0.396);
  const cellWidth = image.naturalWidth * 0.0525;
  const cropHeight = Math.round(image.naturalHeight * 0.04);
  const marginX = image.naturalWidth * 0.001;
  const cellImages: string[] = [];
  for (let cellIndex = 0; cellIndex < 8; cellIndex += 1) {
    const cropX = Math.round(startX + (cellWidth * cellIndex) + marginX);
    const cropWidth = Math.round(cellWidth - (marginX * 2));
    const scale = Math.min(4, 420 / cropWidth);
    const canvas = window.document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(cropWidth * scale));
    canvas.height = Math.max(1, Math.round(cropHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No se pudo preparar la lectura del número de Panapass.");
    context.drawImage(image, cropX, cropY, cropWidth, cropHeight, 0, 0, canvas.width, canvas.height);

    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    const darkByRow = new Uint32Array(canvas.height);
    for (let y = 0; y < canvas.height; y += 1) {
      for (let x = 0; x < canvas.width; x += 1) {
        const offset = ((y * canvas.width) + x) * 4;
        const gray = Math.round(
          (pixels.data[offset] * 0.3) +
          (pixels.data[offset + 1] * 0.59) +
          (pixels.data[offset + 2] * 0.11)
        );
        const monochrome = gray < 170 ? 0 : 255;
        pixels.data[offset] = monochrome;
        pixels.data[offset + 1] = monochrome;
        pixels.data[offset + 2] = monochrome;
        if (monochrome === 0) darkByRow[y] += 1;
      }
    }
    darkByRow.forEach((count, row) => {
      if (count <= canvas.width * 0.55) return;
      for (let x = 0; x < canvas.width; x += 1) {
        const offset = ((row * canvas.width) + x) * 4;
        pixels.data[offset] = 255;
        pixels.data[offset + 1] = 255;
        pixels.data[offset + 2] = 255;
      }
    });
    context.putImageData(pixels, 0, 0);
    cellImages.push(canvas.toDataURL("image/png"));
    canvas.width = 1;
    canvas.height = 1;
  }
  return cellImages;
}

async function cropDocumentHeader(imageDataUrl: string, focused: boolean): Promise<string> {
  const image = new Image();
  image.src = imageDataUrl;
  await image.decode();
  const canvas = document.createElement("canvas");
  const [x, y, width, height] = focused ? [0.07, 0.055, 0.86, 0.09] : [0, 0, 1, 0.28];
  const scale = focused ? 2 : 1;
  canvas.width = Math.round(image.naturalWidth * width * scale);
  canvas.height = Math.round(image.naturalHeight * height * scale);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("No se pudo preparar la identificación del documento.");
  context.drawImage(image, image.naturalWidth * x, image.naturalHeight * y,
    image.naturalWidth * width, image.naturalHeight * height, 0, 0, canvas.width, canvas.height);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const [red, green, blue] = [pixels.data[i], pixels.data[i + 1], pixels.data[i + 2]];
    if (red > 120 && red > green + 18 && red > blue + 18) {
      pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = 255;
    }
  }
  context.putImageData(pixels, 0, 0);
  const result = canvas.toDataURL("image/png");
  canvas.width = canvas.height = 1;
  return result;
}

async function readFocusedEngineSerial(
  reader: Awaited<ReturnType<typeof tesseract.createWorker>>,
  imageDataUrl: string,
  page: tesseract.Page
): Promise<string | undefined> {
  const line = page.blocks?.flatMap(block => block.paragraphs.flatMap(paragraph => paragraph.lines))
    .find(line => extractFleetVehicleDataFromText(line.text).engine_serial);
  if (!line) return;
  const originalEngine = extractFleetVehicleDataFromText(line.text).engine_serial!;
  const originalConfidence = line.words.find(word => word.text.toUpperCase().replace(/[^A-Z0-9]/g, "").includes(originalEngine))?.confidence ?? line.confidence;
  const image = new Image();
  image.src = imageDataUrl;
  await image.decode();
  const x = Math.max(0, line.bbox.x0 - 8);
  const y = Math.max(0, line.bbox.y0 - 8);
  const width = Math.min(image.naturalWidth - x, line.bbox.x1 - x + 8);
  const height = Math.min(image.naturalHeight - y, line.bbox.y1 - y + 8);
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(width * 3);
  canvas.height = Math.ceil(height * 3);
  const context = canvas.getContext("2d");
  if (!context) return;
  context.drawImage(image, x, y, width, height, 0, 0, canvas.width, canvas.height);
  try {
    await reader.setParameters({ tessedit_pageseg_mode: tesseract.PSM.SINGLE_LINE });
    const focused = await reader.recognize(canvas);
    if (focused.data.confidence >= originalConfidence) {
      return extractFleetVehicleDataFromText(focused.data.text).engine_serial;
    }
  } finally {
    canvas.width = canvas.height = 1;
    await reader.setParameters({ tessedit_pageseg_mode: tesseract.PSM.SPARSE_TEXT });
  }
}

async function readFocusedFleetField(
  reader: Awaited<ReturnType<typeof tesseract.createWorker>>,
  imageDataUrl: string,
  field: "chassis_serial" | "transmission",
  page?: tesseract.Page
): Promise<string | undefined> {
  // A damaged label only locates the crop. Both enlarged readings must still
  // produce a valid labeled chassis, or an explicit transmission value.
  const line = field === "chassis_serial" ? page?.blocks
    ?.flatMap(block => block.paragraphs.flatMap(paragraph => paragraph.lines))
    .find(line => /\b[CG]HASIS\b/i.test(line.text)) : undefined;
  if (field === "chassis_serial" && !line) return;
  const image = new Image();
  image.src = imageDataUrl;
  await image.decode();
  // The registration value is above its caption; reading the whole cell also
  // includes the security pattern, borders and the neighboring speed count.
  const x = line ? Math.max(0, line.bbox.x0 - 8) : image.naturalWidth * 0.14;
  const y = line ? Math.max(0, line.bbox.y0 - 8) : image.naturalHeight * 0.427;
  const width = Math.min(image.naturalWidth - x, line ? line.bbox.x1 - x + 8 : image.naturalWidth * 0.145);
  const height = Math.min(image.naturalHeight - y, line ? line.bbox.y1 - y + 8 : image.naturalHeight * 0.025);
  if (width <= 0 || height <= 0) return;
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(width * 3);
  canvas.height = Math.ceil(height * 3);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return;
  const readings: { text: string; confidence: number }[] = [];
  try {
    await reader.setParameters({ tessedit_pageseg_mode: tesseract.PSM.SINGLE_LINE, tessedit_char_whitelist: "" });
    for (const enhanceContrast of [false, true]) {
      context.drawImage(image, x, y, width, height, 0, 0, canvas.width, canvas.height);
      if (enhanceContrast) {
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
        const gray = new Uint8Array(canvas.width * canvas.height), histogram = new Uint32Array(256);
        for (let i = 0; i < gray.length; i++) {
          const offset = i * 4;
          gray[i] = Math.round(pixels.data[offset] * 0.3 + pixels.data[offset + 1] * 0.59 + pixels.data[offset + 2] * 0.11);
          histogram[gray[i]]++;
        }
        const percentile = (share: number) => {
          let count = 0;
          for (let value = 0; value < 256; value++) { count += histogram[value]; if (count > gray.length * share) return value; }
          return 255;
        };
        const low = percentile(0.03), high = percentile(0.9);
        for (let i = 0; i < gray.length; i++) {
          const value = Math.max(0, Math.min(255, (gray[i] - low) * 255 / Math.max(1, high - low)));
          pixels.data[i * 4] = pixels.data[i * 4 + 1] = pixels.data[i * 4 + 2] = value;
        }
        context.putImageData(pixels, 0, 0);
      }
      const { data } = await reader.recognize(canvas);
      readings.push({ text: data.text, confidence: data.confidence });
    }
    return resolveFocusedFleetField(field, readings);
  } finally {
    canvas.width = canvas.height = 1;
    await reader.setParameters({ tessedit_pageseg_mode: tesseract.PSM.SPARSE_TEXT, tessedit_char_whitelist: "" });
  }
}

export async function analyzeFleetVehicleDocuments(
  files: File[],
  onProgress?: (status: FleetDocumentOcrProgress) => void,
  onDocumentIdentified?: (file: File, kind: FleetVehicleDocumentKind) => void,
  options: FleetDocumentAnalysisOptions = {}
): Promise<FleetExtractedVehicleData> {
  let extracted: FleetExtractedVehicleData = {};
  let worker: Awaited<ReturnType<typeof tesseract.createWorker>> | null = null;
  let activeBase = 0, activeShare = 0, activeName = "", reportedProgress = 0;
  const sources: FleetReadingSource[] = [];
  const visionPages: { source: FleetReadingSource; image: string; file: File }[] = [];
  const report = (progress: number) => {
    reportedProgress = Math.max(reportedProgress, Math.min(1, progress));
    onProgress?.({ progress: reportedProgress, fileName: activeName });
  };
  const getWorker = async () => {
    if (!worker) {
      worker = await tesseract.createWorker("eng", undefined, {
        logger: message => { if (typeof message.progress === "number") report(Math.min(0.99, activeBase + activeShare * message.progress * 0.9)); }
      });
      await worker.setParameters({ tessedit_pageseg_mode: tesseract.PSM.SPARSE_TEXT, preserve_interword_spaces: "1" });
    }
    return worker;
  };
  type PreparedDocument = FleetRenderedPage & { file: File; headerText: string; kind: FleetVehicleDocumentKind | null };
  const prepared: PreparedDocument[] = [];
  async function* pagesOf(document: PreparedDocument): AsyncGenerator<FleetRenderedPage> {
    yield document;
    if (isPdf(document.file) && document.pageCount > 1) yield* renderPdfPages(document.file, 2);
  }
  try {
    for (const [index, file] of files.entries()) {
      activeBase = index / files.length * 0.3;
      activeShare = 0.3 / files.length; activeName = file.name; report(activeBase);
      const document = isPdf(file) ? await renderFirstPdfPage(file)
        : { imageDataUrl: await imageFileDataUrl(file), embeddedText: "", pageNumber: 1, pageCount: 1 };
      let kind = classifyFleetVehicleDocumentContent(document.embeddedText), headerText = "";
      if (!kind) {
        for (const focused of [true, false]) {
          const recognition = await (await getWorker()).recognize(await cropDocumentHeader(document.imageDataUrl, focused));
          headerText += `\n${recognition.data.text}`;
          kind = classifyFleetVehicleDocumentContent(headerText);
          if (kind) break;
        }
      }
      if (kind) onDocumentIdentified?.(file, kind);
      prepared.push({ file, ...document, headerText, kind }); report(activeBase + activeShare);
    }
    const priority = { revisado: 0, registro: 1, panapass: 2, seguro: 3 };
    prepared.sort((a, b) => (a.kind ? priority[a.kind] : 4) - (b.kind ? priority[b.kind] : 4));
    const totalPages = prepared.reduce((sum, document) => sum + document.pageCount, 0);
    let completedPages = 0;
    for (const document of prepared) {
      for await (const page of pagesOf(document)) {
        activeBase = 0.3 + completedPages / totalPages * 0.6; activeShare = 0.6 / totalPages;
        activeName = `${document.file.name}${page.pageCount > 1 ? ` · página ${page.pageNumber}/${page.pageCount}` : ""}`; report(activeBase);
        const nativeData = extractFleetVehicleDataFromText(page.embeddedText);
        let documentData: FleetExtractedVehicleData = {}, bodyPage: tesseract.Page | undefined;
        let focusedChassis = false, focusedTransmission = false;
        if (!hasCoreFleetVehicleData(nativeData) || !document.kind) {
          const reader = await getWorker();
          const recognition = await reader.recognize(page.imageDataUrl, {}, { blocks: true }); bodyPage = recognition.data;
          const kind = classifyFleetVehicleDocumentContent(`${document.headerText}\n${page.embeddedText}\n${recognition.data.text}`);
          if (kind && !document.kind) {
            document.kind = kind;
            for (const previous of sources) if (previous.fileIndex === files.indexOf(document.file)) previous.kind = kind;
            onDocumentIdentified?.(document.file, kind);
          }
          documentData = extractFleetVehicleDataFromText(recognition.data.text);
          if ((document.kind === "revisado" || document.kind === "registro") && documentData.engine_serial) {
            const engine = await readFocusedEngineSerial(reader, page.imageDataUrl, recognition.data);
            if (engine) documentData.engine_serial = engine;
          }
          if ((document.kind === "revisado" || document.kind === "registro") && !documentData.chassis_serial && !nativeData.chassis_serial) {
            const chassis = await readFocusedFleetField(reader, page.imageDataUrl, "chassis_serial", recognition.data);
            if (chassis) { documentData.chassis_serial = chassis; focusedChassis = true; }
          }
        }
        const pageData = mergeFleetVehicleData(nativeData, documentData);
        if (document.kind === "registro" && page.pageNumber === 1 && !pageData.transmission) {
          const reader = await getWorker();
          try {
            for (const legacyLayout of [false, true]) {
              await reader.setParameters({ tessedit_pageseg_mode: legacyLayout ? tesseract.PSM.SINGLE_LINE : tesseract.PSM.SPARSE_TEXT, preserve_interword_spaces: "1", tessedit_char_whitelist: "" });
              const recognition = await reader.recognize(await cropTransmissionRegion(page.imageDataUrl, legacyLayout));
              const transmission = extractFleetVehicleDataFromText(recognition.data.text).transmission;
              if (transmission) { documentData.transmission = transmission; focusedTransmission = true; break; }
            }
          } finally { await reader.setParameters({ tessedit_pageseg_mode: tesseract.PSM.SPARSE_TEXT, tessedit_char_whitelist: "" }); }
          if (!documentData.transmission) {
            const transmission = await readFocusedFleetField(reader, page.imageDataUrl, "transmission");
            if (transmission) { documentData.transmission = transmission; focusedTransmission = true; }
          }
        }
        if (document.kind === "panapass" && !pageData.panapass_number && bodyPage) {
          try {
            const number = await readPanapassHandwriting(page.imageDataUrl, bodyPage);
            if (number) documentData.panapass_number = number;
          } catch (error) { console.warn("No se pudo completar la lectura manuscrita de Panapass.", error); }
        }
        if (document.kind === "panapass" && page.pageNumber === 1 && !pageData.panapass_number && !documentData.panapass_number) {
          const reader = await getWorker(), digits: string[] = []; let reliable = true;
          try {
            for (const [index, cell] of (await cropPanapassNumberCells(page.imageDataUrl)).entries()) {
              await reader.setParameters({ tessedit_pageseg_mode: index < 2 ? tesseract.PSM.SINGLE_WORD : tesseract.PSM.SINGLE_CHAR, tessedit_char_whitelist: "0123456789" });
              const recognition = await reader.recognize(cell), value = recognition.data.text.replace(/\D/g, "");
              if (!value || recognition.data.confidence < 60) reliable = false;
              digits.push(value);
            }
            if (reliable) documentData = mergeFleetVehicleData(documentData, extractFleetVehicleDataFromText(digits.join("")));
          } finally { await reader.setParameters({ tessedit_pageseg_mode: tesseract.PSM.SPARSE_TEXT, tessedit_char_whitelist: "" }); }
        }
        const combined = mergeFleetVehicleData(nativeData, documentData);
        const evidence = await buildFleetPageEvidence(page.imageDataUrl, combined, document.kind, bodyPage, page.textLines);
        if (focusedChassis) evidence.confidence.chassis_serial = 80;
        if (focusedTransmission) evidence.confidence.transmission = 80;
        const common = { fileIndex: files.indexOf(document.file), fileName: document.file.name, pageNumber: page.pageNumber, kind: document.kind, evidence: evidence.evidence, preview: evidence.preview };
        if (Object.keys(nativeData).length) sources.push({ ...common, method: "pdf", data: nativeData });
        const source: FleetReadingSource = { ...common, method: "ocr", data: documentData, confidence: evidence.confidence };
        sources.push(source); visionPages.push({ source, image: evidence.visionImage, file: document.file });
        extracted = mergeFleetVehicleData(extracted, combined);
        completedPages++; report(activeBase + activeShare);
      }
      // Retain compact previews and field crops, not every full-resolution PDF page.
      document.imageDataUrl = "";
    }
    let reconciled = reconcileFleetReadings(sources);
    let vision: FleetDocumentAnalysisReport["vision"] = "not-needed";
    const targetsExist = visionPages.some(page => !page.source.kind || fleetVisionTargets(page.source.kind, reconciled).length);
    if (targetsExist && options.vision !== false) {
      const available = options.ownerId ? await fleetDocumentVisionAvailable(options.ownerId) : false;
      if (!available) vision = "unavailable";
      else {
        let requests = 0;
        for (const page of visionPages) {
          const fields = fleetVisionTargets(page.source.kind, reconciled);
          if (!fields.length && page.source.kind) continue;
          if (requests >= 6) { vision = "limited"; break; }
          requests++; activeName = `${page.source.fileName} · segunda lectura · página ${page.source.pageNumber}`;
          activeBase = 0.9; activeShare = 0; report(0.9 + requests / 6 * 0.09);
          try {
            const crops = fields.flatMap(field => {
              const image = page.source.evidence?.[field];
              return image && image !== page.source.preview ? [{ field, imageDataUrl: image }] : [];
            }).slice(0, 3);
            const result = await readFleetDocumentVision(options.ownerId!, page.image, fields.length ? fields : ["plate", "engine_serial", "chassis_serial"], crops);
            if (!result) { vision = "failed"; break; }
            vision = "used";
            if (!page.source.kind && result.kind) {
              for (const source of sources) if (source.fileIndex === page.source.fileIndex) source.kind = result.kind;
              onDocumentIdentified?.(page.file, result.kind);
            }
            const data: FleetExtractedVehicleData = {}, images = { ...page.source.evidence };
            for (const [field, reading] of Object.entries(result.fields)) {
              if (!reading?.value) continue;
              const key = field as keyof FleetExtractedVehicleData; data[key] = reading.value;
              if (reading.box && (!images[key] || images[key] === page.source.preview)) images[key] = await cropFleetVisionEvidence(page.image, reading.box);
            }
            sources.push({ ...page.source, method: "vision", data, evidence: images, confidence: undefined });
            reconciled = reconcileFleetReadings(sources);
          } catch { vision = "failed"; break; }
        }
      }
    }
    const finalReport: FleetDocumentAnalysisReport = { ...reconciled, sources, pagesRead: completedPages, vision };
    options.onReport?.(finalReport);
    if (finalReport.issues.length && options.review) {
      finalReport.data = await options.review(finalReport);
      finalReport.reviewedFields = finalReport.issues.map(issue => issue.field);
      options.onReport?.({ ...finalReport });
    }
    report(1);
    return finalReport.data;
  } finally {
    const activeWorker = worker as Awaited<ReturnType<typeof tesseract.createWorker>> | null;
    await activeWorker?.terminate();
  }
}
