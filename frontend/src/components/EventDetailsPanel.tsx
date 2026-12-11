import {
  formatDataAge,
  formatDurationUnsigned,
  formatLocalTimeWithTz,
  formatUtcTime,
  interpolateSeparationKm,
} from "../engine/math";
import { CostEstimator } from "./CostEstimator";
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
  windowStartUtc: string;
  onSelectOption: (optionId: string) => void;
  onSelectVariant: (variant: TrackingVariant) => void;
  onFlyToEncounter: () => void;
  onTrySimulatedEncounter?: () => void;
}

export function EventDetailsPanel({
  alert,
  secondaryObject,
  avoidance,
  variantComparison,
  activeVariant,
  selectedOptionId,
  clockOffsetS,
  windowStartUtc,
  onSelectOption,
  onSelectVariant,
  onFlyToEncounter,
  onTrySimulatedEncounter,
}: EventDetailsPanelProps) {
  if (!alert) {
    return (
      <aside className="glass-panel panel panel-right" aria-label="Event Details">
        <section className="detail-section">
          <h2>Investigate an Encounter</h2>
          <p className="empty-state">
            Select a close approach from Alerts, or expand the public display filter to inspect multi-pass predictions.
          </p>
          {onTrySimulatedEncounter && (
            <button type="button" className="btn-primary" onClick={onTrySimulatedEncounter}>
              Try a simulated encounter
            </button>
          )}
        </section>
        <CostEstimator reportedDamage={null} />
      </aside>
    );
  }

  const liveSep = interpolateSeparationKm(alert.separation_series, clockOffsetS);
  const deltaToTca = clockOffsetS - alert.tca_offset_s;
  const roundedDelta = Math.round(deltaToTca);

  let countdownLabel = "Countdown to closest approach";
  let countdownValue = formatDurationUnsigned(Math.abs(deltaToTca));
  if (roundedDelta === 0) {
    countdownLabel = "Closest approach status";
    countdownValue = "00:00:00 (At closest approach)";
  } else if (roundedDelta > 0) {
    countdownLabel = "Time since closest approach";
    countdownValue = `+${formatDurationUnsigned(deltaToTca)}`;
  } else {
    countdownValue = `-${formatDurationUnsigned(Math.abs(deltaToTca))}`;
  }

  const kindBadge =
    alert.alert_kind === "PUBLISHED_CONJUNCTION"
      ? { cls: "badge-uncertain", text: "Public Prediction · SGP4 (Pc unavailable)" }
      : alert.alert_kind === "SAFE_CROSSING"
        ? { cls: "badge-safe", text: "Fictional Safe Crossing · Phased Orbits" }
        : { cls: "badge-critical", text: "Fictional Simulation · Synthetic Scenario" };

  return (
    <aside className="glass-panel panel panel-right" aria-label="Event Details and Avoidance Analysis">
      <section className="detail-section">
        <div className="kind-banner-row">
          <span className={`tier-badge ${kindBadge.cls}`}>{kindBadge.text}</span>
        </div>

        <div className="detail-header-row">
          <div>
            <h2>
              {alert.primary_name || alert.primary_id} vs {alert.secondary_name}
            </h2>
            <p className="panel-sub">
              {alert.primary_norad_id ? `NORAD ${alert.primary_norad_id}` : alert.primary_id} vs{" "}
              {alert.secondary_norad_id ? `NORAD ${alert.secondary_norad_id}` : alert.secondary_id} ·{" "}
              {secondaryObject?.propagation_model ?? "SGP4"}
            </p>
            <p className="panel-sub">Source: {alert.source}</p>
          </div>
          <button type="button" className="btn-secondary btn-sm" onClick={onFlyToEncounter}>
            Encounter View
          </button>
        </div>

        <dl className="metric-grid">
          <div className="metric-cell metric-span-2">
            <dt title="Time of closest approach (TCA)">
              {countdownLabel} (UTC / Local)
            </dt>
            <dd>
              <span className="mono-strong">{countdownValue}</span>
              <span className="sub-utc-line">
                Predicted closest approach: {alert.tca_utc} · {formatLocalTimeWithTz(alert.tca_utc)}
              </span>
            </dd>
          </div>
          <div className="metric-cell">
            <dt>Current Separation</dt>
            <dd>{liveSep !== null ? `${liveSep.toFixed(3)} km` : "—"}</dd>
          </div>
          <div className="metric-cell">
            <dt>Predicted Miss Distance</dt>
            <dd>{alert.min_separation_km.toFixed(4)} km</dd>
          </div>
          <div className="metric-cell">
            <dt>Relative Speed (Pairwise)</dt>
            <dd>{alert.relative_speed_km_s.toFixed(3)} km/s</dd>
          </div>
          <div className="metric-cell">
            <dt>Collision Probability / Uncertainty</dt>
            <dd className={alert.pc_status === "UNAVAILABLE" ? "pc-unavail" : "pc-sim"}>
              {alert.pc_label}
            </dd>
          </div>
          <div className="metric-cell metric-span-2">
            <dt>Orbital-Data Age &amp; Freshness</dt>
            <dd>
              Epoch {alert.epoch_utc} ({formatDataAge(alert.epoch_utc)} · {alert.data_freshness_label})
            </dd>
          </div>
        </dl>

        {alert.passed_filter_reason && (
          <div className="callout callout-info" role="note">
            <strong>Why flagged by display filter:</strong> {alert.passed_filter_reason}
          </div>
        )}

        {alert.crossing_geometry_note && (
          <div className="callout callout-safe" role="note">
            <strong>Equal-UTC Crossing Verification:</strong> {alert.crossing_geometry_note}
          </div>
        )}
      </section>

      <section className="detail-section">
        <h3>Adaptive Rank &amp; Risk Evidence</h3>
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
          <h3>Tracking Robustness Comparison</h3>
          <div
            className="table-wrapper"
            tabIndex={0}
            role="region"
            aria-labelledby="robustness-table-caption"
          >
            <table className="data-table">
              <caption id="robustness-table-caption">
                Recomputed metrics for {alert.secondary_name} across tracking variants
              </caption>
              <thead>
                <tr>
                  <th scope="col">Variant</th>
                  <th scope="col">Sep (km)</th>
                  <th scope="col">Pc / Status</th>
                  <th scope="col">Rank</th>
                  <th scope="col">Recommended</th>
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
            <strong>No simulated manoeuvre active:</strong> {avoidance.unavailable_reason}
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

                const [dvR, dvT, dvN] = opt.delta_v_rtn_m_s;
                const burnClockDelta =
                  opt.burn_offset_s !== null && opt.burn_offset_s !== undefined
                    ? clockOffsetS - opt.burn_offset_s
                    : null;
                const burnTimingLabel =
                  burnClockDelta === null
                    ? "No thruster burn"
                    : burnClockDelta < 0
                      ? `Time until burn: ${formatDurationUnsigned(Math.abs(burnClockDelta))}`
                      : `Elapsed since burn: +${formatDurationUnsigned(burnClockDelta)}`;
                const sepDelta =
                  opt.separation_delta_km !== undefined
                    ? opt.separation_delta_km
                    : opt.post_min_separation_km - alert.min_separation_km;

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
                    {opt.delta_v_explanation && (
                      <p className="maneuver-physics">{opt.delta_v_explanation}</p>
                    )}

                    {opt.burn_utc && (
                      <div className="maneuver-timing-box">
                        <span>
                          Burn UTC: <strong>{opt.burn_utc}</strong> ({formatLocalTimeWithTz(opt.burn_utc)})
                        </span>
                        <span>
                          {burnTimingLabel}
                          {opt.lead_time_before_tca_s != null &&
                            ` · Lead time before original closest approach: ${formatDurationUnsigned(
                              opt.lead_time_before_tca_s
                            )}`}
                        </span>
                      </div>
                    )}

                    <div className="maneuver-metrics">
                      <span>
                        Resulting sep: <strong>{opt.post_min_separation_km.toFixed(3)} km</strong> (
                        {sepDelta >= 0 ? `+${sepDelta.toFixed(3)}` : sepDelta.toFixed(3)} km)
                      </span>
                      <span>{opt.post_pc_label}</span>
                      <span>
                        Total Δv: <strong>{opt.delta_v_magnitude_m_s.toFixed(2)} m/s</strong> ({opt.fuel_proxy_pct}% fuel budget)
                      </span>
                      <span>
                        RTN Δv: R {dvR >= 0 ? `+${dvR.toFixed(2)}` : dvR.toFixed(2)} · T{" "}
                        {dvT >= 0 ? `+${dvT.toFixed(2)}` : dvT.toFixed(2)} · N{" "}
                        {dvN >= 0 ? `+${dvN.toFixed(2)}` : dvN.toFixed(2)} m/s
                      </span>
                      <span>
                        Clearance:{" "}
                        <strong>
                          {opt.sigma_clearance_ratio !== null ? `${opt.sigma_clearance_ratio.toFixed(1)}σ` : "N/A"}
                        </strong>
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
        <p className="clock-caption">
          Simulated UTC clock: {formatUtcTime(windowStartUtc, clockOffsetS)}
        </p>
      </section>

      <CostEstimator
        reportedDamage={alert.reported_damage}
        reportedDamageSource={alert.reported_damage_source}
      />
    </aside>
  );
}
