import { useEffect, useState } from "react";
import { AlertsSidebar, type DashboardFilterConfig } from "./AlertsSidebar";
import { DistanceChart } from "./DistanceChart";
import { EventDetailsPanel } from "./EventDetailsPanel";
import { SatellitePinnedCard } from "./SatelliteCard";
import type {
  AvoidanceAnalysis,
  CatalogObject,
  ConjunctionAlert,
  HealthFeedEvaluationResult,
  LiveObjectState,
  ManeuverOption,
  ScenarioSimulationResult,
  SpacecraftHealthAlert,
  TelemetryRecordInput,
  TrackingVariant,
  VariantComparisonRow,
} from "../types/api";

interface MobileBottomSheetProps {
  scenario: ScenarioSimulationResult;
  selectedObject: CatalogObject | null;
  selectedLiveState: LiveObjectState | null;
  selectedObjConjunctionAlerts: ConjunctionAlert[];
  selectedObjHealthAlerts: SpacecraftHealthAlert[];
  selectedAlert: ConjunctionAlert | null;
  secondaryObject: CatalogObject | null;
  activeAvoidance: AvoidanceAnalysis;
  activeVariantComparison: VariantComparisonRow[];
  selectedOption: ManeuverOption | null;
  clockOffsetS: number;
  showAllCatalog: boolean;
  filterConfig: DashboardFilterConfig;
  healthResult: HealthFeedEvaluationResult;
  acknowledgedHealthIds: Set<string>;
  onSelectAlert: (alertId: string) => void;
  onSelectOption: (optionId: string) => void;
  onSelectVariant: (variant: TrackingVariant) => void;
  onToggleShowAllCatalog: () => void;
  onFilterConfigChange: (cfg: DashboardFilterConfig) => void;
  onAcknowledgeHealthAlert: (id: string) => void;
  onFocusSatellite: (objectId: string) => void;
  onDismissPinnedObject: () => void;
  onSubmitTestTelemetry: (rec: TelemetryRecordInput) => void;
  onDisconnectTestTelemetry: () => void;
  onFlyToEncounter: () => void;
  onTrySimulatedEncounter: () => void;
  onScrub: (offsetS: number) => void;
}

type SheetSnap = "peek" | "half" | "full";
type SheetTab = "summary" | "orbit" | "alerts";

export function MobileBottomSheet({
  scenario,
  selectedObject,
  selectedLiveState,
  selectedObjConjunctionAlerts,
  selectedObjHealthAlerts,
  selectedAlert,
  secondaryObject,
  activeAvoidance,
  activeVariantComparison,
  selectedOption,
  clockOffsetS,
  showAllCatalog,
  filterConfig,
  healthResult,
  acknowledgedHealthIds,
  onSelectAlert,
  onSelectOption,
  onSelectVariant,
  onToggleShowAllCatalog,
  onFilterConfigChange,
  onAcknowledgeHealthAlert,
  onFocusSatellite,
  onDismissPinnedObject,
  onSubmitTestTelemetry,
  onDisconnectTestTelemetry,
  onFlyToEncounter,
  onTrySimulatedEncounter,
  onScrub,
}: MobileBottomSheetProps) {
  const [snap, setSnap] = useState<SheetSnap>("half");
  const [tab, setTab] = useState<SheetTab>("summary");

  // Auto-open Summary when a satellite is tapped on mobile
  useEffect(() => {
    if (selectedObject) {
      setTab("summary");
      setSnap("half");
    }
  }, [selectedObject?.object_id]);

  const cycleSnap = () => {
    setSnap((prev) => (prev === "peek" ? "half" : prev === "half" ? "full" : "peek"));
  };

  return (
    <section
      className={`glass-panel mobile-sheet snap-${snap}`}
      aria-label="Mobile Satellite and Alert Sheet"
    >
      <div className="sheet-grab-bar">
        <button
          type="button"
          className="sheet-handle-btn"
          onClick={cycleSnap}
          aria-expanded={snap !== "peek"}
          aria-label={`Resize bottom sheet (currently ${snap})`}
        >
          <span className="sheet-handle-pill" aria-hidden="true" />
          <span className="sheet-handle-text">
            {snap === "peek" ? "Expand" : snap === "half" ? "Full" : "Minimize"}
          </span>
        </button>

        <div className="sheet-tabs" role="tablist" aria-label="Mobile Inspector Tabs">
          <button
            type="button"
            id="mob-tab-summary"
            role="tab"
            aria-selected={tab === "summary"}
            className={`tab-btn ${tab === "summary" ? "is-active" : ""}`}
            onClick={() => {
              setTab("summary");
              if (snap === "peek") setSnap("half");
            }}
          >
            Summary
          </button>
          <button
            type="button"
            id="mob-tab-orbit"
            role="tab"
            aria-selected={tab === "orbit"}
            className={`tab-btn ${tab === "orbit" ? "is-active" : ""}`}
            onClick={() => {
              setTab("orbit");
              if (snap === "peek") setSnap("half");
            }}
          >
            Orbit
          </button>
          <button
            type="button"
            id="mob-tab-alerts"
            role="tab"
            aria-selected={tab === "alerts"}
            className={`tab-btn ${tab === "alerts" ? "is-active" : ""}`}
            onClick={() => {
              setTab("alerts");
              if (snap === "peek") setSnap("half");
            }}
          >
            Alerts ({scenario.alerts.length + healthResult.active_alerts.length})
          </button>
        </div>
      </div>

      <div className="sheet-content">
        <div role="tabpanel" aria-labelledby="mob-tab-summary" hidden={tab !== "summary"}>
          {selectedObject && (
            <SatellitePinnedCard
              object={selectedObject}
              liveState={selectedLiveState}
              conjunctionAlerts={selectedObjConjunctionAlerts}
              healthAlerts={selectedObjHealthAlerts}
              onDismiss={onDismissPinnedObject}
              onFocusAlert={(aid) => {
                onSelectAlert(aid);
              }}
            />
          )}
          <EventDetailsPanel
            alert={selectedAlert}
            secondaryObject={secondaryObject}
            avoidance={activeAvoidance}
            variantComparison={activeVariantComparison}
            activeVariant={scenario.tracking_variant}
            selectedOptionId={selectedOption?.option_id ?? null}
            clockOffsetS={clockOffsetS}
            windowStartUtc={scenario.window_start_utc}
            onSelectOption={onSelectOption}
            onSelectVariant={onSelectVariant}
            onFlyToEncounter={() => {
              onFlyToEncounter();
              setSnap("peek");
            }}
            onTrySimulatedEncounter={onTrySimulatedEncounter}
          />
        </div>

        <div role="tabpanel" aria-labelledby="mob-tab-orbit" hidden={tab !== "orbit"}>
          <div className="sheet-chart-pad">
            {selectedObject && (
              <SatellitePinnedCard
                object={selectedObject}
                liveState={selectedLiveState}
                conjunctionAlerts={selectedObjConjunctionAlerts}
                healthAlerts={selectedObjHealthAlerts}
                onDismiss={onDismissPinnedObject}
              />
            )}
            <DistanceChart
              windowStartUtc={scenario.window_start_utc}
              durationS={scenario.duration_s}
              alert={selectedAlert}
              selectedOption={selectedOption}
              clockOffsetS={clockOffsetS}
              onScrub={onScrub}
            />
          </div>
        </div>

        <div role="tabpanel" aria-labelledby="mob-tab-alerts" hidden={tab !== "alerts"}>
          <AlertsSidebar
            alerts={scenario.alerts}
            selectedAlertId={selectedAlert?.alert_id ?? null}
            clockOffsetS={clockOffsetS}
            windowStartUtc={scenario.window_start_utc}
            isFictional={scenario.is_fictional}
            onSelectAlert={(id) => {
              onSelectAlert(id);
              setTab("summary");
            }}
            showAllCatalog={showAllCatalog}
            onToggleShowAllCatalog={onToggleShowAllCatalog}
            objectCount={scenario.objects.length}
            filterConfig={filterConfig}
            onFilterConfigChange={onFilterConfigChange}
            healthResult={healthResult}
            acknowledgedHealthIds={acknowledgedHealthIds}
            onAcknowledgeHealthAlert={onAcknowledgeHealthAlert}
            onFocusHealthSatellite={(oid) => {
              onFocusSatellite(oid);
              setTab("summary");
            }}
            onSubmitTestTelemetry={onSubmitTestTelemetry}
            onDisconnectTestTelemetry={onDisconnectTestTelemetry}
          />
        </div>
      </div>
    </section>
  );
}
