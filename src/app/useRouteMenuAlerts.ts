import { useEffect, useMemo, useRef, useState } from "react";
import { getBusinessDateKey } from "../billing";
import { loadCloudActiveRouteItems, type ActiveRouteItem } from "../cloudData";
import { loadRoutePaymentReports, type RoutePaymentReport } from "../cloud/routeReportCloudData";
import { supabase } from "../lib/supabase";
import { useRouteDecisionSync } from "../pages/useRouteDecisionSync";
import { getRouteMenuAlertCounts } from "../routeReviewRules";
import type { Payment } from "../types";

export function useRouteMenuAlerts(owner: string | null | undefined, enabled: boolean, payments: Payment[]): number {
  const activeOwner = enabled && supabase ? owner : null;
  const generation = useRef(0);
  const [snapshot, setSnapshot] = useState<{ owner: string | null; items: ActiveRouteItem[]; reports: RoutePaymentReport[] }>({ owner: null, items: [], reports: [] });
  const refresh = useRouteDecisionSync(activeOwner, async () => {
    if (!activeOwner) return;
    const version = generation.current;
    try {
      const [items, reports] = await Promise.all([
        loadCloudActiveRouteItems(activeOwner),
        loadRoutePaymentReports(activeOwner, { reviewRelevantOnly: true })
      ]);
      if (version === generation.current) setSnapshot({ owner: activeOwner, items, reports });
    } catch (error) { console.warn("No se pudo actualizar la notificacion de Ruta en calle.", error); }
  });
  useEffect(() => {
    generation.current++;
    if (!activeOwner || !supabase) return;
    refresh();
    const client = supabase;
    let channel = client.channel(`route-review-nav-${activeOwner}`);
    for (const table of ["route_payment_reports", "active_route_items_cloud", "cxc_v21_route_payment_decisions"]) {
      channel = channel.on("postgres_changes", { event: "*", schema: "public", table, filter: `user_id=eq.${activeOwner}` }, refresh);
    }
    channel.subscribe(status => { if (status === "SUBSCRIBED") refresh(); });
    return () => { generation.current++; void client.removeChannel(channel); };
  }, [activeOwner, refresh]);
  return useMemo(() => !activeOwner || snapshot.owner !== activeOwner ? 0
    : getRouteMenuAlertCounts(snapshot.items, payments, getBusinessDateKey(), snapshot.reports).total,
  [activeOwner, snapshot, payments]);
}
