import { useEffect, useRef, useState, type ReactNode } from "react";
import { analyzeFleetVehicleDocuments } from "./fleetVehicleDocumentOcr";
import type { FleetExtractedVehicleData } from "./fleetVehicleDocumentParsing";
import "./FleetDocumentIntake.css";
import { validateFleetDocument, type FleetDocumentDrafts } from "../../cloud/fleetDocuments";
import { FleetDocumentPreview } from "./FleetDocumentPreview";
import { detectFleetUnitFromFileNames } from "./fleetVehicleFileNames";
import { UNIT_GROUP_MAX } from "./controlUnitsRules";
import type { FleetVehicleDocumentKind } from "./fleetVehicleDocumentClassification";

type DocumentKey = FleetVehicleDocumentKind;

type UploadedDocument = {
  fileName: string;
  file?: File;
  note?: string;
};

function documentFileId(file: File): string {
  return `${file.name}:${file.size}:${file.lastModified}`;
}

type AnalysisResult = {
  fileCount: number;
  identifiedCount: number;
  detectedFieldCount: number;
  progress: number;
  status: "reading" | "complete" | "error";
  currentFile?: string;
  message?: string;
};

export type { FleetExtractedVehicleData } from "./fleetVehicleDocumentParsing";

const DOCUMENTS: Array<{ key: DocumentKey; icon: string; title: string; description: string }> = [
  { key: "registro", icon: "R", title: "Registro Único", description: "Datos técnicos y propiedad del vehículo" },
  { key: "revisado", icon: "✓", title: "Revisado", description: "Inspección y próxima fecha de renovación" },
  { key: "seguro", icon: "S", title: "Seguro", description: "Póliza, vigencia y aseguradora" },
  { key: "panapass", icon: "P", title: "Panapass", description: "Cuenta y número de sticker" }
];

const EXAMPLE_VEHICLE_DATA: FleetExtractedVehicleData = {
  brand_model: "HYUNDAI SANTA FE",
  year: "2020",
  plate: "DC5113",
  engine_serial: "G4KEKD049968",
  chassis_serial: "KMHS281EBLU203445",
  color: "ROJO",
  transmission: "Automático"
};

type Props = {
  error?: string;
  saveError?: string;
  saving: boolean;
  vehicleFields: ReactNode;
  onDetectedData: (data: FleetExtractedVehicleData) => boolean | void;
  onAnalysisComplete?: () => void;
  onDetectedUnitId?: (unitId: string) => boolean;
  onCancel: () => void;
  onSave: () => void;
  onDocumentsChange?: (documents: FleetDocumentDrafts) => void;
};

export function FleetDocumentIntake({ error, saveError, saving, vehicleFields, onDetectedData, onDetectedUnitId, onCancel, onSave, onDocumentsChange, onAnalysisComplete }: Props) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const saveErrorRef = useRef<HTMLParagraphElement>(null);
  const targetKey = useRef<DocumentKey | null>(null);
  const [preview, setPreview] = useState<File | null>(null);
  const [fileError, setFileError] = useState("");
  const [unitNameNotice, setUnitNameNotice] = useState<{ message: string; warning: boolean } | null>(null);
  const [uploadedDocuments, setUploadedDocuments] = useState<Partial<Record<DocumentKey, UploadedDocument>>>({});
  const [unidentifiedFiles, setUnidentifiedFiles] = useState<File[]>([]);
  const analysisVersion = useRef(0);
  const [analysisResult, setAnalysisResult] = useState<AnalysisResult | null>(null);
  const completedCount = Object.keys(uploadedDocuments).length;
  const hasContentClassification = Object.values(uploadedDocuments).some((document) => document?.note === "Identificado por el contenido");
  const attachedUnitConflict = detectFleetUnitFromFileNames(Object.values(uploadedDocuments).flatMap(doc => doc ? [doc.fileName] : []), UNIT_GROUP_MAX).conflictingUnitIds;
  const isAnalyzing = analysisResult?.status === "reading";

  useEffect(() => {
    if (saveError) saveErrorRef.current?.focus();
  }, [saveError]);

  useEffect(() => () => { analysisVersion.current += 1; }, []);

  function publishDocuments(documents: Partial<Record<DocumentKey, UploadedDocument>>) {
    setUploadedDocuments({ ...documents });
    onDocumentsChange?.(Object.fromEntries(Object.entries(documents).flatMap(([key, doc]) => doc?.file ? [[key, doc.file]] : [])));
  }

  function placeDocument(documents: Partial<Record<DocumentKey, UploadedDocument>>, file: File, key: DocumentKey, note: string) {
    for (const existingKey of Object.keys(documents) as DocumentKey[]) {
      const existingFile = documents[existingKey]?.file;
      if (existingFile && documentFileId(existingFile) === documentFileId(file)) delete documents[existingKey];
    }
    documents[key] = { fileName: file.name, file, note };
  }

  function assignDocument(file: File, key: DocumentKey) {
    const next = { ...uploadedDocuments };
    placeDocument(next, file, key, "Asignado manualmente");
    publishDocuments(next);
    setUnidentifiedFiles(current => current.filter(item => documentFileId(item) !== documentFileId(file)));
  }

  async function handleFiles(files: FileList | null) {
    const selectedFiles = Array.from(files ?? []);
    if (!selectedFiles.length) return;
    const requestedKey = targetKey.current;
    targetKey.current = null;
    try { selectedFiles.forEach(validateFleetDocument); }
    catch (error) { setFileError(error instanceof Error ? error.message : "Archivo no válido."); return; }
    setFileError("");
    setUnitNameNotice(null);
    const detectedUnit = detectFleetUnitFromFileNames(selectedFiles.map(file => file.name), UNIT_GROUP_MAX);
    if (detectedUnit.conflictingUnitIds.length) {
      setUnitNameNotice({ message: `Los archivos indican distintas unidades: ${detectedUnit.conflictingUnitIds.join(", ")}. Carga documentos de un mismo auto.`, warning: true });
      return;
    }
    if (detectedUnit.unitId && onDetectedUnitId) {
      const applied = onDetectedUnitId(detectedUnit.unitId);
      setUnitNameNotice({ message: applied
        ? `Unidad ${detectedUnit.unitId} detectada en el nombre de los archivos.`
        : `El nombre indica ${detectedUnit.unitId}. Se conserva el código que ingresaste manualmente.`, warning: !applied });
    }
    const version = ++analysisVersion.current;
    const nextDocuments = { ...uploadedDocuments };
    setUnidentifiedFiles(current => [...new Map([...current, ...selectedFiles].map(file => [documentFileId(file), file])).values()]);
    // An explicit Add action is a manual assignment. Content identification
    // can still move this attachment to its actual category.
    if (requestedKey && selectedFiles.length === 1) {
      placeDocument(nextDocuments, selectedFiles[0], requestedKey, "Asignado manualmente");
      publishDocuments(nextDocuments);
      setUnidentifiedFiles(current => current.filter(file => documentFileId(file) !== documentFileId(selectedFiles[0])));
    }
    const identified = new Set<File>();
    const initialResult: AnalysisResult = { fileCount: selectedFiles.length, identifiedCount: 0, detectedFieldCount: 0, progress: 0, status: "reading" };
    setAnalysisResult(initialResult);
    try {
      const extractedData = await analyzeFleetVehicleDocuments(selectedFiles, ({ progress, fileName }) => {
        if (version !== analysisVersion.current) return;
        setAnalysisResult(current => current ? { ...current, progress, currentFile: fileName } : current);
      }, (file, key) => {
        if (version !== analysisVersion.current) return;
        identified.add(file);
        placeDocument(nextDocuments, file, key, "Identificado por el contenido");
        publishDocuments(nextDocuments);
        setUnidentifiedFiles(current => current.filter(item => documentFileId(item) !== documentFileId(file)));
        setAnalysisResult(current => current ? { ...current, identifiedCount: identified.size } : current);
      });
      if (version !== analysisVersion.current) return;
      const detectedFieldCount = Object.values(extractedData).filter(Boolean).length;
      const accepted = onDetectedData(extractedData) !== false;
      setAnalysisResult({ ...initialResult, identifiedCount: identified.size, progress: 1, status: "complete", detectedFieldCount,
        message: detectedFieldCount > 0
          ? `${detectedFieldCount} datos del vehículo detectados y cargados en el formulario.`
          : "Lectura completada. Revisa los documentos pendientes y completa los datos que falten." });
      if (accepted) onAnalysisComplete?.();
    } catch (readingError) {
      if (version !== analysisVersion.current) return;
      setAnalysisResult({ ...initialResult, identifiedCount: identified.size, progress: 1, status: "error",
        message: "No se pudo completar la lectura automática. Puedes asignar el tipo de los documentos pendientes y completar los datos manualmente." });
      console.warn("No se pudo leer el contenido de los documentos.", readingError);
      onAnalysisComplete?.();
    }
  }

  function loadExampleDocuments() {
    const examples: Partial<Record<DocumentKey, UploadedDocument>> = {
      registro: { fileName: "REGISTRO UNICO.pdf" },
      revisado: { fileName: "REVISADO.pdf" },
      seguro: { fileName: "SEGURO.pdf" },
      panapass: { fileName: "PANAPASS.pdf" }
    };
    setUploadedDocuments(examples);
    setUnidentifiedFiles([]);
    setUnitNameNotice(null);
    onDocumentsChange?.({});
    setAnalysisResult({ fileCount: 4, identifiedCount: 4, detectedFieldCount: 7, progress: 1, status: "complete" });
    onDetectedData(EXAMPLE_VEHICLE_DATA);
  }

  return (
    <div className="fleet-doc-intake fleet-doc-unified-intake">
      <div className="fleet-doc-demo-upload fleet-doc-unified-upload">
        <span className="fleet-doc-unified-upload-icon" aria-hidden="true">↑</span>
        <span>
          <strong>Sube los documentos del vehículo</strong>
          <small>Opcional · PDF o fotografía · Registro Único, Revisado, Seguro y Panapass</small>
        </span>
        <button type="button" className="button primary fleet-doc-demo-upload-button" disabled={isAnalyzing || saving} onClick={() => { targetKey.current = null; fileInputRef.current?.click(); }}>Elegir documentos</button>
        <input
          ref={fileInputRef}
          type="file"
          accept="application/pdf,image/*"
          multiple
          disabled={isAnalyzing || saving}
          onChange={(event) => {
            void handleFiles(event.target.files);
            event.currentTarget.value = "";
          }}
        />
      </div>
      {fileError && <p className="error-text" role="alert">{fileError}</p>}
      {unitNameNotice && <p className={unitNameNotice.warning ? "error-text" : "hint"} role={unitNameNotice.warning ? "alert" : "status"}>{unitNameNotice.message}</p>}
      {attachedUnitConflict.length > 0 && <p className="error-text" role="alert">Los adjuntos pertenecen a distintas unidades: {attachedUnitConflict.join(", ")}. Reemplaza los documentos que correspondan a otro auto.</p>}

      {analysisResult ? (
        <div className={`fleet-doc-demo-file-note fleet-doc-ocr-status ${analysisResult.status !== "complete" || analysisResult.detectedFieldCount === 0 ? "is-warning" : ""}`} role="status">
          <span>
            {analysisResult.status === "reading"
              ? `Leyendo contenido real del documento${analysisResult.currentFile ? ` · ${analysisResult.currentFile}` : ""}`
              : analysisResult.message ?? `Lectura completada: ${analysisResult.identifiedCount} documentos identificados.`}
          </span>
          {analysisResult.status === "reading" && (
            <><progress max="1" value={analysisResult.progress} /><b>{Math.round(analysisResult.progress * 100)}%</b></>
          )}
        </div>
      ) : (
        <div className="fleet-doc-unified-empty">
          <span>Al cargar los archivos verás qué documentos llegaron, cuáles faltan y los datos detectados.</span>
          <button type="button" className="button ghost small" onClick={loadExampleDocuments}>Probar ejemplo</button>
        </div>
      )}

      {unidentifiedFiles.length > 0 && <div className="fleet-doc-unidentified">
        <strong>{isAnalyzing ? "Identificando documentos por su contenido…" : "Documentos pendientes de identificar"}</strong>
        {!isAnalyzing && <small>Selecciona el tipo de cada archivo o quítalo antes de guardar.</small>}
        {unidentifiedFiles.map((file, index) => <div className="fleet-doc-unidentified-row" key={`${file.name}:${index}`}>
          <span title={file.name}>{file.name}</span>
          <select aria-label={`Tipo de ${file.name}`} disabled={isAnalyzing || saving} value="" onChange={event => { if (event.target.value) assignDocument(file, event.target.value as DocumentKey); }}>
            <option value="">Selecciona el tipo</option>
            {DOCUMENTS.map(document => <option key={document.key} value={document.key}>{document.title}</option>)}
          </select>
          <button type="button" className="button ghost small" disabled={isAnalyzing || saving} onClick={() => setUnidentifiedFiles(current => current.filter(item => item !== file))}>Quitar</button>
        </div>)}
      </div>}

      <section className="fleet-doc-unified-shell" aria-label="Documentación y datos del auto">
        <aside className="fleet-doc-unified-list">
          <div className="fleet-doc-demo-list-title">
            <div><span className="fleet-doc-unified-eyebrow">Documentación</span><strong>Qué subiste y qué falta</strong></div>
            <span>{completedCount} de 4</span>
          </div>
          <div className="fleet-doc-unified-progress" role="progressbar" aria-label="Documentos completados" aria-valuemin={0} aria-valuemax={4} aria-valuenow={completedCount}>
            <i style={{ width: `${completedCount * 25}%` }} />
          </div>
          <div className="fleet-doc-unified-rows">
            {DOCUMENTS.map((document) => {
              const uploaded = uploadedDocuments[document.key];
              return (
                <article key={document.key} className={`fleet-doc-unified-row ${uploaded ? "is-ready" : ""}`}>
                  <span className="fleet-doc-demo-icon" aria-hidden="true">{document.icon}</span>
                  <span>
                    <strong>{document.title}</strong>
                    <small title={uploaded?.fileName}>{uploaded?.fileName ?? "No cargado"}</small>
                    {uploaded?.note && <em>{uploaded.note}</em>}
                  </span>
                  <b>{uploaded ? "Cargado" : "Falta"}</b>
                  <div className="fleet-intake-file-actions">{uploaded?.file && <button type="button" onClick={() => setPreview(uploaded.file!)}>Ver</button>}
                  <button type="button" disabled={isAnalyzing || saving} onClick={() => { targetKey.current = document.key; fileInputRef.current?.click(); }}>{uploaded ? "Reemplazar" : "Agregar"}</button></div>
                </article>
              );
            })}
          </div>
          {hasContentClassification && (
            <div className="fleet-doc-unified-classification" role="status">
              <strong>Clasificación por contenido:</strong> los archivos se ubicaron según el documento que contienen.
            </div>
          )}
          <p className="fleet-doc-demo-private">🔒 Los archivos quedan privados y no aparecen en el catálogo público.</p>
        </aside>

        <div className="fleet-doc-unified-data">
          <div className="fleet-doc-unified-data-heading">
            <div><span className="fleet-doc-unified-eyebrow">Datos del auto</span><h3>{isAnalyzing ? "Leyendo documentos..." : analysisResult ? "Datos detectados" : "Completa o carga los documentos"}</h3></div>
            {analysisResult?.status === "complete" && analysisResult.detectedFieldCount > 0 && <span>✓ {analysisResult.detectedFieldCount} datos detectados</span>}
          </div>
          {vehicleFields}
        </div>
      </section>

      {error && (
        <div className="fleet-doc-duplicate-alert" role="alert">
          <span aria-hidden="true">!</span>
          <div><strong>Este auto ya está registrado</strong><p>{error}</p></div>
        </div>
      )}

      <div className="fleet-doc-save-footer">
        {saveError && <p className="error-text" role="alert" tabIndex={-1} ref={saveErrorRef}>{saveError}</p>}
        <div className="modal-actions fleet-doc-demo-actions fleet-doc-unified-actions">
          <button type="button" className="button ghost" disabled={saving} onClick={onCancel}>Cancelar</button>
          <button type="button" className="button primary" disabled={saving || isAnalyzing || unidentifiedFiles.length > 0 || attachedUnitConflict.length > 0} onClick={onSave}>
            {saving ? "Guardando..." : isAnalyzing ? "Leyendo documentos..." : "Guardar auto"}
          </button>
        </div>
      </div>
      {preview && <FleetDocumentPreview document={preview} onClose={() => setPreview(null)} />}
    </div>
  );
}
