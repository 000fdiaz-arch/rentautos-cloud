import { useEffect, useRef, useState } from "react";
import { FLEET_DOCUMENT_TYPES, loadFleetDocuments, saveFleetDocument, validateFleetDocument, type FleetDocument, type FleetDocumentKey } from "../../cloud/fleetDocuments";
import { FleetDocumentPreview } from "./FleetDocumentPreview";
import { FleetDocumentDownload } from "./FleetDocumentDownload";
import { analyzeFleetVehicleDocuments } from "./fleetVehicleDocumentOcr";
import type { FleetExtractedVehicleData } from "./fleetVehicleDocumentParsing";
import { detectFleetUnitFromFileNames } from "./fleetVehicleFileNames";
import { normalizeUnitIdInput, UNIT_GROUP_MAX } from "./controlUnitsRules";
import "./FleetDocumentsPanel.css";
import { FleetDocumentReviewCancelled, type FleetDocumentAnalysisReport } from "./fleetDocumentAnalysisRules";
import { useFleetDocumentReadingReview, FleetDocumentReadingSummary } from "./FleetDocumentReadingReview";

type Props = {
  unitId: string; ownerId: string; fleetId: string; readOnly?: boolean;
  onDetectedData?: (data: FleetExtractedVehicleData) => boolean | void;
  onBusyChange?: (busy: boolean) => void;
  onPendingChange?: (pending: boolean) => void;
  onAnalysisComplete?: () => void;
  onAnalysisReport?: (report: FleetDocumentAnalysisReport) => void;
};
type PendingDocument = { file: File; key: FleetDocumentKey | ""; message: string };
const ACCEPT = "application/pdf,image/jpeg,image/png,image/webp,image/heic,image/heif";

export function FleetDocumentsPanel({ unitId, ownerId, fleetId, readOnly = false, onDetectedData, onBusyChange, onPendingChange, onAnalysisComplete, onAnalysisReport }: Props) {
  const [documents, setDocuments] = useState<FleetDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<FleetDocumentKey | null>(null);
  const [preview, setPreview] = useState<FleetDocument | null>(null);
  const [retry, setRetry] = useState(0);
  const [processing, setProcessing] = useState(false);
  const [pending, setPending] = useState<PendingDocument[]>([]);
  const [status, setStatus] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const version = useRef(0);
  const locked = useRef(false);
  const readingReview = useFleetDocumentReadingReview();
  const [readingReport, setReadingReport] = useState<FleetDocumentAnalysisReport | null>(null);
  const isBusy = processing || !!busy;
  useEffect(() => { onBusyChange?.(isBusy); }, [isBusy, onBusyChange]);
  useEffect(() => { onPendingChange?.(pending.length > 0); }, [pending.length, onPendingChange]);
  useEffect(() => {
    let active = true;
    setLoading(true); setError(""); setDocuments([]);
    void loadFleetDocuments(ownerId, fleetId).then((docs) => { if (active) setDocuments(docs); })
      .catch((e: Error) => { if (active) setError(e.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; version.current += 1; };
  }, [ownerId, fleetId, retry]);
  function retainSaved(current: FleetDocument[], saved: FleetDocument, replacing?: FleetDocument) {
    return [...current.filter(doc => saved.document_type === "seguro"
      ? doc.storage_path !== replacing?.storage_path && doc.storage_path !== saved.storage_path
      : doc.document_type !== saved.document_type), saved];
  }
  async function attach(key: FleetDocumentKey, files: File[], pendingItem?: PendingDocument, replacing?: FleetDocument) {
    if (readOnly || locked.current) return;
    try { files.forEach(validateFleetDocument); }
    catch (e) { setError(e instanceof Error ? e.message : "Archivo no válido."); return; }
    locked.current = true;
    const currentVersion = version.current;
    setBusy(key); setError("");
    try {
      for (const file of files) {
        if (currentVersion !== version.current) return;
        try {
          const saved = await saveFleetDocument(ownerId, fleetId, key, file, replacing);
          if (currentVersion !== version.current) return;
          setDocuments(current => retainSaved(current, saved, replacing));
          if (pendingItem) setPending(current => current.filter(item => item !== pendingItem));
          setStatus(`Adjunto guardado: ${file.name}.${onDetectedData ? " Revisa Datos del auto y pulsa Guardar para conservar los datos detectados." : ""}`);
        } catch (e) {
          if (currentVersion !== version.current) return;
          const message = e instanceof Error ? e.message : "No se pudo guardar el adjunto.";
          setError(message);
          if (files.length > 1 && !pendingItem && !replacing) setPending(current => [...current, { file, key, message }]);
        }
      }
    } finally { locked.current = false; if (currentVersion === version.current) setBusy(null); }
  }
  async function attachBatch(files: File[]) {
    if (!files.length || readOnly || locked.current) return;
    try { files.forEach(validateFleetDocument); }
    catch (e) { setError(e instanceof Error ? e.message : "Archivo no válido."); return; }
    const detectedUnit = detectFleetUnitFromFileNames(files.map(file => file.name), UNIT_GROUP_MAX);
    const sameUnit = (id: string) => {
      const normalized = normalizeUnitIdInput(id);
      return `${normalized[0]}${Number(normalized.slice(1))}`;
    };
    if (detectedUnit.conflictingUnitIds.length || (detectedUnit.unitId && sameUnit(detectedUnit.unitId) !== sameUnit(unitId))) {
      setError(`Los archivos indican otra unidad. Carga únicamente documentos del auto ${unitId}.`);
      return;
    }
    locked.current = true;
    const currentVersion = version.current;
    const active = () => currentVersion === version.current;
    setProcessing(true); setError(""); setProgress(null); setStatus("Preparando documentos…");
    setReadingReport(null);
    const identified = new Map<File, FleetDocumentKey>();
    let extracted: FleetExtractedVehicleData = {};
    let readError = "";
    let completed = false;
    try {
      try {
        extracted = await analyzeFleetVehicleDocuments(files, ({ progress, fileName, label = "Leyendo y clasificando" }) => {
          if (active()) { setProgress(progress); setStatus(`${label} · ${fileName}`); }
        }, (file, key) => { identified.set(file, key); }, {
          ownerId, onReport: report => { if (active()) { setReadingReport(report); onAnalysisReport?.(report); } },
          review: report => active() ? readingReview.review(report) : Promise.reject(new FleetDocumentReviewCancelled())
        });
      } catch (error) {
        if (error instanceof FleetDocumentReviewCancelled) { if (active()) setStatus(error.message); return; }
        identified.clear();
        readError = "No se pudo completar la lectura automática. Revisa los archivos pendientes.";
      }
      if (!active()) return;
      // Validate detected identity before persisting any attachment.
      if (onDetectedData?.(extracted) === false) {
        setError("No se adjuntaron los archivos. Revisa los datos del vehículo detectado.");
        setStatus("");
        return;
      }
      const counts = new Map<FleetDocumentKey, number>();
      identified.forEach(key => counts.set(key, (counts.get(key) ?? 0) + 1));
      const remaining: PendingDocument[] = [];
      let savedCount = 0;
      const saveTotal = files.filter(file => {
        const key = identified.get(file);
        return key && (key === "seguro" || counts.get(key) === 1);
      }).length;
      let saveCompleted = 0;
      setProgress(0);
      for (const file of files) {
        if (!active()) return;
        const key = identified.get(file);
        if (!key || (key !== "seguro" && (counts.get(key) ?? 0) > 1)) {
          remaining.push({ file, key: "", message: key
            ? "Hay varios archivos del mismo tipo. Elige cuál guardar en cada categoría."
            : "No se reconoció el contenido. Selecciona el tipo para guardarlo." });
          continue;
        }
        setProgress(saveCompleted / saveTotal);
        setStatus(`Guardando adjunto ${saveCompleted + 1}/${saveTotal} · ${file.name}`);
        try {
          const saved = await saveFleetDocument(ownerId, fleetId, key, file);
          if (!active()) return;
          setDocuments(current => retainSaved(current, saved));
          savedCount++;
        } catch (e) {
          remaining.push({ file, key, message: e instanceof Error ? e.message : "No se pudo guardar el adjunto." });
        }
        if (!active()) return;
        saveCompleted++;
        setProgress(saveCompleted / saveTotal);
      }
      if (!active()) return;
      setPending(current => [...current, ...remaining]);
      const fieldCount = Object.values(extracted).filter(Boolean).length;
      setStatus(`${savedCount} de ${files.length} documentos guardados y clasificados.${onDetectedData && fieldCount ? " Revisa los datos detectados en Datos del auto y pulsa Guardar." : ""}`);
      if (readError) setError(readError);
      completed = true;
    } finally {
      locked.current = false;
      if (active()) { setProcessing(false); setProgress(null); if (completed) onAnalysisComplete?.(); }
    }
  }
  return <div className="fleet-documents-panel">
    <div className="fleet-documents-panel-head"><div><h3>Documentos del auto {unitId}</h3><p className="hint">PDF o imagen, hasta 15 MB por archivo. Seguro admite varios adjuntos.</p></div><span>{new Set(documents.map(doc => doc.document_type)).size} de 4 categorías · {documents.length} adjuntos</span></div>
    {!readOnly && <div className="fleet-documents-batch-upload">
      <div><strong>Sube todos los documentos de una sola vez</strong><p>Selecciona los PDF o fotos de este auto. La app leerá su contenido y los ubicará en Registro único, Revisado, Seguro o Panapass.</p></div>
      <label className={`button primary ${isBusy || loading ? "is-disabled" : ""}`}>
        {processing ? "Procesando documentos…" : "Elegir documentos"}
        <input type="file" multiple accept={ACCEPT} aria-label="Subir documentos del auto" disabled={isBusy || loading} onChange={event => {
          const files = Array.from(event.target.files ?? []); event.target.value = "";
          void attachBatch(files);
        }} />
      </label>
    </div>}
    {status && <div className="fleet-documents-batch-status" role="status"><span>{status}</span>{processing && <><progress aria-label="Lectura de documentos" aria-valuetext={status} max={1} value={progress ?? undefined} />{progress !== null && <small>{Math.round(progress * 100)}% de esta etapa</small>}</>}</div>}
    <FleetDocumentReadingSummary report={readingReport} />
    {loading && <p role="status">Cargando documentos...</p>}
    {error && <div role="alert"><p className="error-text">{error}</p><button type="button" className="button ghost small" disabled={isBusy} onClick={() => setRetry((value) => value + 1)}>Volver a cargar</button></div>}
    {pending.length > 0 && <div className="fleet-documents-pending"><strong>Archivos por revisar ({pending.length})</strong>{pending.map((item, index) => <div className="fleet-documents-pending-row" key={`${item.file.name}:${index}`}>
      <div><strong>{item.file.name}</strong><small>{item.message}</small></div>
      <select aria-label={`Tipo de ${item.file.name}`} value={item.key} disabled={isBusy} onChange={event => {
        const key = event.target.value as PendingDocument["key"];
        setPending(current => current.map(entry => entry === item ? { ...entry, key } : entry));
      }}><option value="">Selecciona el tipo</option>{FLEET_DOCUMENT_TYPES.map(type => <option key={type.key} value={type.key}>{type.title}</option>)}</select>
      <button type="button" className="button primary small" disabled={isBusy || !item.key} onClick={() => { if (item.key) void attach(item.key, [item.file], item); }}>Guardar adjunto</button>
      <button type="button" className="button ghost small" disabled={isBusy} onClick={() => setPending(current => current.filter(entry => entry !== item))}>Quitar</button>
    </div>)}</div>}
    <div className="fleet-document-slots">{FLEET_DOCUMENT_TYPES.map((type) => {
      const docs = documents.filter(item => item.document_type === type.key);
      return <article className={`fleet-document-slot ${docs.length ? "has-file" : ""}`} key={type.key} aria-label={type.title}>
        <span className="fleet-document-slot-icon" aria-hidden="true">{docs.length ? "✓" : "+"}</span>
        <div className="fleet-document-slot-info"><strong>{type.title}</strong><small>{type.description}</small>{!docs.length && <em>Sin documento adjunto</em>}</div>
        <div className="fleet-document-slot-actions">
          {!readOnly && <label className={`button small ghost ${isBusy || loading ? "is-disabled" : ""}`}>
            {busy === type.key ? "Guardando..." : type.key === "seguro" ? "Agregar archivos" : docs.length ? "Reemplazar" : "Adjuntar"}
            <input type="file" multiple={type.key === "seguro"} aria-label={`Adjuntar ${type.title}`} accept={ACCEPT} disabled={isBusy || loading} onChange={(event) => {
              const files = Array.from(event.target.files ?? []); event.target.value = "";
              if (files.length) void attach(type.key, files);
            }} />
          </label>}
        </div>
        {docs.map(doc => <div className="fleet-document-file-row" key={doc.storage_path}>
          <em title={doc.file_name}>{doc.file_name}</em>
          <div className="fleet-document-slot-actions">
            <button type="button" className="button ghost small" onClick={() => setPreview(doc)} aria-label={type.key === "seguro" ? `Ver ${doc.file_name}` : `Ver ${type.title}`}>Ver adjunto</button>
            <FleetDocumentDownload document={doc} />
            {type.key === "seguro" && !readOnly && <label className={`button small ghost ${isBusy ? "is-disabled" : ""}`}>Reemplazar
              <input type="file" aria-label={`Reemplazar ${doc.file_name}`} accept={ACCEPT} disabled={isBusy || loading} onChange={event => {
                const file = event.target.files?.[0]; event.target.value = "";
                if (file) void attach(type.key, [file], undefined, doc);
              }} />
            </label>}
          </div>
        </div>)}
      </article>;
    })}</div>
    <div className="fleet-documents-note"><span aria-hidden="true">▣</span><div><strong>Documentos privados</strong><p>Los adjuntos se guardan al cargarlos y quedan disponibles para próximas consultas. Solo los usuarios con acceso a Autos pueden verlos.</p></div></div>
    {preview && <FleetDocumentPreview document={preview} onClose={() => setPreview(null)} />}
    {readingReview.dialog}
  </div>;
}
