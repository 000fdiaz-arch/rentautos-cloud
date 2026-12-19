import { portfolioLabel, DEFAULT_COLLECTOR_PORTFOLIOS, type PortfolioScope, type CollectorPortfolios } from "./collectorPortfolio";
import "./collectorPortfolio.css";
import type { ReactNode } from "react";

export function CollectorPortfolioHeader({ scope, isAdmin, onChange, onClearManagement, clearDisabled, clearReason, config = DEFAULT_COLLECTOR_PORTFOLIOS, onOrganize, localContactCopy = false, agingReport, searchControl, sundayControl }: {
  scope: PortfolioScope; isAdmin: boolean; onChange: (scope: PortfolioScope) => void;
  onClearManagement?: () => void; clearDisabled?: boolean; clearReason?: string;
  config?: CollectorPortfolios; onOrganize?: () => void;
  localContactCopy?: boolean;
  agingReport?: ReactNode;
  searchControl?: ReactNode;
  sundayControl?: ReactNode;
}) {
  return <div className="ar-collector-portfolio" aria-label="Cartera de cobranza">
    <span>{isAdmin ? "Cartera" : "Tu cartera"}</span>
    {isAdmin ? <div className="ar-collector-portfolio-options" role="group" aria-label="Seleccionar cartera">
      {["all", ...config.collectors.map(row => row.id)].map(value => <button type="button" key={value}
        aria-pressed={scope === value} onClick={() => onChange(value)}
        title={portfolioLabel(value, config)}>{value === "all" ? "Todos" : portfolioLabel(value, config)}</button>)}
    </div> : <strong>{portfolioLabel(scope, config)}</strong>}
    {sundayControl}
    {searchControl}
    {agingReport}
    {onOrganize ? <button type="button" className="ar-organize-portfolios" onClick={onOrganize}>Organizar carteras</button> : null}
    {onClearManagement ? <button type="button" className="ar-clear-management" onClick={onClearManagement} disabled={clearDisabled}
      title={clearReason || (localContactCopy ? "Desmarcar solo los checks de esta copia local" : scope === "all" ? "Limpiar estados y checklist de todas las carteras" : `Limpiar solo la gestión de ${portfolioLabel(scope, config)}`)}>{localContactCopy ? "Limpiar checks de prueba" : "Limpiar gestión"}</button> : null}
    {onClearManagement && clearReason ? <span role="status" className="ar-clear-management-reason">{clearReason}</span> : null}
  </div>;
}
