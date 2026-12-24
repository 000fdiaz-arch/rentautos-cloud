import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../../lib/supabase";
import type { Payment } from "../../types";
import type { CommitmentRead } from "./periodCommitment";
import { loadReceivablesPaymentsInRange } from "./paymentsTodayData";
const EMPTY = { payments: [] as Payment[], ready: [] as string[], failed: [] as string[] };

// Only read the older portion needed by each agreement, never a month of the
// entire fleet's payment history on every refresh.
export function useCommitmentPayments(owner: string | null | undefined, requests: CommitmentRead[], recent: Payment[]) {
  const requestKey = JSON.stringify(requests);
  const scope = `${owner ?? "local"}:${requestKey}`;
  const [snapshot, setSnapshot] = useState<{ scope: string; payments: Payment[]; ready: string[]; failed: string[] }>({ scope: "", payments: [], ready: [], failed: [] });
  const retryRef = useRef(() => {});
  useEffect(() => {
    if (!owner || !requests.length) return;
    let closed = false, inFlight = false, queued = false;
    const controller = new AbortController();
    const refresh = async () => {
      if (closed) return;
      if (inFlight) { queued = true; return; }
      inFlight = true;
      const queue = [...requests], payments: Payment[] = [], ready: string[] = [], failed: string[] = [];
      await Promise.all(Array.from({ length: Math.min(4, queue.length) }, async () => {
        while (queue.length && !closed) {
          const request = queue.shift()!;
          try { payments.push(...await loadReceivablesPaymentsInRange(owner, request.from, request.to, controller.signal, request.clientId)); ready.push(request.clientId); }
          catch { if (!closed) failed.push(request.clientId); }
        }
      }));
      if (!closed && !queued) setSnapshot({ scope, payments, ready, failed });
      inFlight = false;
      if (!closed && queued) { queued = false; void refresh(); }
    };
    retryRef.current = () => { void refresh(); };
    void refresh();
    const onRefresh = () => { void refresh(); };
    window.addEventListener("focus", onRefresh); window.addEventListener("online", onRefresh);
    const poll = window.setInterval(onRefresh, 60_000);
    const channel = supabase?.channel(`cxc-v21-commitments:${owner}`).on("postgres_changes", { event: "*", schema: "public", table: "payments_cloud", filter: `user_id=eq.${owner}` }, onRefresh).subscribe();
    return () => { closed = true; controller.abort(); window.clearInterval(poll); window.removeEventListener("focus", onRefresh); window.removeEventListener("online", onRefresh); if (channel) void supabase?.removeChannel(channel); };
  }, [owner, scope, requestKey]);
  const requested = useMemo(() => new Set(requests.map(request => request.clientId)), [requestKey]);
  const current = snapshot.scope === scope ? snapshot : EMPTY;
  const ready = useCallback((id: string) => !owner || !requested.has(id) || current.ready.includes(id), [owner, requested, current.ready]);
  return { payments: !owner ? recent : current.payments, ready,
    error: !!owner && current.failed.length > 0, retry: () => retryRef.current() };
}
