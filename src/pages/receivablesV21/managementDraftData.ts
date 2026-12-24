import { getCloudClient } from "../../cloud/cloudClient";
import { supabase } from "../../lib/supabase";
import { parseManagementDraft, type DraftIdentity, type ManagementDraft } from "./managementDraftModel";
const params = (v: ManagementDraft) => ({ p_user_id: v.owner, p_actor_id: v.actor, p_portfolio_id: v.portfolio,
  p_draft_id: v.id, p_sequence: v.sequence, p_done: v.done, p_data: v.data, p_sources: v.data.sources });
export async function readManagementDrafts(identity: DraftIdentity, signal: AbortSignal) {
  const { data, error } = await getCloudClient().rpc("read_cxc_v21_management_drafts", {
    p_user_id: identity.owner, p_actor_id: identity.actor, p_portfolio_id: identity.portfolio
  }).abortSignal(signal);
  if (error) throw error;
  if (!Array.isArray(data)) throw new Error("No se pudieron comprobar los borradores de la cuenta.");
  return data.map(v => parseManagementDraft(v, identity)).filter((v): v is ManagementDraft => Boolean(v));
}
export async function saveManagementDraft(value: ManagementDraft) {
  const { data, error } = await getCloudClient().rpc("save_cxc_v21_management_draft", params(value)).abortSignal(AbortSignal.timeout(15_000));
  if (error) throw error;
  const row = parseManagementDraft(data?.row, value);
  if (typeof data?.applied !== "boolean" || !row) throw new Error("No se confirmó el respaldo del borrador.");
  return row;
}
// Cache only the authentication token in memory; draft contents never contain credentials.
export function draftUnloadBackup() {
  const supabaseUrl=import.meta.env.VITE_SUPABASE_URL?.trim() ?? "",supabaseAnonKey=import.meta.env.VITE_SUPABASE_ANON_KEY?.trim() ?? "";
  let token = "";
  void supabase?.auth?.getSession().then(({ data }) => { token = data.session?.access_token ?? ""; }).catch(() => undefined);
  const subscription = supabase?.auth?.onAuthStateChange((_event, session) => { token = session?.access_token ?? ""; }).data.subscription;
  return { dispose: () => subscription?.unsubscribe(), send: (draft: ManagementDraft) => {
    const body = JSON.stringify(params(draft)); if (!token || !supabaseUrl || new TextEncoder().encode(body).byteLength > 60_000) return;
    void fetch(`${supabaseUrl}/rest/v1/rpc/save_cxc_v21_management_draft`, { method: "POST", headers: {
      apikey: supabaseAnonKey, Authorization: `Bearer ${token}`, "Content-Type": "application/json"
    }, body, keepalive: true }).catch(() => undefined);
  } };
}
