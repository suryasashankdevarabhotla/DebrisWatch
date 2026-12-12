import type { DataOrigin, OfflineCacheStatus } from "../engine/client";
import type { QualityPreset, TrackingVariant } from "../types/api";

interface HeaderBarProps {
  onOpenWorld?: () => void;
  activeScenarioId: string;
  activeVariant: TrackingVariant;
  isFictional: boolean;
  qualityPreset: QualityPreset;
  force2D: boolean;
  webGLAvailable: boolean;
  offlineStatus: OfflineCacheStatus;
  dataOrigin: DataOrigin;
  isOnline: boolean;
  canInstallPrompt: boolean;
  onSelectScenario: (scenarioId: string, defaultVariant: TrackingVariant) => void;
  onSelectVariant: (variant: TrackingVariant) => void;
  onQualityChange: (preset: QualityPreset) => void;
  onToggle2D: () => void;
  onOpenInstall: () => void;
  onOpenCustomTLE: () => void;
  onOpenAttribution: () => void;
}

const SCENARIO_BUTTONS: Array<{ id: string; label: string; variant: TrackingVariant }> = [
  { id: "public-tle-catalog", label: "Explore Satellites", variant: "nominal" },
  { id: "replay-1-harmless-crossing", label: "1. Harmless Crossing", variant: "nominal" },
  { id: "replay-2-critical-conjunction", label: "2. Critical Conjunction", variant: "nominal" },
  { id: "replay-3-degraded-tracking", label: "3. Degraded Tracking", variant: "stale" },
];

const VARIANTS: Array<{ id: TrackingVariant; label: string }> = [
  { id: "nominal", label: "Nominal" },
  { id: "stale", label: "Stale" },
  { id: "incomplete", label: "Incomplete" },
  { id: "noisy", label: "Noisy" },
];

export function HeaderBar({
  onOpenWorld,
  activeScenarioId,
  activeVariant,
  isFictional,
  qualityPreset,
  force2D,
  webGLAvailable,
  offlineStatus,
  dataOrigin,
  isOnline,
  canInstallPrompt,
  onSelectScenario,
  onSelectVariant,
  onQualityChange,
  onToggle2D,
  onOpenInstall,
  onOpenCustomTLE,
  onOpenAttribution,
}: HeaderBarProps) {
  const offlineLabel =
    offlineStatus === "ready"
      ? "Offline demo ready"
      : offlineStatus === "preparing"
        ? "Caching offline bundle…"
        : offlineStatus === "error"
          ? "Offline cache incomplete"
          : "Browser storage mode";

  const originLabel =
    dataOrigin === "offline-snapshot" || !isOnline
      ? "Offline · Saved Simulation Snapshot"
      : "Live Backend · Snapshot Feed";

  return (
    <header className="glass-header top-header">
      <div className="brand-group">
        <img src="/icons/icon.svg" alt="" width={28} height={28} className="brand-logo" />
        <div>
          <h1 className="brand-title">DebrisWatch</h1>
          <p className="brand-subtitle">Civilian Orbital Monitoring · Simulated Avoidance</p>
        </div>
      </div>

      <nav className="replay-nav" aria-label="Orbital Monitoring Modes">
        {onOpenWorld && (
          <button type="button" className="btn-primary" title="World globe" onClick={onOpenWorld}>
            World globe
          </button>
        )}
        {SCENARIO_BUTTONS.map((btn) => {
          const active = activeScenarioId === btn.id;
          return (
            <button
              key={btn.id}
              type="button"
              className={`replay-btn ${active ? "is-active" : ""}`}
              aria-current={active ? "page" : undefined}
              onClick={() => onSelectScenario(btn.id, btn.variant)}
            >
              {btn.label}
            </button>
          );
        })}
      </nav>

      <div className="header-controls">
        {isFictional && (
          <div className="variant-group" role="group" aria-label="Tracking Quality Variant">
            {VARIANTS.map((v) => (
              <button
                key={v.id}
                type="button"
                className={`pill-btn ${activeVariant === v.id ? "is-active" : ""}`}
                aria-pressed={activeVariant === v.id}
                onClick={() => onSelectVariant(v.id)}
              >
                {v.label}
              </button>
            ))}
          </div>
        )}

        <label className="compact-select">
          <span className="visually-hidden">Render &amp; Glass Effects Mode</span>
          <select
            value={qualityPreset}
            onChange={(e) => onQualityChange(e.target.value as QualityPreset)}
            aria-label="Render quality"
          >
            <option value="low-graphics">Quality: Low-Graphics (No Blur)</option>
            <option value="fast">Quality: Fast</option>
            <option value="balanced">Quality: Balanced</option>
            <option value="high">Quality: High</option>
          </select>
        </label>

        <button
          type="button"
          className="pill-btn"
          onClick={onToggle2D}
          disabled={!webGLAvailable}
          title={webGLAvailable ? "Switch between 3D Globe and 2D Fallback" : "WebGL unavailable — 2D active"}
        >
          {!webGLAvailable || force2D ? "2D Active" : "3D / 2D"}
        </button>

        <span
          className={`status-badge ${offlineStatus === "ready" ? "is-ready" : "is-busy"}`}
          title={originLabel}
        >
          {offlineLabel}
        </span>

        <span
          className={`status-badge ${dataOrigin === "offline-snapshot" || !isOnline ? "is-offline" : "is-live"}`}
        >
          {originLabel}
        </span>

        <button type="button" className="btn-secondary btn-sm" onClick={onOpenCustomTLE} disabled={!isOnline}>
          Custom TLE
        </button>
        <button type="button" className="btn-primary btn-sm" onClick={onOpenInstall}>
          {canInstallPrompt ? "Install App" : "Install Guide"}
        </button>
        <button type="button" className="btn-ghost btn-sm" onClick={onOpenAttribution}>
          Attribution
        </button>
      </div>
    </header>
  );
}
