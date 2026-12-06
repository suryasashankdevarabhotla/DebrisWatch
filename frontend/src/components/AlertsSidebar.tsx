import { useMemo, useState } from "react";
import type { ConjunctionAlert, RiskTier, ScreeningPriority } from "../types/api";

interface AlertsSidebarProps {
  alerts: ConjunctionAlert[];
  selectedAlertId: string | null;
  onSelectAlert: (alertId: string) => void;
  showAllCatalog: boolean;
  onToggleShowAllCatalog: () => void;
  objectCount: number;
}

const TIER_META: Record<RiskTier, { label: string; symbol: string; cls: string }> = {
  PROVEN_HIGH_RISK: { label: "Proven High Risk", symbol: "▲", cls: "badge-critical" },
  UNCERTAIN_REVIEW: { label: "Uncertain · Review", symbol: "◆", cls: "badge-uncertain" },
  ELEVATED: { label: "Elevated Watch", symbol: "●", cls: "badge-elevated" },
  LOW_RISK: { label: "Low Risk", symbol: "○", cls: "badge-low" },
  SAFE_CROSSING: { label: "Safe Phased Crossing", symbol: "✓", cls: "badge-safe" },
};

const PRIORITY_LABELS: Record<ScreeningPriority, string> = {
  CRITICAL_REVIEW: "Priority: Critical Review",
  ELEVATED_REVIEW: "Priority: Elevated Review",
  ROUTINE_WATCH: "Priority: Routine Watch",
  NOT_APPLICABLE: "",
};

export function AlertsSidebar({
  alerts,
  selectedAlertId,
  onSelectAlert,
  showAllCatalog,
  onToggleShowAllCatalog,
  objectCount,
}: AlertsSidebarProps) {
  const [filter, setFilter] = useState<"all" | "urgent">("all");

  const filteredAlerts = useMemo(() => {
    if (filter === "urgent") {
      return alerts.filter(
        (a) =>
          a.risk_tier === "PROVEN_HIGH_RISK" ||
          a.risk_tier === "UNCERTAIN_REVIEW" ||
          a.risk_tier === "ELEVATED"
      );
    }
    return alerts;
  }, [alerts, filter]);

  return (
    <aside className="panel panel-left" aria-label="Ranked Conjunction Alerts">
      <div className="panel-header">
        <div>
          <h2>Ranked Alerts</h2>
          <p className="panel-sub">
            {alerts.length} screened · {objectCount} tracked objects
          </p>
        </div>
        <div className="filter-pills" role="group" aria-label="Filter alerts">
          <button
            type="button"
            className={`pill-btn ${filter === "all" ? "is-active" : ""}`}
            aria-pressed={filter === "all"}
            onClick={() => setFilter("all")}
          >
            All ({alerts.length})
          </button>
          <button
            type="button"
            className={`pill-btn ${filter === "urgent" ? "is-active" : ""}`}
            aria-pressed={filter === "urgent"}
            onClick={() => setFilter("urgent")}
          >
            Priority
          </button>
        </div>
      </div>

      <div className="catalog-toggle-row">
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={showAllCatalog}
            onChange={onToggleShowAllCatalog}
          />
          <span>Show all {objectCount} orbit trails &amp; extra labels</span>
        </label>
      </div>

      <ul className="alerts-list">
        {filteredAlerts.map((alert) => {
          const isSelected = alert.alert_id === selectedAlertId;
          const tier = TIER_META[alert.risk_tier];
          const rankDiffers = alert.adaptive_rank !== alert.distance_baseline_rank;
          const priorityText = PRIORITY_LABELS[alert.screening_priority];

          return (
            <li key={alert.alert_id}>
              <button
                type="button"
                className={`alert-card ${isSelected ? "is-selected" : ""}`}
                onClick={() => onSelectAlert(alert.alert_id)}
                aria-current={isSelected ? "true" : undefined}
              >
                <div className="alert-card-top">
                  <span className="rank-chip">
                    Rank #{alert.adaptive_rank}
                    {rankDiffers && (
                      <span className="baseline-diff" title="Distance-only baseline rank">
                        (Dist #{alert.distance_baseline_rank})
                      </span>
                    )}
                  </span>
                  <span className={`tier-badge ${tier.cls}`}>
                    <span aria-hidden="true">{tier.symbol}</span> {tier.label}
                  </span>
                </div>

                <div className="alert-name">{alert.secondary_name}</div>
                <div className="alert-meta-line">
                  <span>{alert.secondary_type}</span>
                  <span>TCA +{alert.time_to_tca_hours.toFixed(2)} h</span>
                  <span>{alert.min_separation_km.toFixed(3)} km</span>
                </div>

                <div className="alert-pc-line">
                  <strong className={alert.pc_status === "UNAVAILABLE" ? "pc-unavail" : "pc-sim"}>
                    {alert.pc_label}
                  </strong>
                  <span className="freshness-chip">{alert.data_freshness_label}</span>
                </div>

                {priorityText && <div className="priority-chip">{priorityText}</div>}
              </button>
            </li>
          );
        })}
        {filteredAlerts.length === 0 && (
          <li className="empty-state">No alerts match this filter in the current window.</li>
        )}
      </ul>
    </aside>
  );
}
