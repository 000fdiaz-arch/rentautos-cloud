import { useEffect, useState } from "react";
import type { Client, Payment } from "../types";
import CollisionsPage from "./CollisionsPage";
import IncidentIntakeForm, { type IncidentDestination } from "./IncidentIntakeForm";
import InsuranceWorkflowPage from "./InsuranceWorkflowPage";
import PendingIncidentDestinationPage from "./PendingIncidentDestinationPage";
import UnifiedIncidentsFollowUp, { type IncidentManagementAction } from "./UnifiedIncidentsFollowUp";
import InsuranceBankPaymentsPanel from "./incidents/InsuranceBankPaymentsPanel";
import IncidentAgendaPanel from "./incidents/IncidentAgendaPanel";
import { useIncidentAgenda } from "./incidents/useIncidentAgenda";
import type { AgendaTarget } from "./incidents/incidentAgendaRules";

type Props = {
  clients: Client[];
  payments: Payment[];
  dataOwnerUserId?: string | null;
  canViewIncidents: boolean;
  canEditIncidents: boolean;
  onClientsChange: (next: Client[]) => void | Promise<void>;
  onAlertCountChange?: (count: number) => void;
};

type ManagementTarget = { destination: IncidentDestination; id: string; search: string; section?: "follow_up"; action?: IncidentManagementAction };
type IncidentWorkspaceTab = "cases" | "banking";

export default function IncidentsControlPage({
  clients,
  payments,
  dataOwnerUserId,
  canViewIncidents,
  canEditIncidents,
  onClientsChange,
  onAlertCountChange
}: Props) {
  const [registrationOpen, setRegistrationOpen] = useState(false);
  const [managementTarget, setManagementTarget] = useState<ManagementTarget | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [pageMessage, setPageMessage] = useState("");
  const [workspaceTab, setWorkspaceTab] = useState<IncidentWorkspaceTab>("cases");
  const [bankingPendingCount, setBankingPendingCount] = useState(0);
  const [caseAlertCount, setCaseAlertCount] = useState(0);
  const [agendaRequest, setAgendaRequest] = useState<{ key: number; target?: AgendaTarget; create: boolean }>();
  const agenda = useIncidentAgenda(canViewIncidents ? dataOwnerUserId : null, refreshKey);
  function requestAgenda(target?: AgendaTarget) {
    setWorkspaceTab("cases");
    setAgendaRequest((current) => ({ key: (current?.key ?? 0) + 1, target, create: true }));
  }
  function openAgendaCase(target: AgendaTarget) {
    const routed = target.kind === "pending" ? agenda.options.find((item) => item.kind === target.kind && item.id === target.id)?.related : undefined;
    const destination = routed ?? target;
    setManagementTarget({ destination: destination.kind, id: destination.id, search: "" });
  }
  useEffect(() => { onAlertCountChange?.(caseAlertCount + bankingPendingCount); }, [caseAlertCount, bankingPendingCount, onAlertCountChange]);

  function handleIncidentSaved(destination: IncidentDestination, missingDocumentation: string[] = []): void {
    setRefreshKey((current) => current + 1);
    setRegistrationOpen(false);
    setPageMessage(destination === "pending"
      ? "Siniestro guardado con SUPER ALERTA. Permanecerá visible hasta definir si continúa por juicio o seguro."
      : destination === "judicial"
      ? missingDocumentation.length > 0
        ? `Siniestro guardado. Falta completar: ${missingDocumentation.join(", ")}. Podrás guardar avances, pero no concluir el caso hasta completarlo.`
        : "Siniestro guardado con la información requerida completa."
      : "Siniestro guardado. Siguiente paso: abre el reclamo y revisa la acción pendiente indicada por el sistema.");
  }

  function closeManagement(): void {
    setManagementTarget(null);
    setRefreshKey((current) => current + 1);
    const url = new URL(window.location.href);
    if (url.searchParams.has("insuranceClaim") || url.searchParams.has("judicialCase")) {
      url.searchParams.delete("insuranceClaim");
      url.searchParams.delete("judicialCase");
      window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    }
  }

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const claimId = params.get("insuranceClaim")?.trim();
    const judicialCaseId = params.get("judicialCase")?.trim();
    if (claimId && canViewIncidents) setManagementTarget({ destination: "insurance", id: claimId, search: "" });
    else if (judicialCaseId && canViewIncidents) setManagementTarget({ destination: "judicial", id: judicialCaseId, search: "" });
  }, [canViewIncidents]);

  useEffect(() => {
    if (!managementTarget) return;
    const previousOverflow = document.body.style.overflow;
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") closeManagement(); };
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [managementTarget]);

  useEffect(() => {
    if (!registrationOpen) return;
    const previousOverflow = document.body.style.overflow;
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") setRegistrationOpen(false); };
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [registrationOpen]);

  return (
    <section className="incidents-workflow-page incidents-control-page">
      <header className="panel incidents-control-header">
        <div>
          <span className="workflow-eyebrow">Colisiones, juicios y seguros</span>
          <h1>Control de siniestros</h1>
          <p className="hint">Registra una colisión, define si continúa por juicio o reclamo al seguro y da seguimiento al expediente.</p>
        </div>
        <div className="incident-agenda-actions">{canEditIncidents && <button type="button" className="button" onClick={() => requestAgenda()}>+ Agendar</button>}<button type="button" className="button primary" onClick={() => setRegistrationOpen(true)}>+ Registrar colisión</button></div>
      </header>
      {pageMessage && <div className="workflow-message incident-save-confirmation" role="status"><span>{pageMessage}</span><button type="button" className="button ghost small" onClick={() => setPageMessage("")}>Cerrar</button></div>}
      {agenda.noticeCount > 0 && <div className="incident-agenda-notice incident-agenda-global-notice" role="status"><span><strong>{agenda.noticeCount} {agenda.noticeCount === 1 ? "recordatorio requiere atención" : "recordatorios requieren atención"}</strong> · Hoy, vencidos o con aviso anticipado.</span><button type="button" className="button" onClick={() => { setWorkspaceTab("cases"); setAgendaRequest((current) => ({ key: (current?.key ?? 0) + 1, create: false })); }}>Ver agenda</button></div>}

      <nav className="incidents-control-tabs" role="tablist" aria-label="Áreas de Control de siniestros">
        <button
          type="button"
          id="incidents-control-tab-cases"
          role="tab"
          aria-selected={workspaceTab === "cases"}
          aria-controls="incidents-control-panel-cases"
          className={workspaceTab === "cases" ? "active" : ""}
          onClick={() => setWorkspaceTab("cases")}
        >
          Siniestros y expedientes
        </button>
        <button
          type="button"
          id="incidents-control-tab-banking"
          role="tab"
          aria-selected={workspaceTab === "banking"}
          aria-controls="incidents-control-panel-banking"
          className={workspaceTab === "banking" ? "active" : ""}
          aria-label={`Integración bancaria: ${bankingPendingCount} pendiente${bankingPendingCount === 1 ? "" : "s"} por revisar`}
          onClick={() => setWorkspaceTab("banking")}
        >
          Integración bancaria
          <b className={bankingPendingCount > 0 ? "is-alert" : ""}>{bankingPendingCount}</b>
        </button>
      </nav>

      <div
        id="incidents-control-panel-banking"
        role="tabpanel"
        aria-labelledby="incidents-control-tab-banking"
        hidden={workspaceTab !== "banking"}
      >
        <InsuranceBankPaymentsPanel
          dataOwnerUserId={dataOwnerUserId}
          readOnly={!canEditIncidents}
          refreshKey={refreshKey}
          onPendingCountChange={setBankingPendingCount}
          onOpenClaim={(id) => setManagementTarget({ destination: "insurance", id, search: "" })}
        />
      </div>

      <div
        id="incidents-control-panel-cases"
        role="tabpanel"
        aria-labelledby="incidents-control-tab-cases"
        hidden={workspaceTab !== "cases"}
      >
        <UnifiedIncidentsFollowUp
          dataOwnerUserId={dataOwnerUserId}
          canViewJudicial={canViewIncidents}
          canViewInsurance={canViewIncidents}
          canEditIncidents={canEditIncidents}
          refreshKey={refreshKey}
          onAlertCountChange={setCaseAlertCount}
          agendaContent={<IncidentAgendaPanel agenda={agenda} readOnly={!canEditIncidents} onOpen={openAgendaCase} createRequest={agendaRequest?.create ? agendaRequest : undefined} openRequestKey={agendaRequest?.key} />}
          agendaPendingCount={agenda.entries.filter((entry) => entry.status === "pending").length}
          agendaRequestKey={agendaRequest?.key}
          onSchedule={requestAgenda}
          onOpen={(destination, target) => setManagementTarget({ destination, ...target })}
        />
      </div>

      {registrationOpen && (
        <div className="incident-claim-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setRegistrationOpen(false); }}>
          <section className="incident-claim-modal incident-registration-modal" role="dialog" aria-modal="true" aria-labelledby="incident-registration-modal-title">
            <div className="incident-claim-modal-head">
              <div><span className="workflow-eyebrow">Nueva colisión</span><h2 id="incident-registration-modal-title">Registrar colisión</h2></div>
              <button type="button" className="button" aria-label="Cerrar registro de colisión" autoFocus onClick={() => setRegistrationOpen(false)}>Cerrar</button>
            </div>
            <IncidentIntakeForm
              clients={clients}
              dataOwnerUserId={dataOwnerUserId}
              canViewJudicial={canViewIncidents}
              canEditJudicial={canEditIncidents}
              canViewInsurance={canViewIncidents}
              canEditInsurance={canEditIncidents}
              embedded
              onSaved={handleIncidentSaved}
            />
          </section>
        </div>
      )}

      {managementTarget && canViewIncidents && (
        <div className="incident-claim-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closeManagement(); }}>
          <section className={`incident-claim-modal incident-management-modal--${managementTarget.destination}`} role="dialog" aria-modal="true" aria-labelledby="incident-management-modal-title">
            <div className="incident-claim-modal-head">
              <div><span className="workflow-eyebrow">Gestión del expediente</span><h2 id="incident-management-modal-title">{managementTarget.destination === "judicial" ? "Juicio" : managementTarget.destination === "insurance" ? "Reclamo al seguro" : "Destino pendiente"}</h2></div>
              <button type="button" className="button" aria-label="Cerrar gestión del expediente" autoFocus onClick={closeManagement}>Cerrar</button>
            </div>
            {managementTarget.destination === "pending" ? (
              <PendingIncidentDestinationPage
                key={`pending-${managementTarget.id}`}
                dataOwnerUserId={dataOwnerUserId}
                incidentId={managementTarget.id}
                readOnly={!canEditIncidents}
                onResolved={(destination, id) => {
                  setRefreshKey((current) => current + 1);
                  setPageMessage(`Destino definido: ${destination === "judicial" ? "juicio" : "seguro"}. La super alerta fue cerrada.`);
                  setManagementTarget({ destination, id, search: managementTarget.search });
                }}
              />
            ) : managementTarget.destination === "judicial" ? (
              <CollisionsPage
                key={`judicial-${managementTarget.id}`}
                clients={clients}
                payments={payments}
                dataOwnerUserId={dataOwnerUserId}
                readOnly={!canEditIncidents}
                onClientsChange={onClientsChange}
                embedded
                syncInsuranceClaims={canEditIncidents}
                hideCreateForm
                initialExpandedId={managementTarget.id}
                focusedCaseId={managementTarget.id}
                initialCaseTab={managementTarget.section}
              />
            ) : (
              <InsuranceWorkflowPage
                key={`insurance-${managementTarget.id}-${managementTarget.action ?? "details"}`}
                clients={clients}
                dataOwnerUserId={dataOwnerUserId}
                readOnly={!canEditIncidents}
                embedded
                hideCreateForm
                initialExpandedId={managementTarget.id}
                focusedClaimId={managementTarget.id}
                initialDetailTab={managementTarget.section}
                initialAction={managementTarget.action}
              />
            )}
            <IncidentAgendaPanel key={`agenda-${managementTarget.destination}-${managementTarget.id}`} agenda={agenda} readOnly={!canEditIncidents} onOpen={openAgendaCase} scope={{ kind: managementTarget.destination, id: managementTarget.id }} />
          </section>
        </div>
      )}
    </section>
  );
}
