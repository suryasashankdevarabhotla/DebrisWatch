import { useState } from "react";
import { AlertsSidebar } from "./AlertsSidebar";
import { DistanceChart } from "./DistanceChart";
import { EventDetailsPanel } from "./EventDetailsPanel";
import type {
  CatalogObject,
  ConjunctionAlert,
  ManeuverOption,
  ScenarioSimulationResult,
  TrackingVariant,
} from "../types/api";

interface MobileBottomSheetProps {
  scenario: ScenarioSimulationResult;
  selectedAlert: ConjunctionAlert | null;
  secondaryObject: CatalogObject | null;
  selectedOption: ManeuverOption | null;
  clockOffsetS: number;
  showAllCatalog: boolean;
  onSelectAlert: (alertId: string) => void;
  onSelectOption: (optionId: string) => void;
  onSelectVariant: (variant: TrackingVariant) => void;
  onToggleShowAllCatalog: () => void;
  onFlyToEncounter: () => void;
  onScrub: (offsetS: number) => void;
}

type SheetSnap = "peek" | "half" | "full";
type SheetTab = "alerts" | "details" | "chart";

export function MobileBottomSheet({
  scenario,
  selectedAlert,
  secondaryObject,
  selectedOption,
  clockOffsetS,
  showAllCatalog,
  onSelectAlert,
  onSelectOption,
  onSelectVariant,
  onToggleShowAllCatalog,
  onFlyToEncounter,
  onScrub,
}: MobileBottomSheetProps) {
  const [snap, setSnap] = useState<SheetSnap>("half");
  const [tab, setTab] = useState<SheetTab>("details");

  const cycleSnap = () => {
    setSnap((prev) => (prev === "peek" ? "half" : prev === "half" ? "full" : "peek"));
  };

  return (
    <section
      className={`mobile-sheet snap-${snap}`}
      aria-label="Mobile Scenario Inspector"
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
            {snap === "peek" ? "Expand Inspector" : snap === "half" ? "Full Height" : "Minimize"}
          </span>
        </button>

        <div className="sheet-tabs" role="tablist" aria-label="Inspector Tabs">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "alerts"}
            className={`pill-btn ${tab === "alerts" ? "is-active" : ""}`}
            onClick={() => {
              setTab("alerts");
              if (snap === "peek") setSnap("half");
            }}
          >
            Alerts ({scenario.alerts.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "details"}
            className={`pill-btn ${tab === "details" ? "is-active" : ""}`}
            onClick={() => {
              setTab("details");
              if (snap === "peek") setSnap("half");
            }}
          >
            Details &amp; Burns
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "chart"}
            className={`pill-btn ${tab === "chart" ? "is-active" : ""}`}
            onClick={() => {
              setTab("chart");
              if (snap === "peek") setSnap("half");
            }}
          >
            Chart
          </button>
        </div>
      </div>

      <div className="sheet-content">
        {tab === "alerts" && (
          <AlertsSidebar
            alerts={scenario.alerts}
            selectedAlertId={selectedAlert?.alert_id ?? null}
            onSelectAlert={(id) => {
              onSelectAlert(id);
              setTab("details");
            }}
            showAllCatalog={showAllCatalog}
            onToggleShowAllCatalog={onToggleShowAllCatalog}
            objectCount={scenario.objects.length}
          />
        )}

        {tab === "details" && (
          <EventDetailsPanel
            alert={selectedAlert}
            secondaryObject={secondaryObject}
            avoidance={scenario.avoidance}
            variantComparison={scenario.variant_comparison}
            activeVariant={scenario.tracking_variant}
            selectedOptionId={selectedOption?.option_id ?? null}
            clockOffsetS={clockOffsetS}
            onSelectOption={onSelectOption}
            onSelectVariant={onSelectVariant}
            onFlyToEncounter={() => {
              onFlyToEncounter();
              setSnap("peek");
            }}
          />
        )}

        {tab === "chart" && (
          <div className="sheet-chart-pad">
            <DistanceChart
              windowStartUtc={scenario.window_start_utc}
              durationS={scenario.duration_s}
              alert={selectedAlert}
              selectedOption={selectedOption}
              clockOffsetS={clockOffsetS}
              onScrub={onScrub}
            />
          </div>
        )}
      </div>
    </section>
  );
}
