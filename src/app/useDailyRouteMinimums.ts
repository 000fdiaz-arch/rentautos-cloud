import { supabase } from "../lib/supabase";
import { useEffect } from "react";
import { refreshCloudDailyRouteMinimums } from "../cloud/routeDailyMinimums";

export function useDailyRouteMinimums(owner: string | undefined | null, enabled: boolean): void {
  useEffect(() => {
    if (!owner || !enabled || !supabase) return;
    const refresh = () => {
      if (document.visibilityState === "hidden") return;
      void refreshCloudDailyRouteMinimums(owner).catch(error => {
        console.error("No se pudo actualizar el mínimo diario de ruta.", error);
      });
    };
    refresh();
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [owner, enabled]);
}
