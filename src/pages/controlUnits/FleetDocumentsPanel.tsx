import { useEffect, useRef, useState } from "react";
import { FLEET_DOCUMENT_TYPES, loadFleetDocuments, saveFleetDocument, validateFleetDocument, type FleetDocument, type FleetDocumentKey } from "../../cloud/fleetDocuments";
import { FleetDocumentPreview } from "./FleetDocumentPreview";
import { analyzeFleetVehicleDocuments } from "./fleetVehicleDocumentOcr";
import type { FleetExtractedVehicleData } from "./fleetVehicleDocumentParsing";
import { detectFleetUnitFromFileNames } from "./fleetVehicleFileNames";
import { normalizeUnitIdInput, UNIT_GROUP_MAX } from "./controlUnitsRules";
import "./FleetDocumentsPanel.css";

type Props = {
  unitId: string; ownerId: string; fleetId: string; readOnly?: boolean;
  onDetectedData?: (data: FleetExtractedVehicleData) => boolean | void;
  onBusyChange?: (busy: boolean) => void;
  onPendingChange?: (pending: boolean) => void;
  onAnalysisComplete?: () => void;
};
type PendingDocument = { file: File; key: FleetDocumentKey | ""; message: string };
const ACCEPT = "application/pdf,image/jpeg,image/png,image/webp,image/heic,image/heif";

export function FleetDocumentsPanel({ unitId, ownerId, fleetId, readOnly = false, onDetectedData, onBusyChange, onPendingChange, onAnalysisComplete }: Props) {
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
  async function attach(key: FleetDocumentKey, file: File, pendingItem?: PendingDocument) {
    if (readOnly || locked.current) return;
    locked.current = true;
    const currentVersion = version.current;
    setBusy(key); setError("");
    try {
      const saved = await saveFleetDocument(ownerId, fleetId, key, file);
      if (currentVersion !== version.current) return;
      setDocuments((current) => [...current.filter((doc) => doc.document_type !== key), saved]);
      if (pendingItem) {
        setPending(current => current.filter(item => item !== pendingItem));
        setStatus(`Adjunto guardado: ${file.name}.${onDetectedData ? " Revisa Datos del auto y pulsa Guardar para conservar los datos detectados." : ""}`);
      }
    } catch (e) { if (currentVersion === version.current) setError(e instanceof Error ? e.message : "No se pudo guardar el adjunto."); }
    finally { locked.current = false; if (currentVersion === version.current) setBusy(null); }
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
    setProcessing(true); setError(""); setProgress(0); setStatus("Leyendo y clasificando documentos…");
    const identified = new Map<File, FleetDocumentKey>();
    let extracted: FleetExtractedVehicleData = {};
    let readError = "";
    let completed = false;
    try {
      try {
        extracted = await analyzeFleetVehicleDocuments(files, ({ progress, fileName }) => {
          if (active()) { setProgress(progress); setStatus(`Leyendo y clasificando · ${fileName}`); }
        }, (file, key) => { identified.set(file, key); });
      } catch {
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
      setProgress(null);
      for (const file of files) {
        if (!active()) return;
        const key = identified.get(file);
        if (!key || (counts.get(key) ?? 0) > 1) {
          remaining.push({ file, key: "", message: key
            ? "Hay varios archivos del mismo tipo. Elige cuál guardar en cada categoría."
            : "No se reconoció el contenido. Selecciona el tipo para guardarlo." });
          continue;
        }
        setStatus(`Guardando · ${file.name}`);
        try {
          const saved = await saveFleetDocument(ownerId, fleetId, key, file);
          if (!active()) return;
          setDocuments(current => [...current.filter(doc => doc.document_type !== key), saved]);
          savedCount++;
        } catch (e) {
          remaining.push({ file, key, message: e instanceof Error ? e.message : "No se pudo guardar el adjunto." });
        }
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
    <div className="fleet-documents-panel-head"><div><h3>Documentos del auto {unitId}</h3><p className="hint">Abre los adjuntos para consultar su contenido. PDF o imagen, hasta 15 MB.</p></div><span>{documents.length} de 4 adjuntos</span></div>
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
    {status && <div className="fleet-documents-batch-status" role="status"><span>{status}</span>{progress !== null && <progress aria-label="Lectura de documentos" max={1} value={progress} />}</div>}
    {loading && <p role="status">Cargando documentos...</p>}
    {error && <div role="alert"><p className="error-text">{error}</p><button type="button" className="button ghost small" disabled={isBusy} onClick={() => setRetry((value) => value + 1)}>Volver a cargar</button></div>}
    {pending.length > 0 && <div className="fleet-documents-pending"><strong>Archivos por revisar ({pending.length})</strong>{pending.map((item, index) => <div className="fleet-documents-pending-row" key={`${item.file.name}:${index}`}>
      <div><strong>{item.file.name}</strong><small>{item.message}</small></div>
      <select aria-label={`Tipo de ${item.file.name}`} value={item.key} disabled={isBusy} onChange={event => {
        const key = event.target.value as PendingDocument["key"];
        setPending(current => current.map(entry => entry === item ? { ...entry, key } : entry));
      }}><option value="">Selecciona el tipo</option>{FLEET_DOCUMENT_TYPES.map(type => <option key={type.key} value={type.key}>{type.title}</option>)}</select>
      <button type="button" className="button primary small" disabled={isBusy || !item.key} onClick={() => { if (item.key) void attach(item.key, item.file, item); }}>Guardar adjunto</button>
      <button type="button" className="button ghost small" disabled={isBusy} onClick={() => setPending(current => current.filter(entry => entry !== item))}>Quitar</button>
    </div>)}</div>}
    <div className="fleet-document-slots">{FLEET_DOCUMENT_TYPES.map((type) => {
      const doc = documents.find((item) => item.document_type === type.key);
      return <article className={`fleet-document-slot ${doc ? "has-file" : ""}`} key={type.key}>
        <span className="fleet-document-slot-icon" aria-hidden="true">{doc ? "✓" : "+"}</span>
        <div className="fleet-document-slot-info"><strong>{type.title}</strong><small>{type.description}</small><em title={doc?.file_name}>{doc ? doc.file_name : "Sin documento adjunto"}</em></div>
        <div className="fleet-document-slot-actions">
          {doc && <button type="button" className="button ghost small" onClick={() => setPreview(doc)} aria-label={`Ver ${type.title}`}>Ver adjunto</button>}
          {!readOnly && <label className={`button small ghost ${isBusy || loading ? "is-disabled" : ""}`}>
            {busy === type.key ? "Guardando..." : doc ? "Reemplazar" : "Adjuntar"}
            <input type="file" aria-label={`Adjuntar ${type.title}`} accept={ACCEPT} disabled={isBusy || loading} onChange={(event) => {
              const file = event.target.files?.[0]; event.target.value = "";
              if (file) void attach(type.key, file);
            }} />
          </label>}
        </div>
      </article>;
    })}</div>
    <div className="fleet-documents-note"><span aria-hidden="true">▣</span><div><strong>Documentos privados</strong><p>Los adjuntos se guardan al cargarlos y quedan disponibles para próximas consultas. Solo los usuarios con acceso a Autos pueden verlos.</p></div></div>
    {preview && <FleetDocumentPreview document={preview} onClose={() => setPreview(null)} />}
  </div>;
}
