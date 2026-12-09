import { useEffect, useState } from "react";
import { FLEET_DOCUMENT_TYPES, loadFleetDocuments, saveFleetDocument, type FleetDocument, type FleetDocumentKey } from "../../cloud/fleetDocuments";
import { FleetDocumentPreview } from "./FleetDocumentPreview";
import "./FleetDocumentsPanel.css";

type Props = { unitId: string; ownerId: string; fleetId: string; readOnly?: boolean };

export function FleetDocumentsPanel({ unitId, ownerId, fleetId, readOnly = false }: Props) {
  const [documents, setDocuments] = useState<FleetDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<FleetDocumentKey | null>(null);
  const [preview, setPreview] = useState<FleetDocument | null>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true); setError(""); setDocuments([]);
    void loadFleetDocuments(ownerId, fleetId).then((docs) => { if (active) setDocuments(docs); })
      .catch((e: Error) => { if (active) setError(e.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [ownerId, fleetId, retry]);
  async function attach(key: FleetDocumentKey, file: File) {
    setBusy(key); setError("");
    try {
      const saved = await saveFleetDocument(ownerId, fleetId, key, file);
      setDocuments((current) => [...current.filter((doc) => doc.document_type !== key), saved]);
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo guardar el adjunto."); }
    finally { setBusy(null); }
  }
  return <div className="fleet-documents-panel">
    <div className="fleet-documents-panel-head"><div><h3>Documentos del auto {unitId}</h3><p className="hint">Abre los adjuntos para consultar su contenido. PDF o imagen, hasta 15 MB.</p></div><span>{documents.length} de 4 adjuntos</span></div>
    {loading && <p role="status">Cargando documentos...</p>}
    {error && <div role="alert"><p className="error-text">{error}</p><button type="button" className="button ghost small" disabled={!!busy} onClick={() => setRetry((value) => value + 1)}>Volver a cargar</button></div>}
    <div className="fleet-document-slots">{FLEET_DOCUMENT_TYPES.map((type) => {
      const doc = documents.find((item) => item.document_type === type.key);
      return <article className={`fleet-document-slot ${doc ? "has-file" : ""}`} key={type.key}>
        <span className="fleet-document-slot-icon" aria-hidden="true">{doc ? "✓" : "+"}</span>
        <div className="fleet-document-slot-info"><strong>{type.title}</strong><small>{type.description}</small><em title={doc?.file_name}>{doc ? doc.file_name : "Sin documento adjunto"}</em></div>
        <div className="fleet-document-slot-actions">
          {doc && <button type="button" className="button ghost small" onClick={() => setPreview(doc)} aria-label={`Ver ${type.title}`}>Ver adjunto</button>}
          {!readOnly && <label className={`button small ${doc ? "ghost" : "primary"} ${busy || loading ? "is-disabled" : ""}`}>
            {busy === type.key ? "Guardando..." : doc ? "Reemplazar" : "Adjuntar"}
            <input type="file" aria-label={`Adjuntar ${type.title}`} accept="application/pdf,image/jpeg,image/png,image/webp,image/heic,image/heif" disabled={!!busy || loading} onChange={(event) => {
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
