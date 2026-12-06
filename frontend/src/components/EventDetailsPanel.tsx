import { interpolateSeparationKm } from "../engine/math";
import type {
  AvoidanceAnalysis,
  CatalogObject,
  ConjunctionAlert,
  ManeuverOption,
  TrackingVariant,
  VariantComparisonRow,
} from "../types/api";

interface EventDetailsPanelProps {
  alert: ConjunctionAlert | null;
  secondaryObject: CatalogObject | null;
  avoidance: AvoidanceAnalysis;
  variantComparison: VariantComparisonRow[];
  activeVariant: TrackingVariant;
  selectedOptionId: string | null;
  clockOffsetS: number;
  onSelectOption: (optionId: string) => void;
  onSelectVariant: (variant: TrackingVariant) => void;
  onFlyToEncounter: () => void;
}

export function EventDetailsPanel({
  alert,
  secondaryObject,
  avoidance,
  variantComparison,
  activeVariant,
  selectedOptionId,
  clockOffsetS,
  onSelectOption,
  onSelectVariant,
  onFlyToEncounter,
}: EventDetailsPanelProps) {
  if (!alert) {
    return (
      <aside className="panel panel-right" aria-label="Event Details">
        <div className="empty-state">Select a screened encounter to inspect telemetry, risk drivers, and avoidance comparisons.</div>
      </aside>
    );
  }

  const liveSep = interpolateSeparationKm(alert.separation_series, clockOffsetS);

  return (
    <aside className="panel panel-right" aria-label="Event Details and Avoidance Analysis">
      <section className="detail-section">
        <div className="detail-header-row">
          <div>
            <h2>{alert.secondary_name}</h2>
            <p className="panel-sub">
              {alert.secondary_type} · {secondaryObject?.propagation_model ?? "SGP4"} · {alert.source}
            </p>
          </div>
          <button type="button" className="btn-secondary btn-sm" onClick={onFlyToEncounter}>
            Encounter View
          </button>
        </div>

        <dl className="metric-grid">
          <div className="metric-cell">
            <dt>Current Separation</dt>
            <dd>{liveSep !== null ? `${liveSep.toFixed(3)} km` : "—"}</dd>
          </div>
          <div className="metric-cell">
            <dt>Min Separation (TCA)</dt>
            <dd>{alert.min_separation_km.toFixed(4)} km</dd>
          </div>
          <div className="metric-cell">
            <dt>Relative Speed</dt>
            <dd>{alert.relative_speed_km_s.toFixed(3)} km/s</dd>
          </div>
          <div className="metric-cell">
            <dt>Time to TCA</dt>
            <dd>{alert.time_to_tca_hours.toFixed(2)} h ({alert.tca_utc.slice(11, 19)}Z)</dd>
          </div>
          <div className="metric-cell">
            <dt>Collision Probability</dt>
            <dd className={alert.pc_status === "UNAVAILABLE" ? "pc-unavail" : "pc-sim"}>
              {alert.pc_label}
            </dd>
          </div>
          <div className="metric-cell">
            <dt>State Epoch &amp; Freshness</dt>
            <dd>{alert.data_freshness_label}</dd>
          </div>
        </dl>

        {alert.crossing_geometry_note && (
          <div className="callout callout-safe" role="note">
            <strong>Equal-UTC Crossing Verification:</strong> {alert.crossing_geometry_note}
          </div>
        )}
      </section>

      <section className="detail-section">
        <h3>Adaptive Rank &amp; Risk Drivers</h3>
        <p className="rank-compare-note">
          DebrisWatch Rank <strong>#{alert.adaptive_rank}</strong> vs Distance-Only Baseline{" "}
          <strong>#{alert.distance_baseline_rank}</strong> · Confidence: <strong>{alert.data_confidence}</strong>
        </p>
        <ul className="driver-list">
          {alert.rank_drivers.map((drv, i) => (
            <li key={i}>{drv}</li>
          ))}
        </ul>
      </section>

      {variantComparison.length > 0 && (
        <section className="detail-section">
          <h3>Tracking Robustness Matrix</h3>
          <div
            className="table-wrapper"
            tabIndex={0}
            role="region"
            aria-labelledby="robustness-table-caption"
          >
            <table className="data-table">
              <caption id="robustness-table-caption">
                Recomputed primary encounter metrics across tracking quality variants (click row to replay)
              </caption>
              <thead>
                <tr>
                  <th scope="col">Variant</th>
                  <th scope="col">Sep (km)</th>
                  <th scope="col">Pc / Status</th>
                  <th scope="col">Rank</th>
                  <th scope="col">Recommended Burn</th>
                </tr>
              </thead>
              <tbody>
                {variantComparison.map((row) => {
                  const isCurr = row.variant === activeVariant;
                  return (
                    <tr
                      key={row.variant}
                      className={isCurr ? "is-active-row" : ""}
                      onClick={() => onSelectVariant(row.variant)}
                    >
                      <th scope="row">
                        <button
                          type="button"
                          className="table-row-btn"
                          onClick={() => onSelectVariant(row.variant)}
                          aria-pressed={isCurr}
                        >
                          {row.variant.toUpperCase()}
                        </button>
                      </th>
                      <td>{row.min_separation_km.toFixed(3)}</td>
                      <td>{row.pc_label.replace("Simulated Pc: ", "")}</td>
                      <td>#{row.adaptive_rank ?? "—"}</td>
                      <td>{row.recommended_option_label.replace("Option ", "")}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {variantComparison.find((r) => r.variant === activeVariant)?.change_explanation && (
            <p className="variant-explain">
              <strong>{activeVariant.toUpperCase()} impact:</strong>{" "}
              {variantComparison.find((r) => r.variant === activeVariant)?.change_explanation}
            </p>
          )}
        </section>
      )}

      <section id="avoidance-comparison" className="detail-section">
        <h3>Simulated Avoidance Comparison</h3>
        {!avoidance.supported ? (
          <div className="callout callout-info">
            <strong>Simulated avoidance disabled:</strong> {avoidance.unavailable_reason}
          </div>
        ) : (
          <>
            <div
              className={`callout ${avoidance.recommended_option_id ? "callout-rec" : "callout-warn"}`}
              role="status"
            >
              <strong>{avoidance.recommended_option_id ? "Recommended:" : "Hold / Review Required:"}</strong>{" "}
              {avoidance.recommendation_summary}
            </div>
            <p className="criterion-line">{avoidance.criterion_summary}</p>

            <div className="maneuver-list">
              {avoidance.options.map((opt: ManeuverOption) => {
                const isSelected = opt.option_id === selectedOptionId;
                const statusLabel =
                  opt.status === "RECOMMENDED"
                    ? "★ RECOMMENDED"
                    : opt.status === "QUALIFIES"
                      ? "✓ QUALIFIES"
                      : "✕ REJECTED";
                const statusCls =
                  opt.status === "RECOMMENDED"
                    ? "badge-safe"
                    : opt.status === "QUALIFIES"
                      ? "badge-elevated"
                      : "badge-critical";

                return (
                  <button
                    type="button"
                    key={opt.option_id}
                    className={`maneuver-card ${isSelected ? "is-selected" : ""}`}
                    onClick={() => onSelectOption(opt.option_id)}
                    aria-pressed={isSelected}
                  >
                    <div className="maneuver-top">
                      <strong>{opt.label}</strong>
                      <span className={`tier-badge ${statusCls}`}>{statusLabel}</span>
                    </div>
                    <p className="maneuver-desc">{opt.description}</p>
                    <div className="maneuver-metrics">
                      <span>Sep: <strong>{opt.post_min_separation_km.toFixed(3)} km</strong></span>
                      <span>{opt.post_pc_label}</span>
                      <span>
                        Δv (fuel proxy): <strong>{opt.delta_v_magnitude_m_s.toFixed(2)} m/s</strong> ({opt.fuel_proxy_pct}%)
                      </span>
                      <span>
                        Clearance: <strong>{opt.sigma_clearance_ratio !== null ? `${opt.sigma_clearance_ratio.toFixed(1)}σ` : "N/A"}</strong>
                      </span>
                    </div>
                    <div className="maneuver-impact">Mission: {opt.mission_impact}</div>
                    {opt.rejection_reasons.length > 0 && (
                      <ul className="rejection-list">
                        {opt.rejection_reasons.map((r, idx) => (
                          <li key={idx}>{r}</li>
                        ))}
                      </ul>
                    )}
                  </button>
                );
              })}
            </div>
          </>
        )}
      </section>
    </aside>
  );
}
