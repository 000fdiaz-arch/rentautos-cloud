import { useRef, useState } from "react";
import { downloadFleetDocument, type FleetDocument } from "../../cloud/fleetDocuments";

export function FleetDocumentDownload({ document }: { document: File | FleetDocument }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const locked = useRef(false);
  const name = document instanceof File ? document.name : document.file_name;
  async function download() {
    if (locked.current) return;
    locked.current = true; setBusy(true); setError("");
    try {
      const file = document instanceof File ? document : await downloadFleetDocument(document);
      const url = URL.createObjectURL(file);
      const link = window.document.createElement("a");
      link.href = url; link.download = name;
      window.document.body.appendChild(link); link.click(); link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo descargar el adjunto. Vuelve a intentarlo.");
    } finally { locked.current = false; setBusy(false); }
  }
  return <span className="fleet-document-download">
    <button type="button" className="button ghost small" disabled={busy} aria-label={`Descargar ${name}`} onClick={() => void download()}>{busy ? "Descargando…" : "Descargar"}</button>
    {error && <small className="error-text" role="alert">{error}</small>}
  </span>;
}
