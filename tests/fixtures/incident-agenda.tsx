import React from "react";
import { createRoot } from "react-dom/client";
import IncidentsControlPage from "../../src/pages/IncidentsControlPage";
import { useIncidentAgendaRecords } from "../../src/pages/incidents/useIncidentAgenda";
import "../../src/styles.css";

function Fixture() {
  const owner = "11111111-1111-4111-8111-111111111111";
  const notices = useIncidentAgendaRecords(owner);
  return <main style={{ maxWidth: 1240, margin: "24px auto", padding: "0 16px" }}><output aria-label="Avisos de agenda en menú">{notices.noticeCount}</output><IncidentsControlPage clients={[]} payments={[]} dataOwnerUserId={owner} canViewIncidents canEditIncidents={!location.search.includes("readonly")} onClientsChange={() => {}} /></main>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
