import { useCallback, useEffect, useRef, useState } from "react";
import { FLEET_READING_LABELS, FleetDocumentReviewCancelled, fleetVisionTargets, type FleetDocumentAnalysisReport } from "./fleetDocumentAnalysisRules";
import type { FleetExtractedVehicleData } from "./fleetVehicleDocumentParsing";
import { normalizeVisionField, type FleetVisionField } from "../../../supabase/functions/_shared/fleetDocumentVisionContract";
import "./FleetDocumentReadingReview.css";

type Request = { report: FleetDocumentAnalysisReport; resolve: (data: FleetExtractedVehicleData) => void; reject: (error: Error) => void };
export function useFleetDocumentReadingReview() {
  const [request, setRequest] = useState<Request | null>(null), pending = useRef<Request | null>(null);
  useEffect(() => () => { pending.current?.reject(new FleetDocumentReviewCancelled()); pending.current = null; }, []);
  const review = useCallback((report: FleetDocumentAnalysisReport) => new Promise<FleetExtractedVehicleData>((resolve, reject) => {
    pending.current?.reject(new FleetDocumentReviewCancelled());
    const next = { report, resolve, reject }; pending.current = next; setRequest(next);
  }), []);
  const finish = (data: FleetExtractedVehicleData | null) => {
    const current = pending.current; pending.current = null; setRequest(null);
    if (data) current?.resolve(data); else current?.reject(new FleetDocumentReviewCancelled());
  };
  return { review, dialog: request && <ReadingReview key={request.report.pagesRead + ":" + request.report.sources.length} report={request.report} onConfirm={data => finish(data)} onCancel={() => finish(null)} /> };
}

function ReadingReview({ report, onConfirm, onCancel }: { report: FleetDocumentAnalysisReport; onConfirm: (data: FleetExtractedVehicleData) => void; onCancel: () => void }) {
  const [choices, setChoices] = useState<Record<string, string>>({}), [manual, setManual] = useState<Record<string, string>>({});
  const dialog = useRef<HTMLDivElement>(null), cancel = useRef(onCancel); cancel.current = onCancel;
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.current?.querySelector<HTMLElement>("button, input")?.focus();
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); cancel.current(); }
      if (event.key !== "Tab" || !dialog.current) return;
      const controls = Array.from(dialog.current.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), summary"));
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && (document.activeElement === first || !dialog.current.contains(document.activeElement))) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || !dialog.current.contains(document.activeElement))) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener("keydown", handleKey, true);
    return () => { document.removeEventListener("keydown", handleKey, true); if (previous?.isConnected) previous.focus(); };
  }, []);
  const manualValue = (field: FleetVisionField) => {
    const text = manual[field]?.trim();
    if (field === "chassis_serial" && text && /^[A-HJ-NPR-Z0-9]{12,24}$/i.test(text)) return text.toUpperCase();
    return normalizeVisionField(field, text);
  };
  const ready = report.issues.every(issue => choices[issue.field] === "pending" || choices[issue.field] === "manual" && Boolean(manualValue(issue.field)) || /^\d+$/.test(choices[issue.field] ?? ""));
  function apply() {
    const data = { ...report.data };
    for (const issue of report.issues) {
      const choice = choices[issue.field];
      const value = choice === "manual" ? manualValue(issue.field) : /^\d+$/.test(choice ?? "") ? issue.candidates[Number(choice)]?.value : undefined;
      if (value) data[issue.field] = value;
    }
    onConfirm(data);
  }
  return <div className="modal-overlay fleet-reading-review-overlay"><div className="modal fleet-reading-review-modal" role="dialog" aria-modal="true" aria-labelledby="fleet-reading-review-title" ref={dialog}>
    <div className="modal-header"><h2 id="fleet-reading-review-title">Revisar lecturas del documento</h2><button type="button" className="modal-close" aria-label="Cancelar revisión de lecturas" onClick={onCancel}>×</button></div>
    <div className="modal-body"><p>Estos datos tienen lecturas distintas o necesitan confirmación. Compara la imagen y elige el valor correcto; los demás datos ya están preparados.</p>
      {report.issues.map(issue => <fieldset className="fleet-reading-review-field" key={issue.field}><legend>{FLEET_READING_LABELS[issue.field]}</legend>
        <p>{issue.reason === "conflict" ? "Los documentos muestran lecturas diferentes." : "Esta lectura necesita confirmación."}</p>
        {issue.candidates.map((candidate, index) => {
          const seen = new Set<string>();
          return <div className="fleet-reading-candidate" key={candidate.value}><label className="fleet-reading-choice"><input type="radio" name={`reading-${issue.field}`} checked={choices[issue.field] === String(index)} onChange={() => setChoices(current => ({ ...current, [issue.field]: String(index) }))} />Usar {candidate.value}</label>
            {candidate.sources.filter(source => { const key = `${source.fileIndex}:${source.pageNumber}`; if (seen.has(key)) return false; seen.add(key); return true; }).map(source => <div className="fleet-reading-evidence" key={`${source.fileIndex}:${source.pageNumber}`}>
              <small>{source.fileName} · página {source.pageNumber}{source.method === "vision" ? " · segunda lectura" : ""}</small>
              {(source.evidence?.[issue.field] || source.preview) && <img src={source.evidence?.[issue.field] || source.preview} alt={`Zona de ${FLEET_READING_LABELS[issue.field]} en ${source.fileName}, página ${source.pageNumber}`} />}
              {source.preview && <details><summary>Ver página completa</summary><img src={source.preview} alt={`Página ${source.pageNumber} de ${source.fileName}`} loading="lazy" /></details>}
            </div>)}
          </div>;
        })}
        <label>Corrección manual de {FLEET_READING_LABELS[issue.field]}<input value={manual[issue.field] ?? ""} onChange={event => { setManual(current => ({ ...current, [issue.field]: event.target.value })); setChoices(current => ({ ...current, [issue.field]: "manual" })); }} /></label>
        {choices[issue.field] === "manual" && !manualValue(issue.field) && <small role="alert">Revisa el formato del dato escrito.</small>}
        <label className="fleet-reading-choice"><input type="radio" name={`reading-${issue.field}`} checked={choices[issue.field] === "pending"} onChange={() => setChoices(current => ({ ...current, [issue.field]: "pending" }))} />Dejar este dato pendiente</label>
      </fieldset>)}
    </div>
    <div className="modal-actions fleet-reading-review-actions"><button type="button" className="button ghost" onClick={() => onConfirm({ ...report.data })}>Continuar sin datos dudosos</button><button type="button" className="button primary" disabled={!ready} onClick={apply}>Aplicar lecturas revisadas</button></div>
  </div></div>;
}

export function FleetDocumentReadingSummary({ report }: { report: FleetDocumentAnalysisReport | null }) {
  if (!report) return null;
  return <div className="fleet-reading-summary" role="status"><span>{report.pagesRead} {report.pagesRead === 1 ? "página revisada" : "páginas revisadas"} · datos comparados entre documentos.</span>
    {report.vision === "used" && <small>Se utilizó una segunda lectura para revisar los datos difíciles.</small>}
    {["unavailable", "failed", "limited"].includes(report.vision) && <small>La lectura de apoyo no pudo completar todos los datos. Revisa las zonas que quedaron pendientes.</small>}
  </div>;
}

export function FleetPendingReadingEvidence({ report, fields }: { report?: FleetDocumentAnalysisReport | null; fields: readonly string[] }) {
  if (!report) return null;
  return <div className="fleet-pending-reading-evidence">{fields.map(name => {
    const field = name as FleetVisionField, seen = new Set<string>();
    const sources = report.sources.filter(source => fleetVisionTargets(source.kind, { data: {}, issues: [] }).includes(field) && source.evidence?.[field]).filter(source => { const key = `${source.fileIndex}:${source.pageNumber}`; if (seen.has(key)) return false; seen.add(key); return true; }).slice(0, 2);
    return sources.length ? <details key={field}><summary>Ver {FLEET_READING_LABELS[field]} en los documentos</summary>{sources.map(source => <figure key={`${source.fileIndex}:${source.pageNumber}`}><figcaption>{source.fileName} · página {source.pageNumber}</figcaption><img src={source.evidence?.[field]} alt={`Zona de ${FLEET_READING_LABELS[field]}`} /></figure>)}</details> : null;
  })}</div>;
}
