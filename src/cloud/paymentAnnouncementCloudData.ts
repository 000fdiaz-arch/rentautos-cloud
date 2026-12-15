import { getCloudClient, PAGE_SIZE } from "./cloudClient";
import { collectPaymentAnnouncements, type AnnouncedRoutePayment, type PaymentAnnouncement } from "../paymentAnnouncementWarning";
import type { NotifiedPayment } from "../pages/payments/paymentTypes";

// Read immediately before saving, including reports from earlier publications.
export async function loadPaymentAnnouncements(ownerId: string, clientId: string, version: "legacy" | "v2" = "legacy"): Promise<PaymentAnnouncement[]> {
  const client = getCloudClient();
  const loadReports = async (): Promise<AnnouncedRoutePayment[]> => {
    const rows: AnnouncedRoutePayment[] = [];
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const { data, error } = await client.from(version === "v2" ? "cxc_v2_route_payment_reports" : "route_payment_reports")
        .select("id,status,cash_amount,bank_amount,confirmed_cash_amount,confirmed_bank_amount,bank_confirmed_visually_at,bank_settled_payment_id")
        .eq("user_id", ownerId).eq("client_id", clientId).order("id").range(offset, offset + PAGE_SIZE - 1);
      if (error) throw error;
      rows.push(...(data ?? []));
      if (!data || data.length < PAGE_SIZE) return rows;
    }
  };
  const loadNotices = async (): Promise<NotifiedPayment[]> => {
    if (version === "v2") return [];
    const rows: NotifiedPayment[] = [];
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const { data, error } = await client.from("notified_payments_cloud").select("id,data")
        .eq("user_id", ownerId).eq("data->>clientId", clientId).order("id").range(offset, offset + PAGE_SIZE - 1);
      if (error) throw error;
      rows.push(...(data ?? []).map(row => row.data as NotifiedPayment));
      if (!data || data.length < PAGE_SIZE) return rows;
    }
  };
  const [reports, notices] = await Promise.all([loadReports(), loadNotices()]);
  return collectPaymentAnnouncements(reports, notices);
}
