import { lazy, Suspense, useEffect, useState } from "react";
import { fleetDocumentUrl, type FleetDocument } from "../../cloud/fleetDocuments";
import "./FleetDocumentPreview.css";
import { FleetDocumentDownload } from "./FleetDocumentDownload";

const FleetPdfPreview = lazy(() => import("./FleetPdfPreview"));

export function FleetDocumentPreview({ document, onClose }: { document: File | FleetDocument; onClose: () => void }) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const name = document instanceof File ? document.name : document.file_name;
  const mime = document instanceof File ? document.type : document.mime_type;
  useEffect(() => {
    let active = true;
    let objectUrl = "";
    setUrl(""); setError("");
    void (async () => {
      let nextUrl = document instanceof File ? (objectUrl = URL.createObjectURL(document)) : await fleetDocumentUrl(document);
      if (["image/heic", "image/heif"].includes(mime)) {
        const blob = document instanceof File ? document : await (await fetch(nextUrl)).blob();
        const { default: convert } = await import("heic2any");
        const converted = await convert({ blob, toType: "image/jpeg" });
        if (objectUrl) URL.revokeObjectURL(objectUrl);
        nextUrl = objectUrl = URL.createObjectURL(Array.isArray(converted) ? converted[0] : converted);
      }
      if (active) setUrl(nextUrl);
      else if (objectUrl) URL.revokeObjectURL(objectUrl);
    })().catch(() => { if (active) setError("No se pudo mostrar el archivo. Cierra la vista y vuelve a intentarlo."); });
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [document, mime]);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { event.stopImmediatePropagation(); onClose(); } };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, [onClose]);
  return <div className="modal-overlay fleet-document-preview-overlay" role="dialog" aria-modal="true" aria-label={`Adjunto: ${name}`}>
    <div className="modal fleet-document-preview">
      <div className="modal-header"><div><span className="fleet-catalog-eyebrow">Documento del auto</span><h2>{name}</h2></div><button type="button" autoFocus className="modal-close" onClick={onClose} aria-label="Cerrar adjunto">×</button></div>
      <div className={`fleet-document-preview-content${mime === "application/pdf" ? " fleet-document-preview-content--pdf" : ""}`}>
        {error ? <p role="alert">{error}</p> : !url ? <p role="status">Abriendo documento...</p> : mime === "application/pdf"
          ? <Suspense fallback={<p role="status">Abriendo PDF...</p>}><FleetPdfPreview document={document} name={name} /></Suspense>
          : <img src={url} alt={name} onError={() => setError("No se pudo mostrar la imagen.")} />}
      </div>
      <div className="modal-actions"><FleetDocumentDownload document={document} />{url && <a className="button ghost" href={url} target="_blank" rel="noreferrer">Abrir en otra pestaña</a>}<button type="button" className="button primary" onClick={onClose}>Cerrar</button></div>
    </div>
  </div>;
}
