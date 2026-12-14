import { useEffect, useRef, useState } from "react";
import type { ControlUnitRow } from "../../cloudData";
import { completeFleetDataFromDocuments, downloadFleetDocument, loadFleetDocuments } from "../../cloud/fleetDocuments";
import { analyzeFleetVehicleDocuments } from "./fleetVehicleDocumentOcr";
import type { FleetExtractedVehicleData } from "./fleetVehicleDocumentParsing";
import { detectFleetUnitFromFileNames } from "./fleetVehicleFileNames";
import { FLEET_DOCUMENT_DATA_COLUMNS, type FleetDocumentDataKey } from "./fleetDocumentDataRules";
import type { UnitFormState } from "./controlUnitsRules";
import "./FleetStoredDocumentReader.css";
import { FleetDocumentReviewCancelled, type FleetDocumentAnalysisReport } from "./fleetDocumentAnalysisRules";
import { useFleetDocumentReadingReview, FleetDocumentReadingSummary } from "./FleetDocumentReadingReview";

type Props = {
  unit: ControlUnitRow; form: UnitFormState; autoRead?: boolean;
  onAutoReadStarted: () => void;
  onValidate: (data: FleetExtractedVehicleData) => boolean;
  onSaved: (row: ControlUnitRow) => void;
  onBusyChange: (busy: boolean) => void;
  onComplete: () => void;
  onAnalysisReport?: (report: FleetDocumentAnalysisReport) => void;
};

export function FleetStoredDocumentReader(props: Props) {
  const latest = useRef(props); latest.current = props;
  const version = useRef(0), locked = useRef(false);
  const [busy, setBusy] = useState(false), [status, setStatus] = useState(""), [error, setError] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const [readingReport, setReadingReport] = useState<FleetDocumentAnalysisReport | null>(null);
  const readingReview = useFleetDocumentReadingReview();
  useEffect(() => { props.onBusyChange(busy); }, [busy, props.onBusyChange]);
  useEffect(() => () => { version.current++; latest.current.onBusyChange(false); }, []);
  useEffect(() => {
    if (!props.autoRead) return;
    const timer = window.setTimeout(() => {
      latest.current.onAutoReadStarted();
      if ((Object.keys(FLEET_DOCUMENT_DATA_COLUMNS) as FleetDocumentDataKey[]).every(key => latest.current.form[key].trim())) { latest.current.onComplete(); return; }
      void readStored();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [props.autoRead, props.unit.fleet_id]);

  async function readStored() {
    if (locked.current) return;
    locked.current = true;
    const currentVersion = version.current, unit = latest.current.unit;
    const active = () => currentVersion === version.current;
    setBusy(true); setError(""); setStatus("Consultando los adjuntos guardados…"); setProgress(null);
    setReadingReport(null);
    let complete = false;
    try {
      const documents = await loadFleetDocuments(unit.user_id, unit.fleet_id);
      if (!active()) return;
      if (!documents.length) { setStatus("Este auto todavía no tiene adjuntos guardados. Puedes cargarlos en Documentos."); return; }
      const names = detectFleetUnitFromFileNames(documents.map(doc => doc.file_name), 100);
      const sameUnit = (id: string) => `${id[0].toUpperCase()}${Number(id.slice(1))}`;
      if (names.conflictingUnitIds.length || (names.unitId && sameUnit(names.unitId) !== sameUnit(unit.unit_id))) throw new Error("Los nombres de los adjuntos indican otro auto. Revisa sus documentos.");
      const files: File[] = [];
      for (const [index, document] of documents.entries()) {
        if (!active()) return;
        setStatus(`Descargando adjunto ${index + 1}/${documents.length} · ${document.file_name}`);
        setProgress(index / documents.length);
        files.push(await downloadFleetDocument(document));
      }
      const detected = await analyzeFleetVehicleDocuments(files, ({ progress, fileName, label = "Leyendo contenido" }) => {
        if (active()) { setProgress(progress); setStatus(`${label} · ${fileName}`); }
      }, undefined, { ownerId: unit.user_id,
        onReport: report => { if (active()) { setReadingReport(report); latest.current.onAnalysisReport?.(report); } },
        review: report => active() ? readingReview.review(report) : Promise.reject(new FleetDocumentReviewCancelled()) });
      if (!active() || !latest.current.onValidate(detected)) return;
      const skip = (Object.keys(FLEET_DOCUMENT_DATA_COLUMNS) as FleetDocumentDataKey[]).filter(key => latest.current.form[key].trim());
      setStatus("Guardando los datos que faltaban…"); setProgress(null);
      const result = await completeFleetDataFromDocuments(unit.user_id, unit.fleet_id, detected, skip, active);
      if (!active()) return;
      latest.current.onSaved(result.row);
      setStatus(result.savedFields.length ? `${result.savedFields.length} datos guardados desde los adjuntos. No necesitas volver a subirlos.` : "Los datos leídos ya estaban completos. Se conservaron los valores existentes.");
      setProgress(1); complete = true;
    } catch (readingError) {
      if (readingError instanceof FleetDocumentReviewCancelled) { if (active()) setStatus(readingError.message); return; }
      if (active()) { setError(readingError instanceof Error ? readingError.message : "No se pudieron leer los adjuntos guardados."); setStatus(""); }
    } finally {
      locked.current = false;
      if (active()) { setBusy(false); setProgress(null); if (complete) latest.current.onComplete(); }
    }
  }

  return <section className="fleet-stored-document-reader" aria-label="Leer documentos ya adjuntos">
    <div><strong>Completar con los documentos guardados</strong><p>Lee los PDF o fotos ya adjuntos y guarda únicamente los datos que faltan.</p></div>
    <button type="button" className="button primary" disabled={busy} onClick={() => void readStored()}>{busy ? "Leyendo y guardando…" : "Leer adjuntos guardados"}</button>
    {status && <div className="fleet-stored-document-status" role="status">{status}{busy && <><progress aria-label="Lectura de adjuntos guardados" aria-valuetext={status} max={1} value={progress ?? undefined} />{progress !== null && <small>{Math.round(progress * 100)}% de esta etapa</small>}</>}</div>}
    {error && <p className="error-text fleet-stored-document-status" role="alert">{error}</p>}
    <FleetDocumentReadingSummary report={readingReport} />
    {readingReview.dialog}
  </section>;
}
