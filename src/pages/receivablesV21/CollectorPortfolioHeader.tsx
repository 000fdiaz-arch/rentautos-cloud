import { portfolioLabel, DEFAULT_COLLECTOR_PORTFOLIOS, type PortfolioScope, type CollectorPortfolios } from "./collectorPortfolio";
import "./collectorPortfolio.css";
import type { ReactNode } from "react";

export function CollectorPortfolioHeader({ scope, isAdmin, onChange, onClearManagement, clearDisabled, config = DEFAULT_COLLECTOR_PORTFOLIOS, onOrganize, localContactCopy = false, agingReport }: {
  scope: PortfolioScope; isAdmin: boolean; onChange: (scope: PortfolioScope) => void;
  onClearManagement?: () => void; clearDisabled?: boolean;
  config?: CollectorPortfolios; onOrganize?: () => void;
  localContactCopy?: boolean;
  agingReport?: ReactNode;
}) {
  return <div className="ar-collector-portfolio" aria-label="Cartera de cobranza">
    <span>{isAdmin ? "Cartera" : "Tu cartera"}</span>
    {isAdmin ? <div className="ar-collector-portfolio-options" role="group" aria-label="Seleccionar cartera">
      {["all", ...config.collectors.map(row => row.id)].map(value => <button type="button" key={value}
        aria-pressed={scope === value} onClick={() => onChange(value)}
        title={portfolioLabel(value, config)}>{value === "all" ? "Todos" : portfolioLabel(value, config)}</button>)}
    </div> : <strong>{portfolioLabel(scope, config)}</strong>}
    {agingReport}
    {onOrganize ? <button type="button" className="ar-organize-portfolios" onClick={onOrganize}>Organizar carteras</button> : null}
    {onClearManagement ? <button type="button" className="ar-clear-management" onClick={onClearManagement} disabled={clearDisabled}
      title={scope !== "all" ? "Selecciona Todos para limpiar la gestión general." : localContactCopy ? "Desmarcar solo los checks de esta copia local" : "Limpiar estados y checklist de gestión"}>{localContactCopy ? "Limpiar checks de prueba" : "Limpiar gestión"}</button> : null}
  </div>;
}
