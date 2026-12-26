import { stableEqual } from "../../stableSerialize";
import type { CollectionStatusRecord } from "./receivablesTypes";

// A remote refresh may update clean records, but must not move the baseline of
// an unfinished edit. The write's three-way merge needs that original baseline
// to distinguish a new local value from a conflicting value in another tab.
export function mergeRemoteManagement(
  confirmed: Record<string, CollectionStatusRecord>,
  local: Record<string, CollectionStatusRecord>,
  incoming: Record<string, CollectionStatusRecord>
) {
  const records = { ...incoming }, baseline = { ...incoming };
  for (const id of new Set([...Object.keys(confirmed), ...Object.keys(local)])) {
    if (stableEqual(local[id], confirmed[id])) continue;
    if (local[id]) records[id] = local[id]; else delete records[id];
    if (confirmed[id]) baseline[id] = confirmed[id]; else delete baseline[id];
  }
  return { records, confirmed: baseline };
}
