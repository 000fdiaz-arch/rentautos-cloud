import { supabase } from "../lib/supabase";

export const FLEET_DOCUMENT_TYPES = [
  { key: "registro", title: "Registro único", description: "Datos técnicos y propiedad del vehículo" },
  { key: "revisado", title: "Revisado", description: "Inspección del vehículo" },
  { key: "seguro", title: "Seguro", description: "Póliza y aseguradora" },
  { key: "panapass", title: "Panapass", description: "Cuenta y número de sticker" }
] as const;
export type FleetDocumentKey = typeof FLEET_DOCUMENT_TYPES[number]["key"];
export type FleetDocumentDrafts = Partial<Record<FleetDocumentKey, File>>;
export type FleetDocument = {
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

export async function saveFleetDocument(owner: string, fleetId: string, key: FleetDocumentKey, file: File): Promise<FleetDocument> {
  validateFleetDocument(file);
  const storage = client().storage.from(BUCKET);
  const current = (await loadFleetDocuments(owner, fleetId)).find((doc) => doc.document_type === key);
  const path = `${owner}/${fleetId}/${key}/${crypto.randomUUID()}`;
  const { error: uploadError } = await storage.upload(path, file, { contentType: file.type, upsert: false });
  if (uploadError) throw new Error(`No se pudo adjuntar ${file.name}. ${uploadError.message}`);
  const { data, error } = await client().from("fleet_documents_cloud").upsert({
    user_id: owner, fleet_id: fleetId, document_type: key, storage_path: path,
    file_name: file.name, mime_type: file.type, size_bytes: file.size, updated_at: new Date().toISOString()
  }, { onConflict: "fleet_id,document_type" }).select().single();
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
