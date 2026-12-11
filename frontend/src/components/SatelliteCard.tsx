import { useEffect } from "react";
import { formatDataAge } from "../engine/math";
import type {
  CatalogObject,
  ConjunctionAlert,
  LiveObjectState,
  SpacecraftHealthAlert,
} from "../types/api";

interface SatelliteHoverCardProps {
  object: CatalogObject | null;
  liveState: LiveObjectState | null;
  x: number;
  y: number;
  conjunctionAlerts: ConjunctionAlert[];
  healthAlerts: SpacecraftHealthAlert[];
}

interface SatellitePinnedCardProps {
  object: CatalogObject | null;
  liveState: LiveObjectState | null;
  conjunctionAlerts: ConjunctionAlert[];
  healthAlerts: SpacecraftHealthAlert[];
  onDismiss: () => void;
  onFocusAlert?: (alertId: string) => void;
}

function deriveAlertStatus(
  conjunctionAlerts: ConjunctionAlert[],
  healthAlerts: SpacecraftHealthAlert[]
): { label: string; symbol: string; cls: string } {
  const hasRedConj = conjunctionAlerts.some((a) => a.risk_tier === "PROVEN_HIGH_RISK");
  const hasRedHealth = healthAlerts.some((h) => h.severity === "RED");
  if (hasRedConj || hasRedHealth) {
    return { label: "High-Severity Alert", symbol: "▲", cls: "sev-red" };
  }
  const hasReview =
    conjunctionAlerts.some(
      (a) => a.risk_tier === "UNCERTAIN_REVIEW" || a.risk_tier === "ELEVATED"
    ) || healthAlerts.some((h) => h.severity === "AMBER");
  if (hasReview || conjunctionAlerts.length > 0) {
    return {
      label: conjunctionAlerts.length > 0 ? `${conjunctionAlerts.length} Event(s) Under Watch` : "Health Issue",
      symbol: "◆",
      cls: "sev-amber",
    };
  }
  return { label: "Normal Tracking · No Active Alerts", symbol: "●", cls: "sev-cyan" };
}

export function SatelliteHoverCard({
  object,
  liveState,
  x,
  y,
  conjunctionAlerts,
  healthAlerts,
}: SatelliteHoverCardProps) {
  if (!object || !liveState) return null;
  const status = deriveAlertStatus(conjunctionAlerts, healthAlerts);

  // Offset card away from hovered marker & clamp inside viewport so it never flickers
  const maxX = typeof window !== "undefined" ? window.innerWidth - 290 : 900;
  const maxY = typeof window !== "undefined" ? window.innerHeight - 170 : 600;
  const left = Math.max(12, Math.min(maxX, x + 18));
  const top = Math.max(12, Math.min(maxY, y + 18));

  return (
    <div
      className="sat-hovercard"
      style={{ left: `${left}px`, top: `${top}px` }}
      role="status"
      aria-live="off"
    >
      <div className="sat-card-head">
        <strong>{object.name}</strong>
        <span className="norad-chip">
          {object.norad_id !== null ? `NORAD ${object.norad_id}` : object.object_id}
        </span>
      </div>
      <div className="sat-hover-metrics">
        <span>Alt: <strong>{liveState.altKm.toFixed(1)} km</strong></span>
        <span>Speed (ECI): <strong>{liveState.orbitalSpeedKmS.toFixed(2)} km/s</strong></span>
      </div>
      <div className={`sev-pill ${status.cls}`}>
        <span aria-hidden="true">{status.symbol}</span> {status.label}
      </div>
    </div>
  );
}

export function SatellitePinnedCard({
  object,
  liveState,
  conjunctionAlerts,
  healthAlerts,
  onDismiss,
  onFocusAlert,
}: SatellitePinnedCardProps) {
  useEffect(() => {
    if (!object) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onDismiss();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [object, onDismiss]);

  if (!object) return null;
  const status = deriveAlertStatus(conjunctionAlerts, healthAlerts);

  return (
    <section className="glass-panel sat-pinned-card" aria-label={`Satellite details for ${object.name}`}>
      <div className="sat-card-top">
        <div>
          <h2 className="sat-card-title">{object.name}</h2>
          <p className="panel-sub">
            {object.norad_id !== null ? `NORAD ${object.norad_id}` : object.object_id} ·{" "}
            {object.object_type} · {object.is_fictional ? "Fictional Sim" : "Public Catalog"}
          </p>
        </div>
        <button
          type="button"
          className="glass-icon-btn"
          onClick={onDismiss}
          aria-label="Close satellite card"
        >
          ✕
        </button>
      </div>

      <div className={`sev-pill ${status.cls}`}>
        <span aria-hidden="true">{status.symbol}</span> {status.label}
      </div>

      <dl className="metric-grid sat-summary-grid">
        <div className="metric-cell">
          <dt>Predicted Altitude</dt>
          <dd>{liveState ? `${liveState.altKm.toFixed(2)} km` : "—"}</dd>
        </div>
        <div className="metric-cell">
          <dt title={liveState?.speedFrameLabel ?? "Inertial orbital speed"}>
            Orbital Speed (ECI Inertial)
          </dt>
          <dd>{liveState ? `${liveState.orbitalSpeedKmS.toFixed(3)} km/s` : "—"}</dd>
        </div>
      </dl>

      {conjunctionAlerts.length > 0 && onFocusAlert && (
        <div className="sat-linked-alerts">
          {conjunctionAlerts.slice(0, 2).map((al) => (
            <button
              key={al.alert_id}
              type="button"
              className="glass-btn btn-sm"
              onClick={() => onFocusAlert(al.alert_id)}
            >
              Inspect Pass ({al.min_separation_km.toFixed(2)} km · {al.tca_utc.slice(11, 16)}Z)
            </button>
          ))}
        </div>
      )}

      <details className="orbit-details-disclosure">
        <summary>Orbit details</summary>
        <dl className="orbit-details-dl">
          <div>
            <dt>International Designator</dt>
            <dd>{object.intl_designator ?? "Not provided by source"}</dd>
          </div>
          <div>
            <dt>Predicted Latitude</dt>
            <dd>
              {liveState
                ? `${Math.abs(liveState.latDeg).toFixed(2)}° ${liveState.latDeg >= 0 ? "N" : "S"}`
                : "—"}
            </dd>
          </div>
          <div>
            <dt>Predicted Longitude</dt>
            <dd>
              {liveState
                ? `${Math.abs(liveState.lonDeg).toFixed(2)}° ${liveState.lonDeg >= 0 ? "E" : "W"}`
                : "—"}
            </dd>
          </div>
          <div>
            <dt>Inclination</dt>
            <dd>{object.inclination_deg != null ? `${object.inclination_deg.toFixed(3)}°` : "—"}</dd>
          </div>
          <div>
            <dt>Orbital Period</dt>
            <dd>{object.orbital_period_min != null ? `${object.orbital_period_min.toFixed(2)} min` : "—"}</dd>
          </div>
          <div>
            <dt>Eccentricity</dt>
            <dd>{object.eccentricity != null ? object.eccentricity.toFixed(6) : "—"}</dd>
          </div>
          <div>
            <dt>Apogee / Perigee</dt>
            <dd>
              {object.apogee_km != null && object.perigee_km != null
                ? `${object.apogee_km.toFixed(1)} km / ${object.perigee_km.toFixed(1)} km`
                : "—"}
            </dd>
          </div>
          <div>
            <dt>Orbital-Data Epoch</dt>
            <dd>{object.epoch_utc} ({formatDataAge(object.epoch_utc)})</dd>
          </div>
          <div>
            <dt>Propagator / Regime</dt>
            <dd>{object.propagation_model} · {object.orbital_regime}</dd>
          </div>
          <div>
            <dt>Source</dt>
            <dd>{object.source}</dd>
          </div>
          {object.operator && (
            <div>
              <dt>Operator</dt>
              <dd>{object.operator}</dd>
            </div>
          )}
          {object.mission && (
            <div>
              <dt>Mission</dt>
              <dd>{object.mission}</dd>
            </div>
          )}
          {object.ownership && (
            <div>
              <dt>Ownership</dt>
              <dd>{object.ownership}</dd>
            </div>
          )}
          {healthAlerts.length > 0 && (
            <div>
              <dt>Operator Health Feed</dt>
              <dd>{healthAlerts.map((h) => `${h.problem} (${h.source})`).join("; ")}</dd>
            </div>
          )}
        </dl>
      </details>
    </section>
  );
}
