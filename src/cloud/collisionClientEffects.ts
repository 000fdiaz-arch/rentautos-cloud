import type { Client } from "../types";
import { normalizeCourtName } from "../courtNames";
import type { CollisionCaseRecord } from "./operationsCloudData";
import { getCloudClient } from "./cloudClient";

export async function saveCollisionCaseClientEffect(
  owner: string, previousCase: CollisionCaseRecord, nextCase: CollisionCaseRecord,
  client: Client, action: "set_balance" | "release_balance"
): Promise<{ client: Client; case: CollisionCaseRecord }> {
  const { data, error } = await getCloudClient().rpc("save_collision_case_client_effect", {
    p_owner_user_id: owner, p_case_id: previousCase.id,
    p_expected_updated_at: previousCase.updatedAt,
    p_next_case: { ...nextCase, court: normalizeCourtName(nextCase.court) },
    p_client_id: client.id, p_expected_client: client, p_action: action
  });
  if (error) throw error;
  if (!data?.client || data.client.id !== client.id || !data.case || data.case.id !== previousCase.id) {
    throw new Error("La respuesta del expediente está incompleta. Actualiza antes de volver a intentar.");
  }
  return data;
}
