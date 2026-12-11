import { useId, useMemo, useState } from "react";
import {
  formatClockShort,
  formatDataAge,
  formatDurationSigned,
  formatLocalTimeWithTz,
} from "../engine/math";
import type {
  ConjunctionAlert,
  HealthFeedEvaluationResult,
  RiskTier,
  ScreeningPriority,
  TelemetryRecordInput,
} from "../types/api";

export interface DashboardFilterConfig {
  maxWindowHours: number;
  maxMissKm: number;
  minRelSpeedKmS: number;
}

interface AlertsSidebarProps {
  alerts: ConjunctionAlert[];
  selectedAlertId: string | null;
  clockOffsetS: number;
  windowStartUtc: string;
  isFictional: boolean;
  onSelectAlert: (alertId: string) => void;
  showAllCatalog: boolean;
  onToggleShowAllCatalog: () => void;
  objectCount: number;
  filterConfig: DashboardFilterConfig;
  onFilterConfigChange: (next: DashboardFilterConfig) => void;
  healthResult: HealthFeedEvaluationResult;
  acknowledgedHealthIds: Set<string>;
  onAcknowledgeHealthAlert: (id: string) => void;
  onFocusHealthSatellite: (objectId: string) => void;
  onSubmitTestTelemetry: (record: TelemetryRecordInput) => void;
  onDisconnectTestTelemetry: () => void;
  onCollapse?: () => void;
}

const TIER_META: Record<RiskTier, { label: string; symbol: string; cls: string }> = {
  PROVEN_HIGH_RISK: { label: "Proven High Risk", symbol: "▲", cls: "badge-critical" },
  UNCERTAIN_REVIEW: { label: "Uncertain · Review", symbol: "◆", cls: "badge-uncertain" },
  ELEVATED: { label: "Elevated Watch", symbol: "●", cls: "badge-elevated" },
  LOW_RISK: { label: "Low Risk", symbol: "○", cls: "badge-low" },
  SAFE_CROSSING: { label: "Safe Crossing", symbol: "✓", cls: "badge-safe" },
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
  clockOffsetS,
  windowStartUtc,
  isFictional,
  onSelectAlert,
  showAllCatalog,
  onToggleShowAllCatalog,
  objectCount,
  filterConfig,
  onFilterConfigChange,
  healthResult,
  acknowledgedHealthIds,
  onAcknowledgeHealthAlert,
  onFocusHealthSatellite,
  onSubmitTestTelemetry,
  onDisconnectTestTelemetry,
  onCollapse,
}: AlertsSidebarProps) {
  const [tierFilter, setTierFilter] = useState<"all" | "urgent">("all");
  const [telSat, setTelSat] = useState("TLE-25544");
  const [telParam, setTelParam] = useState("Bus Battery Voltage");
  const [telVal, setTelVal] = useState("22.4");
  const [telUnit, setTelUnit] = useState("V");
  const [telMin, setTelMin] = useState("26.0");
  const [telMax, setTelMax] = useState("32.0");
  const [telCause, setTelCause] = useState("");
  const [telLifetimeMin, setTelLifetimeMin] = useState("60");

  const missInputId = useId();
  const speedInputId = useId();

  const currentClockIso = useMemo(() => {
    const ms = Date.parse(windowStartUtc) + clockOffsetS * 1000;
    return Number.isFinite(ms) ? new Date(ms).toISOString().replace(".000Z", "Z") : windowStartUtc;
  }, [clockOffsetS, windowStartUtc]);

  const filteredAlerts = useMemo(() => {
    return alerts.filter((a) => {
      if (a.time_to_tca_hours > filterConfig.maxWindowHours) return false;
      if (a.min_separation_km > filterConfig.maxMissKm) return false;
      if (a.relative_speed_km_s < filterConfig.minRelSpeedKmS) return false;
      if (tierFilter === "urgent") {
        return (
          a.risk_tier === "PROVEN_HIGH_RISK" ||
          a.risk_tier === "UNCERTAIN_REVIEW" ||
          a.risk_tier === "ELEVATED"
        );
      }
      return true;
    });
  }, [alerts, filterConfig, tierFilter]);

  const handleInjectTelemetry = (e: React.FormEvent) => {
    e.preventDefault();
    const obsMs = Date.parse(currentClockIso);
    const lifetimeMs = Math.max(1, Number(telLifetimeMin) || 60) * 60_000;
    const satMap: Record<string, { name: string; norad: number | null }> = {
      "TLE-25544": { name: "ISS (ZARYA)", norad: 25544 },
      "TLE-42063": { name: "SENTINEL-2B", norad: 42063 },
      "CIVSAT-1": { name: "CIVSAT-1 (TerraWatch)", norad: null },
    };
    const meta = satMap[telSat] ?? { name: telSat, norad: null };
    onSubmitTestTelemetry({
      object_id: telSat,
      norad_id: meta.norad,
      satellite_name: meta.name,
      parameter_name: telParam.trim() || "Telemetry Parameter",
      measured_value: Number(telVal),
      unit: telUnit.trim() || "units",
      permitted_min: telMin.trim() !== "" ? Number(telMin) : null,
      permitted_max: telMax.trim() !== "" ? Number(telMax) : null,
      observation_utc: new Date(obsMs).toISOString().replace(".000Z", "Z"),
      expires_utc: new Date(obsMs + lifetimeMs).toISOString().replace(".000Z", "Z"),
      source: "Test Telemetry Simulator (Operator Feed Simulation)",
      operator_cause: telCause.trim() ? telCause.trim() : null,
      is_test_simulated: true,
    });
  };

  const isStrictDefault =
    filterConfig.maxWindowHours === 24 &&
    filterConfig.maxMissKm === 1 &&
    filterConfig.minRelSpeedKmS === 1;

  return (
    <aside className="glass-panel panel panel-left" aria-label="Alerts and Health Feed">
      <div className="panel-header">
        <div>
          <h2>Alerts &amp; Telemetry</h2>
          <p className="panel-sub">
            {filteredAlerts.length}/{alerts.length} passes · {objectCount} objects
          </p>
        </div>
        <div className="header-btn-pair">
          <div className="filter-pills" role="group" aria-label="Severity filter">
            <button
              type="button"
              className={`pill-btn ${tierFilter === "all" ? "is-active" : ""}`}
              aria-pressed={tierFilter === "all"}
              onClick={() => setTierFilter("all")}
            >
              All ({alerts.length})
            </button>
            <button
              type="button"
              className={`pill-btn ${tierFilter === "urgent" ? "is-active" : ""}`}
              aria-pressed={tierFilter === "urgent"}
              onClick={() => setTierFilter("urgent")}
            >
              Priority
            </button>
          </div>
          {onCollapse && (
            <button
              type="button"
              className="glass-icon-btn"
              onClick={onCollapse}
              aria-label="Collapse alerts drawer"
              title="Collapse drawer to view more of Earth"
            >
              «
            </button>
          )}
        </div>
      </div>

      {/* Labelled Dashboard Display Criteria Box (Section 5A) */}
      <div className="display-filter-box" role="region" aria-label="Published close approach filter">
        <div className="filter-box-top">
          <strong>Display Filter</strong>
          <div className="filter-preset-pills">
            <button
              type="button"
              className={`pill-btn btn-xs ${isStrictDefault ? "is-active" : ""}`}
              aria-pressed={isStrictDefault}
              onClick={() =>
                onFilterConfigChange({ maxWindowHours: 24, maxMissKm: 1, minRelSpeedKmS: 1 })
              }
            >
              24h · ≤1 km · ≥1 km/s
            </button>
            <button
              type="button"
              className={`pill-btn btn-xs ${filterConfig.maxMissKm >= 150 ? "is-active" : ""}`}
              aria-pressed={filterConfig.maxMissKm >= 150}
              onClick={() =>
                onFilterConfigChange({ maxWindowHours: 24, maxMissKm: 150, minRelSpeedKmS: 1 })
              }
            >
              Catalog ≤150 km
            </button>
          </div>
        </div>
        <div className="filter-inputs-inline">
          <label htmlFor={missInputId}>
            Miss ≤
            <input
              id={missInputId}
              type="number"
              min={0.1}
              max={500}
              step={0.5}
              value={filterConfig.maxMissKm}
              onChange={(e) =>
                onFilterConfigChange({
                  ...filterConfig,
                  maxMissKm: Math.max(0.1, Number(e.target.value) || 1),
                })
              }
            />
            km
          </label>
          <label htmlFor={speedInputId}>
            Speed ≥
            <input
              id={speedInputId}
              type="number"
              min={0}
              max={20}
              step={0.5}
              value={filterConfig.minRelSpeedKmS}
              onChange={(e) =>
                onFilterConfigChange({
                  ...filterConfig,
                  minRelSpeedKmS: Math.max(0, Number(e.target.value) || 0),
                })
              }
            />
            km/s
          </label>
        </div>
        <p className="filter-disclaimer">
          Display criteria only — not proof of collision.
        </p>
      </div>

      {/* Type B: Spacecraft Health Issue Feed (Section 5B) */}
      <section className="health-section" aria-label="Spacecraft Health Issues">
        <div className="health-header-row">
          <h3>Spacecraft Health Issues</h3>
          <span
            className={`sev-pill ${
              healthResult.active_alerts.some((h) => h.severity === "RED")
                ? "sev-red"
                : healthResult.active_alerts.length > 0
                  ? "sev-amber"
                  : "sev-cyan"
            }`}
          >
            {healthResult.feed_status === "DISCONNECTED" || healthResult.feed_status === "EMPTY"
              ? "● Disconnected"
              : healthResult.active_alerts.length > 0
                ? `▲ ${healthResult.active_alerts.length} Active`
                : "◆ Feed Idle"}
          </span>
        </div>

        <p className="health-status-note">
          {healthResult.feed_status === "DISCONNECTED" || healthResult.feed_status === "EMPTY"
            ? "Health data unavailable — empty or disconnected telemetry never indicates confirmed spacecraft health."
            : healthResult.status_message}
        </p>

        {healthResult.active_alerts.map((h) => {
          const acked = acknowledgedHealthIds.has(h.health_alert_id);
          return (
            <article
              key={h.health_alert_id}
              className={`health-card ${h.severity === "RED" ? "is-red" : "is-amber"} ${
                acked ? "is-acked" : ""
              }`}
            >
              <div className="health-card-top">
                <span className={`tier-badge ${h.severity === "RED" ? "badge-critical" : "badge-uncertain"}`}>
                  <span aria-hidden="true">{h.severity === "RED" ? "▲" : "◆"}</span>{" "}
                  {h.is_test_simulated ? "Test Telemetry · " : ""}
                  {h.update_status === "MATERIAL_WORSENED" ? "Worsened" : "Health Alert"}
                </span>
                <button
                  type="button"
                  className="pill-btn btn-xs"
                  onClick={() => onAcknowledgeHealthAlert(h.health_alert_id)}
                  aria-pressed={acked}
                >
                  {acked ? "✓ Acknowledged" : "Acknowledge"}
                </button>
              </div>
              <div className="alert-name">
                {h.satellite_name} {h.norad_id ? `(NORAD ${h.norad_id})` : ""}
              </div>
              <p className="health-detail-line">
                <strong>Problem:</strong> {h.problem}
              </p>
              <p className="health-detail-line">
                <strong>Measured:</strong> {h.measured_value} {h.unit} (Permitted: {h.permitted_range_label})
              </p>
              <p className="health-detail-line">
                <strong>Cause:</strong> {h.cause_display}
              </p>
              <p className="panel-sub">
                Obs: {h.observation_utc} ({formatLocalTimeWithTz(h.observation_utc)}) · Expires:{" "}
                {h.expires_utc.slice(11, 19)}Z
              </p>
              <p className="panel-sub">Source: {h.source}</p>
              <button
                type="button"
                className="glass-btn btn-xs"
                onClick={() => onFocusHealthSatellite(h.object_id)}
              >
                Focus satellite
              </button>
            </article>
          );
        })}

        <details className="test-telemetry-disclosure">
          <summary>Test Telemetry Simulator (Operator Feed)</summary>
          <form onSubmit={handleInjectTelemetry} className="telemetry-test-form">
            <div className="tel-grid">
              <label>
                Satellite
                <select value={telSat} onChange={(e) => setTelSat(e.target.value)}>
                  <option value="TLE-25544">ISS (ZARYA) · 25544</option>
                  <option value="TLE-42063">SENTINEL-2B · 42063</option>
                  <option value="CIVSAT-1">CIVSAT-1 (TerraWatch)</option>
                </select>
              </label>
              <label>
                Parameter
                <input value={telParam} onChange={(e) => setTelParam(e.target.value)} required />
              </label>
              <label>
                Measured Value ({telUnit})
                <input
                  type="number"
                  step="any"
                  value={telVal}
                  onChange={(e) => setTelVal(e.target.value)}
                  required
                />
              </label>
              <label>
                Permitted Min / Max
                <div className="tel-minmax">
                  <input
                    type="number"
                    step="any"
                    aria-label="Permitted min"
                    value={telMin}
                    onChange={(e) => setTelMin(e.target.value)}
                  />
                  <input
                    type="number"
                    step="any"
                    aria-label="Permitted max"
                    value={telMax}
                    onChange={(e) => setTelMax(e.target.value)}
                  />
                </div>
              </label>
              <label>
                Unit
                <input value={telUnit} onChange={(e) => setTelUnit(e.target.value)} required />
              </label>
              <label>
                TTL (minutes)
                <input
                  type="number"
                  min={1}
                  max={1440}
                  value={telLifetimeMin}
                  onChange={(e) => setTelLifetimeMin(e.target.value)}
                />
              </label>
            </div>
            <label className="tel-cause-label">
              Operator-reported cause (leave blank for &ldquo;Cause under investigation&rdquo;)
              <input
                type="text"
                placeholder="Optional operator cause..."
                value={telCause}
                onChange={(e) => setTelCause(e.target.value)}
              />
            </label>
            <div className="tel-actions">
              <button type="submit" className="btn-primary btn-xs">
                Inject Test Telemetry at {formatClockShort(windowStartUtc, clockOffsetS)}
              </button>
              <button
                type="button"
                className="btn-ghost btn-xs"
                onClick={onDisconnectTestTelemetry}
              >
                Disconnect Feed
              </button>
            </div>
          </form>
        </details>
      </section>

      {/* Catalog Trail Overlay Toggle */}
      <div className="catalog-toggle-row">
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={showAllCatalog}
            onChange={onToggleShowAllCatalog}
          />
          <span>Draw orbit trails for all {objectCount} objects</span>
        </label>
      </div>

      {/* Type A: Conjunction Alerts */}
      <h3 className="section-mini-title">
        {isFictional ? "Fictional Scenario Encounters" : "Published Close Approaches"}
      </h3>
      <ul className="alerts-list">
        {filteredAlerts.map((alert) => {
          const isSelected = alert.alert_id === selectedAlertId;
          const tier = TIER_META[alert.risk_tier];
          const rankDiffers = alert.adaptive_rank !== alert.distance_baseline_rank;
          const priorityText = PRIORITY_LABELS[alert.screening_priority];
          const deltaS = clockOffsetS - alert.tca_offset_s;
          const countdownText =
            Math.abs(Math.round(deltaS)) === 0
              ? "At closest approach (00:00:00)"
              : deltaS < 0
                ? `In ${formatDurationSigned(deltaS).slice(1)}`
                : `+${formatDurationSigned(deltaS).slice(1)} since TCA`;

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

                <div className="alert-pair-kind">
                  {alert.alert_kind === "PUBLISHED_CONJUNCTION"
                    ? "Published SGP4 Prediction"
                    : alert.alert_kind === "SAFE_CROSSING"
                      ? "Fictional Safe Crossing"
                      : "Fictional Simulation"}
                </div>

                <div className="alert-name">
                  {alert.primary_name || alert.primary_id} vs {alert.secondary_name}
                </div>
                <div className="alert-meta-line">
                  <span>{alert.tca_utc.slice(11, 19)}Z</span>
                  <span>{alert.min_separation_km.toFixed(3)} km</span>
                  <span>{alert.relative_speed_km_s.toFixed(2)} km/s rel</span>
                </div>

                <div className="alert-countdown-line">{countdownText}</div>

                <div className="alert-pc-line">
                  <strong className={alert.pc_status === "UNAVAILABLE" ? "pc-unavail" : "pc-sim"}>
                    {alert.pc_label}
                  </strong>
                  <span className="freshness-chip">
                    {!isFictional || alert.alert_kind === "PUBLISHED_CONJUNCTION"
                      ? formatDataAge(alert.epoch_utc)
                      : alert.data_freshness_label}
                  </span>
                </div>

                {priorityText && <div className="priority-chip">{priorityText}</div>}
              </button>
            </li>
          );
        })}
        {filteredAlerts.length === 0 && (
          <li className="empty-state">
            0 passes match ≤ {filterConfig.maxMissKm} km &amp; ≥ {filterConfig.minRelSpeedKmS} km/s in this view.
            Switch to <strong>Catalog ≤150 km</strong> or open <strong>Try a simulated encounter</strong> to inspect critical maneuvers.
          </li>
        )}
      </ul>
    </aside>
  );
}
