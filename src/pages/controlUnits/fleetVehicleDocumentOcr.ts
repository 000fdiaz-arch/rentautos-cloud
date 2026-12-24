import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
// Load the readers with the form so a deployment during data entry cannot
// leave an open form requesting an obsolete lazy chunk after selecting files.
import * as pdfjs from "pdfjs-dist";
import * as tesseract from "tesseract.js";
import { classifyFleetVehicleDocumentContent, type FleetVehicleDocumentKind } from "./fleetVehicleDocumentClassification";
import { readPanapassHandwriting } from "./fleetPanapassHandwriting";
import {
  extractFleetVehicleDataFromText,
  hasCoreFleetVehicleData,
  mergeFleetVehicleData,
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
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === "string"
      ? resolve(reader.result)
      : reject(new Error("No se pudo preparar la imagen."));
    reader.onerror = () => reject(new Error("No se pudo leer la imagen."));
    reader.readAsDataURL(file);
  });
}

async function renderFirstPdfPage(file: File): Promise<{ imageDataUrl: string; embeddedText: string }> {
  pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  const pdfDocument = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  try {
    const page = await pdfDocument.getPage(1);
    const textContent = await page.getTextContent();
    const embeddedText = textContent.items
      .map((item) => "str" in item ? String(item.str) : "")
      .filter(Boolean)
      .join("\n");
    const baseViewport = page.getViewport({ scale: 1 });
    const scale = Math.min(2.5, 2300 / Math.max(baseViewport.width, baseViewport.height));
    const viewport = page.getViewport({ scale: Math.max(1.6, scale) });
    const canvas = window.document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await page.render({ canvas, viewport }).promise;
    const imageDataUrl = canvas.toDataURL("image/png");
    canvas.width = 1;
    canvas.height = 1;
    return { imageDataUrl, embeddedText };
  } finally {
    await pdfDocument.cleanup();
  }
}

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

export async function analyzeFleetVehicleDocuments(
  files: File[],
  onProgress?: (status: FleetDocumentOcrProgress) => void,
  onDocumentIdentified?: (file: File, kind: FleetVehicleDocumentKind) => void
): Promise<FleetExtractedVehicleData> {
  let extracted: FleetExtractedVehicleData = {};
  let worker: Awaited<ReturnType<typeof tesseract.createWorker>> | null = null;
  let activeBase = 0;
  let activeShare = 0;
  let activeName = "";
  let reportedProgress = 0;
  const report = (progress: number) => {
    reportedProgress = Math.max(reportedProgress, Math.min(1, progress));
    onProgress?.({ progress: reportedProgress, fileName: activeName });
  };
  const getWorker = async () => {
    if (!worker) {
      worker = await tesseract.createWorker("eng", undefined, {
        logger: message => {
          if (typeof message.progress === "number") report(Math.min(0.99, activeBase + activeShare * message.progress * 0.9));
        }
      });
      await worker.setParameters({ tessedit_pageseg_mode: tesseract.PSM.SPARSE_TEXT, preserve_interword_spaces: "1" });
    }
    return worker;
  };
  type PreparedDocument = { file: File; imageDataUrl: string; embeddedText: string; headerText: string; kind: FleetVehicleDocumentKind | null };
  const prepared: PreparedDocument[] = [];
  try {
    // Identify every header before reading the bodies. A mislabeled registration
    // must not be skipped, or read before the clearer inspection certificate.
    for (const [index, file] of files.entries()) {
      activeBase = index / files.length * 0.3;
      activeShare = 0.3 / files.length;
      activeName = file.name;
      report(activeBase);
      const document = isPdf(file) ? await renderFirstPdfPage(file)
        : { imageDataUrl: await imageFileDataUrl(file), embeddedText: "" };
      let kind = classifyFleetVehicleDocumentContent(document.embeddedText);
      let headerText = "";
      if (!kind) {
        for (const focused of [true, false]) {
          const recognition = await (await getWorker()).recognize(await cropDocumentHeader(document.imageDataUrl, focused));
          headerText += `\n${recognition.data.text}`;
          kind = classifyFleetVehicleDocumentContent(headerText);
          if (kind) break;
        }
      }
      if (kind) onDocumentIdentified?.(file, kind);
      prepared.push({ file, ...document, headerText, kind });
      report(activeBase + activeShare);
    }
    const priority = { revisado: 0, registro: 1, panapass: 2, seguro: 3 };
    prepared.sort((a, b) => (a.kind ? priority[a.kind] : 4) - (b.kind ? priority[b.kind] : 4));
    for (const [index, document] of prepared.entries()) {
      activeBase = 0.3 + index / prepared.length * 0.7;
      activeShare = 0.7 / prepared.length;
      activeName = document.file.name;
      report(activeBase);
      extracted = mergeFleetVehicleData(extracted, extractFleetVehicleDataFromText(document.embeddedText));
      const needsBody = !hasCoreFleetVehicleData(extracted) || !document.kind ||
        (document.kind === "panapass" && !extracted.panapass_number);
      let bodyPage: tesseract.Page | undefined;
      if (needsBody) {
        const reader = await getWorker();
        const recognition = await reader.recognize(document.imageDataUrl, {}, { blocks: true });
        bodyPage = recognition.data;
        const kind = classifyFleetVehicleDocumentContent(`${document.headerText}\n${document.embeddedText}\n${recognition.data.text}`);
        if (kind && kind !== document.kind) {
          document.kind = kind;
          onDocumentIdentified?.(document.file, kind);
        }
        const documentData = extractFleetVehicleDataFromText(recognition.data.text);
        if ((document.kind === "revisado" || document.kind === "registro") && documentData.engine_serial) {
          // Re-read the detected engine line at higher scale to resolve ambiguous glyphs.
          const focusedEngine = await readFocusedEngineSerial(reader, document.imageDataUrl, recognition.data);
          if (focusedEngine) documentData.engine_serial = focusedEngine;
        }
        extracted = mergeFleetVehicleData(extracted, documentData);
      }
      if (document.kind === "registro" && !extracted.transmission) {
        const reader = await getWorker();
        for (const legacyLayout of [false, true]) {
          await reader.setParameters({
            tessedit_pageseg_mode: legacyLayout ? tesseract.PSM.SINGLE_LINE : tesseract.PSM.SPARSE_TEXT,
            preserve_interword_spaces: "1", tessedit_char_whitelist: ""
          });
          const recognition = await reader.recognize(await cropTransmissionRegion(document.imageDataUrl, legacyLayout));
          const transmission = extractFleetVehicleDataFromText(recognition.data.text).transmission;
          if (transmission) { extracted = { ...extracted, transmission }; break; }
        }
        await reader.setParameters({ tessedit_pageseg_mode: tesseract.PSM.SPARSE_TEXT, tessedit_char_whitelist: "" });
      }
      if (document.kind === "panapass" && !extracted.panapass_number) {
        if (bodyPage) {
          try {
            const handwritten = await readPanapassHandwriting(document.imageDataUrl, bodyPage);
            if (handwritten) extracted = { ...extracted, panapass_number: handwritten };
          } catch (error) { console.warn("No se pudo completar la lectura del número manuscrito de Panapass.", error); }
        }
      }
      if (document.kind === "panapass" && !extracted.panapass_number) {
        const reader = await getWorker();
        const cells = await cropPanapassNumberCells(document.imageDataUrl);
        const digits: string[] = [];
        let reliable = true;
        for (const [index, cell] of cells.entries()) {
          await reader.setParameters({
            tessedit_pageseg_mode: index < 2 ? tesseract.PSM.SINGLE_WORD : tesseract.PSM.SINGLE_CHAR,
            tessedit_char_whitelist: "0123456789"
          });
          const recognition = await reader.recognize(cell);
          const value = recognition.data.text.replace(/\D/g, "");
          if (!value || recognition.data.confidence < 60) reliable = false;
          digits.push(value);
        }
        if (reliable) extracted = mergeFleetVehicleData(extracted, extractFleetVehicleDataFromText(digits.join("")));
        await reader.setParameters({ tessedit_pageseg_mode: tesseract.PSM.SPARSE_TEXT, tessedit_char_whitelist: "" });
      }
      report(activeBase + activeShare);
    }
    report(1);
    return extracted;
  } finally {
    const activeWorker = worker as Awaited<ReturnType<typeof tesseract.createWorker>> | null;
    await activeWorker?.terminate();
  }
}
