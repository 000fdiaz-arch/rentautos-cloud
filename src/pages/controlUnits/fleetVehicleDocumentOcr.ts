import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
// Load the readers with the form so a deployment during data entry cannot
// leave an open form requesting an obsolete lazy chunk after selecting files.
import * as pdfjs from "pdfjs-dist";
import * as tesseract from "tesseract.js";
import { acquireFleetDocumentWorker } from "./fleetDocumentWorker";
import { loadFleetDocumentImage } from "./fleetDocumentImage";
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

export type FleetDocumentOcrProgress = {
  // Progress belongs to the named operation, not an estimated time remaining.
  // Network calls, rendering and human review have no measurable fraction.
  progress: number | null;
  fileName: string;
  label: string;
};
type Recognize = (image: tesseract.ImageLike, label: string, blocks?: boolean) => Promise<tesseract.RecognizeResult>;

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
async function* renderPdfPages(file: File): AsyncGenerator<FleetRenderedPage> {
  pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  try {
    const pdfDocument = await loadingTask.promise;
    for (let pageNumber = 1; pageNumber <= pdfDocument.numPages; pageNumber++) {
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
    await loadingTask.destroy();
  }
}

export type FleetDocumentAnalysisOptions = {
  ownerId?: string | null;
  vision?: boolean;
  onReport?: (report: FleetDocumentAnalysisReport) => void;
  review?: (report: FleetDocumentAnalysisReport) => Promise<FleetExtractedVehicleData>;
};

async function cropTransmissionRegion(image: HTMLImageElement, legacyLayout: boolean): Promise<string> {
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

async function cropPanapassNumberCells(image: HTMLImageElement): Promise<string[]> {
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

async function cropDocumentHeader(image: HTMLImageElement, focused: boolean): Promise<string> {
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
  image: HTMLImageElement,
  page: tesseract.Page,
  recognize: Recognize
): Promise<string | undefined> {
  const line = page.blocks?.flatMap(block => block.paragraphs.flatMap(paragraph => paragraph.lines))
    .find(line => extractFleetVehicleDataFromText(line.text).engine_serial);
  if (!line) return;
  const originalEngine = extractFleetVehicleDataFromText(line.text).engine_serial!;
  const originalConfidence = line.words.find(word => word.text.toUpperCase().replace(/[^A-Z0-9]/g, "").includes(originalEngine))?.confidence ?? line.confidence;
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
    const focused = await recognize(canvas, "Verificando serial de motor");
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
  image: HTMLImageElement,
  field: "chassis_serial" | "transmission",
  recognize: Recognize,
  page?: tesseract.Page
): Promise<string | undefined> {
  // A damaged label only locates the crop. Both enlarged readings must still
  // produce a valid labeled chassis, or an explicit transmission value.
  const line = field === "chassis_serial" ? page?.blocks
    ?.flatMap(block => block.paragraphs.flatMap(paragraph => paragraph.lines))
    .find(line => /\b[CG]HASIS\b/i.test(line.text)) : undefined;
  if (field === "chassis_serial" && !line) return;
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
      const { data } = await recognize(canvas, `Verificando ${field === "chassis_serial" ? "chasis" : "transmisión"} · lectura ${enhanceContrast ? 2 : 1}/2`);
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
  let lease: Awaited<ReturnType<typeof acquireFleetDocumentWorker>> | undefined;
  let activeName = "", activeLabel = "Preparando documentos", recognizing = false;
  const sources: FleetReadingSource[] = [];
  const visionPages: { source: FleetReadingSource; image: string; file: File }[] = [];
  const report = (label: string, progress: number | null = null) => {
    activeLabel = label;
    onProgress?.({ progress, fileName: activeName, label });
  };
  const getWorker = async () => {
    if (!lease) {
      report("Preparando lector de texto");
      lease = await acquireFleetDocumentWorker(message => {
        if (recognizing && message.status === "recognizing text" && Number.isFinite(message.progress)) {
          report(activeLabel, Math.max(0, Math.min(1, message.progress)));
        }
      });
    }
    return lease.worker;
  };
  const recognize: Recognize = async (image, label, blocks = false) => {
    const reader = await getWorker();
    report(label, 0);
    recognizing = true;
    try {
      const result = await reader.recognize(image, {}, { blocks });
      report(label, 1);
      return result;
    } finally { recognizing = false; }
  };
  type PreparedDocument = FleetRenderedPage & {
    file: File; headerText: string; kind: FleetVehicleDocumentKind | null;
    bodyPage?: tesseract.Page; image?: HTMLImageElement; pages?: AsyncGenerator<FleetRenderedPage>;
  };
  const prepared: PreparedDocument[] = [];
  const openPdfs = new Set<AsyncGenerator<FleetRenderedPage>>();
  async function* pagesOf(document: PreparedDocument): AsyncGenerator<FleetRenderedPage> {
    yield document;
    if (document.pages) {
      report("Preparando siguiente página");
      for await (const page of document.pages) { yield page; report("Preparando siguiente página"); }
    }
  }
  try {
    for (const [index, file] of files.entries()) {
      activeName = `${file.name} · documento ${index + 1}/${files.length}`;
      report("Preparando documento");
      const pages = isPdf(file) ? renderPdfPages(file) : undefined;
      if (pages) openPdfs.add(pages);
      const first = pages ? await pages.next() : undefined;
      if (first?.done) throw new Error("El PDF no contiene páginas.");
      const document = first ? first.value as FleetRenderedPage
        : { imageDataUrl: await imageFileDataUrl(file), embeddedText: "", pageNumber: 1, pageCount: 1 };
      let kind = classifyFleetVehicleDocumentContent(document.embeddedText), headerText = "";
      let bodyPage: tesseract.Page | undefined, image: HTMLImageElement | undefined;
      if (!kind) {
        // Read the original page once. Its header lines can identify the file
        // without an additional OCR job; keep all blocks for data and evidence.
        bodyPage = (await recognize(document.imageDataUrl, "Leyendo texto de la página", true)).data;
        report("Identificando encabezado del documento");
        image = await loadFleetDocumentImage(document.imageDataUrl);
        const { naturalWidth: width, naturalHeight: height } = image;
        headerText = bodyPage.blocks?.flatMap(block => block.paragraphs.flatMap(paragraph => paragraph.lines))
          .filter(line => line.confidence >= 75 && line.bbox.x0 >= width * 0.07 && line.bbox.x1 <= width * 0.93 &&
            line.bbox.y0 >= height * 0.055 && line.bbox.y1 <= height * 0.145)
          .map(line => line.text).join("\n") ?? "";
        kind = classifyFleetVehicleDocumentContent(headerText);
        if (!kind) {
          // Preserve both enhanced-header fallbacks for faint/security ink.
          for (const focused of [true, false]) {
            report("Preparando lectura del encabezado");
            const recognition = await recognize(await cropDocumentHeader(image, focused), "Identificando tipo de documento");
            headerText += `\n${recognition.data.text}`;
            kind = classifyFleetVehicleDocumentContent(headerText);
            if (kind) break;
          }
        }
        kind ??= classifyFleetVehicleDocumentContent(`${headerText}\n${document.embeddedText}\n${bodyPage.text}`);
      }
      if (kind) onDocumentIdentified?.(file, kind);
      prepared.push({ file, ...document, headerText, kind, bodyPage, image, pages });
    }
    const priority = { revisado: 0, registro: 1, panapass: 2, seguro: 3 };
    prepared.sort((a, b) => (a.kind ? priority[a.kind] : 4) - (b.kind ? priority[b.kind] : 4));
    const totalPages = prepared.reduce((sum, document) => sum + document.pageCount, 0);
    let completedPages = 0;
    for (const document of prepared) {
      for await (const page of pagesOf(document)) {
        activeName = `${document.file.name} · página ${page.pageNumber}/${page.pageCount} · ${completedPages}/${totalPages} páginas verificadas`;
        report("Leyendo datos del vehículo");
        const image = page === document && document.image ? document.image : await loadFleetDocumentImage(page.imageDataUrl);
        const nativeData = extractFleetVehicleDataFromText(page.embeddedText);
        let documentData: FleetExtractedVehicleData = {}, bodyPage: tesseract.Page | undefined;
        let focusedChassis = false, focusedTransmission = false;
        if (!hasCoreFleetVehicleData(nativeData) || !document.kind) {
          const reader = await getWorker();
          bodyPage = page === document ? document.bodyPage : undefined;
          bodyPage ??= (await recognize(page.imageDataUrl, "Leyendo texto de la página", true)).data;
          const kind = classifyFleetVehicleDocumentContent(`${document.headerText}\n${page.embeddedText}\n${bodyPage.text}`);
          if (kind && !document.kind) {
            document.kind = kind;
            for (const previous of sources) if (previous.fileIndex === files.indexOf(document.file)) previous.kind = kind;
            onDocumentIdentified?.(document.file, kind);
          }
          documentData = extractFleetVehicleDataFromText(bodyPage.text);
          if ((document.kind === "revisado" || document.kind === "registro") && documentData.engine_serial) {
            report("Preparando verificación de motor");
            const engine = await readFocusedEngineSerial(reader, image, bodyPage, recognize);
            if (engine) documentData.engine_serial = engine;
          }
          if ((document.kind === "revisado" || document.kind === "registro") && !documentData.chassis_serial && !nativeData.chassis_serial) {
            report("Preparando verificación de chasis");
            const chassis = await readFocusedFleetField(reader, image, "chassis_serial", recognize, bodyPage);
            if (chassis) { documentData.chassis_serial = chassis; focusedChassis = true; }
          }
        }
        const pageData = mergeFleetVehicleData(nativeData, documentData);
        if (document.kind === "registro" && page.pageNumber === 1 && !pageData.transmission) {
          const reader = await getWorker();
          try {
            for (const legacyLayout of [false, true]) {
              report("Preparando verificación de transmisión");
              await reader.setParameters({ tessedit_pageseg_mode: legacyLayout ? tesseract.PSM.SINGLE_LINE : tesseract.PSM.SPARSE_TEXT, preserve_interword_spaces: "1", tessedit_char_whitelist: "" });
              const recognition = await recognize(await cropTransmissionRegion(image, legacyLayout), `Verificando transmisión · formato ${legacyLayout ? 2 : 1}/2`);
              const transmission = extractFleetVehicleDataFromText(recognition.data.text).transmission;
              if (transmission) { documentData.transmission = transmission; focusedTransmission = true; break; }
            }
          } finally { await reader.setParameters({ tessedit_pageseg_mode: tesseract.PSM.SPARSE_TEXT, tessedit_char_whitelist: "" }); }
          if (!documentData.transmission) {
            report("Preparando lectura ampliada de transmisión");
            const transmission = await readFocusedFleetField(reader, image, "transmission", recognize);
            if (transmission) { documentData.transmission = transmission; focusedTransmission = true; }
          }
        }
        if (document.kind === "panapass" && !pageData.panapass_number && bodyPage) {
          try {
            report("Verificando número manuscrito de Panapass");
            const number = await readPanapassHandwriting(image, bodyPage);
            if (number) documentData.panapass_number = number;
          } catch (error) { console.warn("No se pudo completar la lectura manuscrita de Panapass.", error); }
        }
        if (document.kind === "panapass" && page.pageNumber === 1 && !pageData.panapass_number && !documentData.panapass_number) {
          report("Preparando casillas de Panapass");
          const reader = await getWorker(), digits: string[] = []; let reliable = true;
          try {
            for (const [index, cell] of (await cropPanapassNumberCells(image)).entries()) {
              await reader.setParameters({ tessedit_pageseg_mode: index < 2 ? tesseract.PSM.SINGLE_WORD : tesseract.PSM.SINGLE_CHAR, tessedit_char_whitelist: "0123456789" });
              const recognition = await recognize(cell, `Verificando Panapass · casilla ${index + 1}/8`), value = recognition.data.text.replace(/\D/g, "");
              if (!value || recognition.data.confidence < 60) reliable = false;
              digits.push(value);
            }
            if (reliable) documentData = mergeFleetVehicleData(documentData, extractFleetVehicleDataFromText(digits.join("")));
          } finally { await reader.setParameters({ tessedit_pageseg_mode: tesseract.PSM.SPARSE_TEXT, tessedit_char_whitelist: "" }); }
        }
        const combined = mergeFleetVehicleData(nativeData, documentData);
        report("Preparando comprobación de campos");
        const evidence = await buildFleetPageEvidence(image, combined, document.kind, bodyPage, page.textLines);
        if (focusedChassis) evidence.confidence.chassis_serial = 80;
        if (focusedTransmission) evidence.confidence.transmission = 80;
        const common = { fileIndex: files.indexOf(document.file), fileName: document.file.name, pageNumber: page.pageNumber, kind: document.kind, evidence: evidence.evidence, preview: evidence.preview };
        if (Object.keys(nativeData).length) sources.push({ ...common, method: "pdf", data: nativeData });
        const source: FleetReadingSource = { ...common, method: "ocr", data: documentData, confidence: evidence.confidence };
        sources.push(source); visionPages.push({ source, image: evidence.visionImage, file: document.file });
        completedPages++;
        activeName = `${document.file.name} · ${completedPages}/${totalPages} páginas verificadas`;
      }
      // Retain compact previews and field crops, not every full-resolution PDF page.
      document.imageDataUrl = "";
      document.image = undefined;
      document.bodyPage = undefined;
    }
    // OCR is finished. Do not hold a reader while awaiting the network or a
    // person's review; another form can reuse it without sharing mutable state.
    const completedLease = lease;
    lease = undefined;
    await completedLease?.release(true);
    report("Comparando datos entre documentos");
    let reconciled = reconcileFleetReadings(sources);
    let vision: FleetDocumentAnalysisReport["vision"] = "not-needed";
    const targetsExist = visionPages.some(page => !page.source.kind || fleetVisionTargets(page.source.kind, reconciled).length);
    if (targetsExist && options.vision !== false) {
      report("Consultando disponibilidad de segunda lectura");
      const available = options.ownerId ? await fleetDocumentVisionAvailable(options.ownerId) : false;
      if (!available) vision = "unavailable";
      else {
        let requests = 0;
        for (const page of visionPages) {
          const fields = fleetVisionTargets(page.source.kind, reconciled);
          if (!fields.length && page.source.kind) continue;
          if (requests >= 6) { vision = "limited"; break; }
          requests++; activeName = `${page.source.fileName} · segunda lectura · página ${page.source.pageNumber}`;
          report(`Segunda lectura · consulta ${requests}`);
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
      report("Esperando revisión de los datos detectados");
      finalReport.data = await options.review(finalReport);
      finalReport.reviewedFields = finalReport.issues.map(issue => issue.field);
      options.onReport?.({ ...finalReport });
    }
    report("Lectura completada", 1);
    return finalReport.data;
  } finally {
    try {
      await Promise.allSettled([...openPdfs].map(pages => pages.return(undefined)));
    } finally { await lease?.release(false); }
  }
}
