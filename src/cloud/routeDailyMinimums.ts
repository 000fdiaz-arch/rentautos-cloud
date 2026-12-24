import { dedupeLoad, getCloudClient } from "./cloudClient";

export async function refreshCloudDailyRouteMinimums(owner: string, clientId?: string): Promise<void> {
  return dedupeLoad(`daily-route-minimums:${owner}:${clientId ?? "all"}`, async () => {
    const { error } = await getCloudClient().rpc("refresh_daily_route_minimums", {
      p_user_id: owner, p_client_id: clientId ?? null
    });
    if (error) throw error;
  });
}
