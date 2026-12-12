import { createClient } from "https://esm.sh/@supabase/supabase-js@2.104.1";
import { createFleetVisionHandler, FleetVisionHttpError } from "./handler.ts";

const handler = createFleetVisionHandler({
  apiKey: Deno.env.get("OPENAI_API_KEY"),
  model: Deno.env.get("FLEET_DOCUMENT_VISION_MODEL") || "gpt-6.3-astra",
  allowedOrigins: (Deno.env.get("FLEET_DOCUMENT_VISION_ALLOWED_ORIGINS") || "https://rentautos-cloud.vercel.app").split(",").map(value => value.trim()).filter(Boolean),
  authorize: async (request, ownerId) => {
    const url = Deno.env.get("SUPABASE_URL"), key = Deno.env.get("SUPABASE_ANON_KEY");
    if (!url || !key) throw new FleetVisionHttpError(503, "VISION_UNAVAILABLE");
    const authorization = request.headers.get("authorization")!;
    const client = createClient(url, key, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await client.auth.getUser(authorization.replace(/^Bearer\s+/i, ""));
    if (error || !data.user) throw new FleetVisionHttpError(401, "UNAUTHORIZED");
    const access = await client.rpc("can_edit_owner_screen", { target_user_id: ownerId, p_screen: "control_units" });
    if (access.error || access.data !== true) throw new FleetVisionHttpError(403, "FORBIDDEN");
    return { claimQuota: async () => {
      const quota = await client.rpc("claim_fleet_document_vision_request", { p_owner_id: ownerId });
      if (quota.error) throw new FleetVisionHttpError(503, "VISION_UNAVAILABLE");
      return quota.data === true;
    } };
  }
});
Deno.serve(handler);
