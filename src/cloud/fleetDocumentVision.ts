import { supabase, supabaseUrl, supabaseAnonKey } from "../lib/supabase";
import { parseFleetVisionResult, type FleetVisionField, type FleetVisionResult } from "../../supabase/functions/_shared/fleetDocumentVisionContract";

async function callVision(ownerId: string, payload: Record<string, unknown>, timeout: number): Promise<Record<string, unknown> | null> {
  if (!supabase || !ownerId) return null;
  const { data } = await supabase.auth.getSession();
  if (!data.session?.access_token) return null;
  const controller = new AbortController(), timer = window.setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(`${supabaseUrl}/functions/v1/fleet-document-vision`, {
      method: "POST", signal: controller.signal,
      headers: { "Content-Type": "application/json", apikey: supabaseAnonKey, Authorization: `Bearer ${data.session.access_token}` },
      body: JSON.stringify({ ...payload, ownerId })
    });
    if (!response.ok) return null;
    return await response.json() as Record<string, unknown>;
  } finally { window.clearTimeout(timer); }
}
export async function fleetDocumentVisionAvailable(ownerId: string): Promise<boolean> {
  try { return (await callVision(ownerId, { action: "status" }, 5000))?.configured === true; } catch { return false; }
}
export async function readFleetDocumentVision(ownerId: string, imageDataUrl: string, fields: FleetVisionField[], crops: { field: FleetVisionField; imageDataUrl: string }[] = []): Promise<FleetVisionResult | null> {
  const response = await callVision(ownerId, { action: "read", imageDataUrl, fields, crops }, 55000);
  return response ? parseFleetVisionResult(response, fields) : null;
}
