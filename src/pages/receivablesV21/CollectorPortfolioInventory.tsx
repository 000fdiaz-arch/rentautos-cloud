import { useEffect, type Dispatch, type SetStateAction } from "react";
import { loadControlUnits } from "../../cloudData";

export type PortfolioEditorState = boolean | { status: "loading" | "ready" | "error"; groups: string[]; attempt: number };

// Keep the editor mounted while the fleet loads or retries, preserving its draft.
export function CollectorPortfolioInventory({ owner, attempt, onChange }: {
  owner?: string | null; attempt: number; onChange: Dispatch<SetStateAction<PortfolioEditorState>>;
}) {
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        if (!owner) throw new Error("No se ha identificado el propietario del inventario.");
        const units = await loadControlUnits(owner);
        const groups = [...new Set(units.map(unit => (unit.unit_id ?? "").trim().toUpperCase())
          .filter(unit => /^[A-Z][\s-]*\d/.test(unit)).map(unit => unit.charAt(0)))].sort();
        if (!cancelled) onChange(current => current ? { status: "ready", groups, attempt } : current);
      } catch {
        if (!cancelled) onChange(current => current ? { status: "error", groups: [], attempt } : current);
      }
    };
    void load();
    return () => { cancelled = true; };
  }, [owner, attempt, onChange]);
  return null;
}
