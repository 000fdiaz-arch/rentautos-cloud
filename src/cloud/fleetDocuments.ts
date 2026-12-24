import { supabase } from "../lib/supabase";
import type { ControlUnitRow } from "../cloudData";
import type { FleetExtractedVehicleData } from "../pages/controlUnits/fleetVehicleDocumentParsing";
import { missingFleetDocumentPatch, type FleetDocumentDataKey } from "../pages/controlUnits/fleetDocumentDataRules";

export const FLEET_DOCUMENT_TYPES = [
  { key: "registro", title: "Registro único", description: "Datos técnicos y propiedad del vehículo" },
  { key: "revisado", title: "Revisado", description: "Inspección del vehículo" },
  { key: "seguro", title: "Seguro", description: "Póliza y aseguradora" },
  { key: "panapass", title: "Panapass", description: "Cuenta y número de sticker" }
] as const;
export type FleetDocumentKey = typeof FLEET_DOCUMENT_TYPES[number]["key"];
export type FleetDocumentDrafts = Partial<Record<FleetDocumentKey, File[]>>;
export type FleetDocument = {
  document_id: string;
  user_id: string; fleet_id: string; document_type: FleetDocumentKey;
  storage_path: string; file_name: string; mime_type: string; size_bytes: number; updated_at: string;
};
const BUCKET = "fleet-documents";
const MIME_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];

function client() {
  if (!supabase) throw new Error("No hay conexión configurada para los documentos.");
  return supabase;
}

export function validateFleetDocument(file: File): void {
  if (!MIME_TYPES.includes(file.type.toLowerCase())) throw new Error("Selecciona un PDF o una imagen JPG, PNG, WebP o HEIC.");
  if (!file.size || file.size > 15 * 1024 * 1024) throw new Error("El documento debe tener contenido y no superar 15 MB.");
}

export async function loadFleetDocuments(owner: string, fleetId: string): Promise<FleetDocument[]> {
  const { data, error } = await client().from("fleet_documents_cloud").select("*")
    .eq("user_id", owner).eq("fleet_id", fleetId);
  if (error) throw new Error("No se pudieron cargar los documentos. Vuelve a intentarlo o contacta al administrador.");
  return data ?? [];
}

export async function saveFleetDocument(owner: string, fleetId: string, key: FleetDocumentKey, file: File, replacing?: FleetDocument): Promise<FleetDocument> {
  validateFleetDocument(file);
  if (replacing && (replacing.user_id !== owner || replacing.fleet_id !== fleetId || replacing.document_type !== key)) {
    throw new Error("El documento que quieres reemplazar no pertenece a esta categoría del auto.");
  }
  const storage = client().storage.from(BUCKET);
  const current = replacing ?? (key === "seguro" ? undefined : (await loadFleetDocuments(owner, fleetId)).find((doc) => doc.document_type === key));
  const path = `${owner}/${fleetId}/${key}/${crypto.randomUUID()}`;
  const { error: uploadError } = await storage.upload(path, file, { contentType: file.type, upsert: false });
  if (uploadError) throw new Error(`No se pudo adjuntar ${file.name}. ${uploadError.message}`);
  const payload = {
    user_id: owner, fleet_id: fleetId, document_type: key, storage_path: path,
    file_name: file.name, mime_type: file.type, size_bytes: file.size, updated_at: new Date().toISOString()
  };
  const table = client().from("fleet_documents_cloud");
  // Replacements compare the previous path so concurrent edits cannot silently overwrite each other.
  const query = replacing
    ? table.update(payload).eq("user_id", owner).eq("fleet_id", fleetId).eq("document_type", key).eq("storage_path", replacing.storage_path)
    : key === "seguro"
      ? table.insert({ ...payload, document_id: crypto.randomUUID() })
      : table.upsert({ ...payload, document_id: "00000000-0000-0000-0000-000000000000" }, { onConflict: "fleet_id,document_type,document_id" });
  const { data, error } = await query.select().single();
  if (error) {
    await storage.remove([path]);
    throw new Error(`No se pudo guardar ${file.name}. ${error.message}`);
  }
  // Storage policies prevent deleting a document still referenced by a concurrent save.
  if (current?.storage_path && current.storage_path !== path) {
    await storage.remove([current.storage_path]).catch(() => undefined);
  }
  return data as FleetDocument;
}

export async function fleetDocumentUrl(document: FleetDocument): Promise<string> {
  const { data, error } = await client().storage.from(BUCKET).createSignedUrl(document.storage_path, 900);
  if (error) throw new Error("No se pudo abrir el adjunto. Vuelve a intentarlo.");
  return data.signedUrl;
}

export async function downloadFleetDocument(document: FleetDocument): Promise<File> {
  const { data, error } = await client().storage.from(BUCKET).download(document.storage_path);
  if (error || !data) throw new Error(`No se pudo leer el adjunto guardado ${document.file_name}.`);
  const file = new File([data], document.file_name, { type: document.mime_type });
  validateFleetDocument(file);
  if (file.size !== document.size_bytes) throw new Error(`La descarga de ${document.file_name} está incompleta. Vuelve a intentarlo.`);
  return file;
}

export async function completeFleetDataFromDocuments(
  owner: string, fleetId: string, detected: FleetExtractedVehicleData,
  skip: readonly FleetDocumentDataKey[] = [], isActive: () => boolean = () => true
): Promise<{ row: ControlUnitRow; savedFields: string[] }> {
  const connection = client();
  for (let attempt = 0; attempt < 3; attempt++) {
    if (!isActive()) throw new Error("Lectura cancelada.");
    const { data: current, error: readError } = await connection.from("fleet_units_cloud").select("*")
      .eq("user_id", owner).eq("fleet_id", fleetId).is("retired_at", null).single();
    if (readError || !current) throw new Error("No se pudo consultar la ficha actual del auto.");
    const patch = missingFleetDocumentPatch(current, detected, skip), savedFields = Object.keys(patch);
    if (!savedFields.length) return { row: current as ControlUnitRow, savedFields };
    if (!current.updated_at) throw new Error("No se pudo comprobar la versión de la ficha. Vuelve a intentarlo.");
    if (!isActive()) throw new Error("Lectura cancelada.");
    let query = connection.from("fleet_units_cloud").update({ ...patch, updated_at: new Date().toISOString() })
      .eq("user_id", owner).eq("fleet_id", fleetId).is("retired_at", null).eq("updated_at", current.updated_at);
    // Protect each destination too, including writers that do not advance updated_at.
    for (const column of savedFields) query = current[column] === null ? query.is(column, null) : query.eq(column, current[column]);
    const { data, error } = await query.select("*");
    if (error) throw new Error(`No se pudieron guardar los datos leídos. ${error.message}`);
    if (data?.length === 1) return { row: data[0] as ControlUnitRow, savedFields };
    // A concurrent edit won. Read again and fill only the fields still empty.
  }
  throw new Error("La ficha cambió durante la lectura. Vuelve a leer los adjuntos para conservar los cambios recientes.");
}
