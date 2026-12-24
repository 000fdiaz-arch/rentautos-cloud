import { useEffect, useRef, useState } from "react";
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy, type PDFDocumentLoadingTask, type RenderTask } from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { downloadFleetDocument, type FleetDocument } from "../../cloud/fleetDocuments";
import "./FleetPdfPreview.css";

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export default function FleetPdfPreview({ document, name }: { document: File | FleetDocument; name: string }) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [width, setWidth] = useState(0);
  const [rendered, setRendered] = useState(false);
  const [error, setError] = useState("");
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let active = true;
    setPdf(null); setPage(1); setZoom(1); setRendered(false); setError("");
    let loading: PDFDocumentLoadingTask | undefined;
    void (async () => {
      const file = document instanceof File ? document : await downloadFleetDocument(document);
      if (!active) return;
      const data = new Uint8Array(await file.arrayBuffer());
      if (!active) return;
      loading = getDocument({ data });
      const parsed = await loading.promise;
      if (active) setPdf(parsed);
    })().catch(() => {
      if (active) setError("No se pudo mostrar este PDF. Puedes descargarlo o abrirlo en otra pestaña.");
    });
    return () => { active = false; void loading?.destroy().catch(() => undefined); };
  }, [document]);

  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const measure = () => setWidth(element.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!pdf || width <= 0 || !canvas.current) return;
    let active = true;
    let render: RenderTask | undefined;
    setRendered(false); setError("");
    stage.current?.scrollTo(0, 0);
    void (async () => {
      const documentPage = await pdf.getPage(page);
      if (!active || !canvas.current) return;
      const original = documentPage.getViewport({ scale: 1 });
      const fit = Math.max(1, width - 24) / original.width;
      const display = documentPage.getViewport({ scale: fit * zoom });
      const resolution = Math.min(window.devicePixelRatio || 1, 2);
      const viewport = documentPage.getViewport({ scale: fit * zoom * resolution });
      const target = canvas.current;
      target.width = Math.ceil(viewport.width); target.height = Math.ceil(viewport.height);
      target.style.width = `${display.width}px`; target.style.height = `${display.height}px`;
      render = documentPage.render({ canvas: target, viewport });
      await render.promise;
      if (active) setRendered(true);
    })().catch(() => {
      if (active) setError("No se pudo mostrar esta página. Puedes descargar el PDF o volver a abrirlo.");
    });
    return () => { active = false; render?.cancel(); };
  }, [pdf, page, width, zoom]);

  return <div className="fleet-pdf-preview">
    {pdf && <div className="fleet-pdf-toolbar" aria-label="Controles del PDF">
      <div className="fleet-pdf-pagination">
        <button type="button" className="button ghost small" aria-label="Página anterior" disabled={page <= 1} onClick={() => setPage(current => current - 1)}>Anterior</button>
        <span aria-live="polite">Página {page} de {pdf.numPages}</span>
        <button type="button" className="button ghost small" aria-label="Página siguiente" disabled={page >= pdf.numPages} onClick={() => setPage(current => current + 1)}>Siguiente</button>
      </div>
      <label>Zoom<select aria-label="Zoom del PDF" value={zoom} onChange={event => setZoom(Number(event.target.value))}>
        <option value={1}>Ajustar al ancho</option><option value={1.5}>150 %</option><option value={2}>200 %</option>
      </select></label>
    </div>}
    <div className="fleet-pdf-stage" ref={stage} aria-busy={!error && !rendered}>
      {error ? <p role="alert">{error}</p> : !rendered && <p role="status">{pdf ? "Preparando página..." : "Cargando PDF..."}</p>}
      <canvas ref={canvas} role="img" aria-label={`${name} · Página ${page} de ${pdf?.numPages ?? "…"}`} hidden={!rendered || !!error} data-rendered={rendered && !error ? "true" : "false"} />
    </div>
  </div>;
}
