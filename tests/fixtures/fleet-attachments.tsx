import { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import ControlUnitsPage from "../../src/pages/ControlUnitsPage";
import { FleetCatalog } from "../../src/pages/controlUnits/FleetCatalog";
import type { ControlUnitRow } from "../../src/cloudData";
import "../../src/styles.css";
declare global { interface Window { reloadAttachmentFixture?: () => Promise<ControlUnitRow[]> } }
const owner = "11111111-1111-4111-8111-111111111111";
function Fixture() {
  const [rows, setRows] = useState<ControlUnitRow[]>([]);
  const [loading, setLoading] = useState(true);
  const reloadRows = useCallback(async () => {
    const next: ControlUnitRow[] = await (await fetch('/__fixture/fleet')).json();
    setRows(next); setLoading(false); return next;
  }, []);
  useEffect(() => { window.reloadAttachmentFixture = reloadRows; void reloadRows(); return () => { delete window.reloadAttachmentFixture; }; }, [reloadRows]);
  const fleetData = { rows, setRows, retiredRows: [], loading, loadError: "", retiredLoading: false, retiredLoadError: "", reloadRows, reloadRetiredRows: async () => [], reloadAllRows: async () => { await reloadRows(); } };
  const bankRules = [{ id: "rule-e", accountNumber: "123456789", accountName: "ECONOMICARS", groupCode: "E", active: true, createdAt: "2026-01-01", updatedAt: "2026-01-01" }];
  return <main style={{ maxWidth: 1280, margin: "24px auto", padding: "0 16px" }}>{location.search.includes('public')
    ? <FleetCatalog rows={rows} readOnly onEdit={() => undefined} />
    : <ControlUnitsPage dataOwnerUserId={owner} fleetData={fleetData} bankRules={bankRules} readOnly={location.search.includes('readonly')} />}</main>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
