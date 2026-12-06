import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertsSidebar } from "./components/AlertsSidebar";
import { Dialogs } from "./components/Dialogs";
import { DistanceChart } from "./components/DistanceChart";
import { EventDetailsPanel } from "./components/EventDetailsPanel";
import { Fallback2DView } from "./components/Fallback2DView";
import { GlobeView, type ViewMode } from "./components/GlobeView";
import { HeaderBar } from "./components/HeaderBar";
import { MobileBottomSheet } from "./components/MobileBottomSheet";
import { PlaybackBar } from "./components/PlaybackBar";
import {
  type DataOrigin,
  type OfflineCacheStatus,
  loadScenarioSimulation,
  registerOfflineServiceWorker,
} from "./engine/client";
import { detectWebGLSupport } from "./engine/math";
import type {
  QualityPreset,
  ScenarioSimulationResult,
  TrackingVariant,
} from "./types/api";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const DEFAULT_SCENARIO_ID = "replay-2-critical-conjunction";
const DEFAULT_VARIANT: TrackingVariant = "nominal";

function initialQualityPreset(): QualityPreset {
  if (typeof window === "undefined") return "balanced";
  const isCoarse = window.matchMedia?.("(pointer: coarse)")?.matches ?? false;
  const cores = navigator.hardwareConcurrency ?? 4;
  return isCoarse || cores <= 4 ? "fast" : "balanced";
}

export function App() {
  const [scenarioId, setScenarioId] = useState<string>(DEFAULT_SCENARIO_ID);
  const [variant, setVariant] = useState<TrackingVariant>(DEFAULT_VARIANT);
  const [scenario, setScenario] = useState<ScenarioSimulationResult | null>(null);
  const [dataOrigin, setDataOrigin] = useState<DataOrigin>("online-api");
  const [loadingError, setLoadingError] = useState<string | null>(null);
  const [switchLatencyMs, setSwitchLatencyMs] = useState<number>(0);

  const [selectedAlertId, setSelectedAlertId] = useState<string | null>(null);
  const [selectedOptionId, setSelectedOptionId] = useState<string | null>(null);
  const [clockOffsetS, setClockOffsetS] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [speedMultiplier, setSpeedMultiplier] = useState<number>(60);
  const [viewMode, setViewMode] = useState<ViewMode>("globe");
  const [qualityPreset, setQualityPreset] = useState<QualityPreset>(initialQualityPreset);
  const [showAllCatalog, setShowAllCatalog] = useState<boolean>(false);

  const [webGLAvailable, setWebGLAvailable] = useState<boolean>(() => detectWebGLSupport());
  const [force2D, setForce2D] = useState<boolean>(false);
  const [offlineStatus, setOfflineStatus] = useState<OfflineCacheStatus>("preparing");
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== "undefined" ? navigator.onLine : true
  );
  const [reducedMotion, setReducedMotion] = useState<boolean>(() =>
    typeof window !== "undefined"
      ? window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false
      : false
  );
  const [isCompactLayout, setIsCompactLayout] = useState<boolean>(() =>
    typeof window !== "undefined"
      ? window.matchMedia?.("(max-width: 1023px)")?.matches ?? false
      : false
  );
  const [openDialog, setOpenDialog] = useState<"install" | "attribution" | "custom-tle" | null>(null);
  const [installPromptEvent, setInstallPromptEvent] = useState<BeforeInstallPromptEvent | null>(null);

  const requestSeqRef = useRef<number>(0);

  // Register Service Worker & track offline cache readiness
  useEffect(() => {
    const cleanupSw = registerOfflineServiceWorker(setOfflineStatus);
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);

    const motionMq = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const onMotionChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    motionMq?.addEventListener?.("change", onMotionChange);

    const layoutMq = window.matchMedia?.("(max-width: 1023px)");
    const onLayoutChange = (e: MediaQueryListEvent) => setIsCompactLayout(e.matches);
    layoutMq?.addEventListener?.("change", onLayoutChange);

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPromptEvent(e as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);

    return () => {
      cleanupSw();
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      motionMq?.removeEventListener?.("change", onMotionChange);
      layoutMq?.removeEventListener?.("change", onLayoutChange);
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
    };
  }, []);

  // Load scenario & discard stale requests cleanly when scenarioId or variant changes
  useEffect(() => {
    const reqId = ++requestSeqRef.current;
    const controller = new AbortController();
    setLoadingError(null);

    loadScenarioSimulation(scenarioId, variant, controller.signal)
      .then(({ result, origin, switchLatencyMs: lat }) => {
        if (controller.signal.aborted || reqId !== requestSeqRef.current) return;
        setScenario(result);
        setDataOrigin(origin);
        setSwitchLatencyMs(Math.round(lat));

        const firstAlert = result.alerts[0] ?? null;
        setSelectedAlertId(firstAlert?.alert_id ?? null);

        const defaultOpt =
          result.avoidance.recommended_option_id ??
          result.avoidance.options.find((o) => !o.is_baseline)?.option_id ??
          null;
        setSelectedOptionId(defaultOpt);

        const defaultOffset = Math.max(
          0,
          (Date.parse(result.default_clock_utc) - Date.parse(result.window_start_utc)) / 1000
        );
        setClockOffsetS(defaultOffset);
        setIsPlaying(false);
      })
      .catch((err) => {
        if (controller.signal.aborted || reqId !== requestSeqRef.current) return;
        setLoadingError(err instanceof Error ? err.message : "Failed to load scenario");
      });

    return () => {
      controller.abort();
    };
  }, [scenarioId, variant]);

  // Smooth RAF simulation clock loop (only runs while isPlaying is true)
  useEffect(() => {
    if (!isPlaying || !scenario) return;
    let rafId = 0;
    let lastTs = performance.now();

    const step = (now: number) => {
      const dtSec = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;
      setClockOffsetS((prev) => {
        const next = prev + dtSec * speedMultiplier;
        if (next >= scenario.duration_s) {
          setIsPlaying(false);
          return scenario.duration_s;
        }
        return next;
      });
      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, scenario, speedMultiplier]);

  const selectedAlert = useMemo(() => {
    if (!scenario) return null;
    return scenario.alerts.find((a) => a.alert_id === selectedAlertId) ?? scenario.alerts[0] ?? null;
  }, [scenario, selectedAlertId]);

  const secondaryObject = useMemo(() => {
    if (!scenario || !selectedAlert) return null;
    return scenario.objects.find((o) => o.object_id === selectedAlert.secondary_id) ?? null;
  }, [scenario, selectedAlert]);

  const selectedOption = useMemo(() => {
    if (!scenario || !scenario.avoidance.supported) return null;
    return scenario.avoidance.options.find((o) => o.option_id === selectedOptionId) ?? null;
  }, [scenario, selectedOptionId]);

  const handleJumpToTCA = useCallback(() => {
    if (!selectedAlert) return;
    setIsPlaying(false);
    setClockOffsetS(selectedAlert.tca_offset_s);
  }, [selectedAlert]);

  const handleCompareOptions = useCallback(() => {
    if (!scenario?.avoidance.supported) return;
    const rec =
      scenario.avoidance.recommended_option_id ??
      scenario.avoidance.options.find((o) => !o.is_baseline)?.option_id ??
      null;
    if (rec) setSelectedOptionId(rec);
    document.getElementById("avoidance-comparison")?.scrollIntoView({
      behavior: reducedMotion ? "auto" : "smooth",
      block: "start",
    });
  }, [reducedMotion, scenario]);

  const handleResetDemo = useCallback(() => {
    setIsPlaying(false);
    setViewMode("globe");
    setShowAllCatalog(false);
    setScenarioId(DEFAULT_SCENARIO_ID);
    setVariant(DEFAULT_VARIANT);
    if (scenario && scenario.scenario_id === DEFAULT_SCENARIO_ID && scenario.tracking_variant === DEFAULT_VARIANT) {
      const defOff = Math.max(
        0,
        (Date.parse(scenario.default_clock_utc) - Date.parse(scenario.window_start_utc)) / 1000
      );
      setClockOffsetS(defOff);
      setSelectedAlertId(scenario.alerts[0]?.alert_id ?? null);
      setSelectedOptionId(scenario.avoidance.recommended_option_id ?? null);
    }
  }, [scenario]);

  const handleSelectScenario = useCallback((id: string, defVar: TrackingVariant) => {
    setScenarioId(id);
    setVariant(defVar);
    setViewMode("globe");
  }, []);

  const handleSelectSecondaryObject = useCallback(
    (objectId: string) => {
      if (!scenario) return;
      const match = scenario.alerts.find((a) => a.secondary_id === objectId);
      if (match) setSelectedAlertId(match.alert_id);
    },
    [scenario]
  );

  // Global keyboard shortcuts (accessible without interfering with inputs/buttons)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || tag === "button") return;
      if (openDialog) return;

      if (e.key === " ") {
        e.preventDefault();
        setIsPlaying((p) => !p);
      } else if (e.key === "ArrowLeft" && scenario) {
        e.preventDefault();
        setClockOffsetS((c) => Math.max(0, c - (e.shiftKey ? 10 : 60)));
      } else if (e.key === "ArrowRight" && scenario) {
        e.preventDefault();
        setClockOffsetS((c) => Math.min(scenario.duration_s, c + (e.shiftKey ? 10 : 60)));
      } else if (e.key.toLowerCase() === "j") {
        handleJumpToTCA();
      } else if (e.key.toLowerCase() === "v") {
        setViewMode((m) => (m === "globe" ? "encounter" : "globe"));
      } else if (e.key.toLowerCase() === "r") {
        handleResetDemo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleJumpToTCA, handleResetDemo, openDialog, scenario]);

  const triggerInstallPrompt = async () => {
    if (!installPromptEvent) return;
    await installPromptEvent.prompt();
    await installPromptEvent.userChoice;
    setInstallPromptEvent(null);
  };

  const use2D = !webGLAvailable || force2D;

  return (
    <div className="app-shell">
      <a href="#main-viewport" className="skip-link visually-hidden">
        Skip to orbital viewport
      </a>

      <HeaderBar
        activeScenarioId={scenario?.scenario_id ?? scenarioId}
        activeVariant={scenario?.tracking_variant ?? variant}
        isFictional={scenario?.is_fictional ?? true}
        qualityPreset={qualityPreset}
        force2D={force2D}
        webGLAvailable={webGLAvailable}
        offlineStatus={offlineStatus}
        dataOrigin={dataOrigin}
        isOnline={isOnline}
        canInstallPrompt={Boolean(installPromptEvent)}
        onSelectScenario={handleSelectScenario}
        onSelectVariant={(v) => setVariant(v)}
        onQualityChange={setQualityPreset}
        onToggle2D={() => setForce2D((f) => !f)}
        onOpenInstall={() => setOpenDialog("install")}
        onOpenCustomTLE={() => setOpenDialog("custom-tle")}
        onOpenAttribution={() => setOpenDialog("attribution")}
      />

      {loadingError && (
        <div role="alert" className="global-error-banner">
          {loadingError}
        </div>
      )}

      {!scenario ? (
        <main id="main-viewport" className="loading-stage" tabIndex={-1}>
          <p>Loading DebrisWatch orbital scenario…</p>
        </main>
      ) : (
        <div className="workspace-grid">
          {!isCompactLayout && (
            <div className="desktop-left-rail">
              <AlertsSidebar
                alerts={scenario.alerts}
                selectedAlertId={selectedAlert?.alert_id ?? null}
                onSelectAlert={setSelectedAlertId}
                showAllCatalog={showAllCatalog}
                onToggleShowAllCatalog={() => setShowAllCatalog((v) => !v)}
                objectCount={scenario.objects.length}
              />
            </div>
          )}

          <main id="main-viewport" className="center-stage" tabIndex={-1}>
            <div className="scenario-banner">
              <div>
                <strong>{scenario.title}</strong> · <span>{scenario.subtitle}</span>
              </div>
              <span className="banner-meta">
                {scenario.data_source_label} · Switch {switchLatencyMs} ms
              </span>
            </div>

            <div className="viewport-frame">
              {use2D ? (
                <Fallback2DView
                  scenario={scenario}
                  selectedAlert={selectedAlert}
                  selectedOption={selectedOption}
                  clockOffsetS={clockOffsetS}
                  viewMode={viewMode}
                  onSelectSecondary={handleSelectSecondaryObject}
                />
              ) : (
                <GlobeView
                  scenario={scenario}
                  selectedAlert={selectedAlert}
                  selectedOption={selectedOption}
                  clockOffsetS={clockOffsetS}
                  viewMode={viewMode}
                  qualityPreset={qualityPreset}
                  showAllCatalog={showAllCatalog}
                  reducedMotion={reducedMotion}
                  onSelectSecondary={handleSelectSecondaryObject}
                  onWebGLError={() => setWebGLAvailable(false)}
                />
              )}
            </div>

            {!isCompactLayout && (
              <div className="desktop-chart-wrap">
                <DistanceChart
                  windowStartUtc={scenario.window_start_utc}
                  durationS={scenario.duration_s}
                  alert={selectedAlert}
                  selectedOption={selectedOption}
                  clockOffsetS={clockOffsetS}
                  onScrub={(off) => {
                    setIsPlaying(false);
                    setClockOffsetS(off);
                  }}
                />
              </div>
            )}

            <PlaybackBar
              windowStartUtc={scenario.window_start_utc}
              durationS={scenario.duration_s}
              clockOffsetS={clockOffsetS}
              tcaOffsetS={selectedAlert?.tca_offset_s ?? null}
              isPlaying={isPlaying}
              speedMultiplier={speedMultiplier}
              viewMode={viewMode}
              supportsAvoidance={scenario.avoidance.supported}
              onTogglePlay={() => setIsPlaying((p) => !p)}
              onSpeedChange={setSpeedMultiplier}
              onScrub={(off) => {
                setIsPlaying(false);
                setClockOffsetS(off);
              }}
              onJumpToTCA={handleJumpToTCA}
              onCompareOptions={handleCompareOptions}
              onResetDemo={handleResetDemo}
              onViewModeChange={setViewMode}
            />
          </main>

          {!isCompactLayout && (
            <div className="desktop-right-rail">
              <EventDetailsPanel
                alert={selectedAlert}
                secondaryObject={secondaryObject}
                avoidance={scenario.avoidance}
                variantComparison={scenario.variant_comparison}
                activeVariant={scenario.tracking_variant}
                selectedOptionId={selectedOption?.option_id ?? null}
                clockOffsetS={clockOffsetS}
                onSelectOption={setSelectedOptionId}
                onSelectVariant={setVariant}
                onFlyToEncounter={() => setViewMode("encounter")}
              />
            </div>
          )}

          {isCompactLayout && (
            <MobileBottomSheet
              scenario={scenario}
              selectedAlert={selectedAlert}
              secondaryObject={secondaryObject}
              selectedOption={selectedOption}
              clockOffsetS={clockOffsetS}
              showAllCatalog={showAllCatalog}
              onSelectAlert={setSelectedAlertId}
              onSelectOption={setSelectedOptionId}
              onSelectVariant={setVariant}
              onToggleShowAllCatalog={() => setShowAllCatalog((v) => !v)}
              onFlyToEncounter={() => setViewMode("encounter")}
              onScrub={(off) => {
                setIsPlaying(false);
                setClockOffsetS(off);
              }}
            />
          )}
        </div>
      )}

      <Dialogs
        openDialog={openDialog}
        onClose={() => setOpenDialog(null)}
        offlineStatus={offlineStatus}
        canInstallPrompt={Boolean(installPromptEvent)}
        onTriggerInstall={triggerInstallPrompt}
        onCustomResult={(res) => {
          setScenario(res);
          setDataOrigin("online-api");
          setSelectedAlertId(res.alerts[0]?.alert_id ?? null);
          setSelectedOptionId(null);
          setClockOffsetS(
            Math.max(0, (Date.parse(res.default_clock_utc) - Date.parse(res.window_start_utc)) / 1000)
          );
          setViewMode("globe");
        }}
      />
    </div>
  );
}

export default App;
