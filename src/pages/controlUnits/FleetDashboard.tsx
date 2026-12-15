import { memo } from "react";
import type { FleetPieSlice } from "./controlUnitsRules";

type Props = {
  kpiTotal: number;
  pieData: { slices: FleetPieSlice[]; total: number };
  statusFilter: string;
  onStatusFilterChange: (updater: string | ((current: string) => string)) => void;
};

export const FleetDashboard = memo(function FleetDashboard({
  kpiTotal,
  pieData,
  statusFilter,
  onStatusFilterChange
}: Props) {
  return (
    <div className="summary-grid fleet-summary-grid">
      <article className="fleet-overview">
        <div className="fleet-overview-heading">
          <div><span>Total de autos</span><strong>{kpiTotal}</strong></div>
          <p className="hint">Selecciona un estado para consultar sus autos y documentos.</p>
        </div>
        <div className="fleet-dashboard-layout">
          <div className="fleet-chart-wrap">
            <svg className="fleet-chart" viewBox="0 0 240 240" role="img" aria-label="Distribución de estados de flota">
              <circle cx="120" cy="120" r="92" fill="#eaf0ed" />
              {pieData.slices.map((slice) => {
                const active = statusFilter === slice.key;
                return (
                  pieData.slices.length === 1 ? <circle key={slice.key} cx="120" cy="120" r="92" fill={slice.color} style={{ cursor: "pointer" }} onClick={() => onStatusFilterChange((current) => current === slice.key ? "all" : slice.key)} /> : <path
                    key={slice.key}
                    d={slice.path}
                    fill={slice.color}
                    stroke={active ? "#0f172a" : "#ffffff"}
                    strokeWidth={active ? 3 : 1.5}
                    opacity={statusFilter === "all" || active ? 1 : 0.35}
                    style={{ cursor: "pointer" }}
                    onClick={() => onStatusFilterChange((current) => current === slice.key ? "all" : slice.key)}
                  />
                );
              })}
              <circle cx="120" cy="120" r="46" fill="#ffffff" />
              <text x="120" y="113" textAnchor="middle" fontSize="12" fill="#64748b">Autos</text>
              <text x="120" y="132" textAnchor="middle" fontSize="20" fontWeight="700" fill="#0f172a">{pieData.total}</text>
            </svg>
          </div>
          <div className="fleet-status-list" aria-label="Filtrar autos por estado">
            <button
              type="button"
              className={`button ghost small fleet-status-filter ${statusFilter === "all" ? "cash-tab-active" : ""}`}
              aria-pressed={statusFilter === "all"}
              onClick={() => onStatusFilterChange("all")}
            >
              Ver todos
            </button>
            {pieData.slices.map((slice) => (
              <button
                key={slice.key}
                type="button"
                className={`button ghost small fleet-status-filter ${statusFilter === slice.key ? "cash-tab-active" : ""}`}
                aria-pressed={statusFilter === slice.key}
                onClick={() => onStatusFilterChange((current) => (current === slice.key ? "all" : slice.key))}
              >
                <span className="fleet-status-filter-label">
                  <span className="fleet-color-dot" style={{ background: slice.color }} />
                  {slice.label}
                </span>
                <span className="fleet-status-filter-value"><strong>{slice.count}</strong><small>{slice.percent.toFixed(1)}%</small></span>
                <span className="fleet-status-meter" aria-hidden="true"><i style={{ width: `${slice.percent}%`, background: slice.color }} /></span>
              </button>
            ))}
          </div>
        </div>
      </article>
    </div>
  );
});
