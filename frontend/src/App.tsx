import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertsSidebar, type DashboardFilterConfig } from "./components/AlertsSidebar";
import { Dialogs } from "./components/Dialogs";
import { DistanceChart } from "./components/DistanceChart";
import { EventDetailsPanel } from "./components/EventDetailsPanel";
import { Fallback2DView } from "./components/Fallback2DView";
import { GlobeView, type CameraCommand, type ViewMode } from "./components/GlobeView";
import { HeaderBar } from "./components/HeaderBar";
import { MobileBottomSheet } from "./components/MobileBottomSheet";
import { PlaybackBar } from "./components/PlaybackBar";
import { SatelliteHoverCard, SatellitePinnedCard } from "./components/SatelliteCard";
import { SearchDock } from "./components/SearchDock";
import {
  type DataOrigin,
  type OfflineCacheStatus,
  loadScenarioSimulation,
  registerOfflineServiceWorker,
} from "./engine/client";
import { evaluateHealthTelemetryLocal } from "./engine/health";
import { detectWebGLSupport, formatUtcTime } from "./engine/math";
import { OrbitWorkerClient } from "./engine/orbitWorkerClient";
import type {
  AvoidanceAnalysis,
  QualityPreset,
  ScenarioSimulationResult,
  TelemetryRecordInput,
  TrackingVariant,
  WorkerFrameSnapshot,
} from "./types/api";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const DEFAULT_SCENARIO_ID = "public-tle-catalog";
const DEFAULT_VARIANT: TrackingVariant = "nominal";

const NO_AVOIDANCE_FALLBACK: AvoidanceAnalysis = {
  supported: false,
  target_alert_id: null,
  unavailable_reason: "No avoidance manoeuvre was calculated for this selected encounter.",
  recommended_option_id: null,
  recommendation_summary: "No manoeuvre calculated.",
  criterion_summary: "Baseline conjunction screening only.",
  options: [],
};

function initialQualityPreset(): QualityPreset {
  if (typeof window === "undefined") return "balanced";
  const isCoarse = window.matchMedia?.("(pointer: coarse)")?.matches ?? false;
  const cores = navigator.hardwareConcurrency ?? 4;
  return isCoarse || cores <= 4 ? "fast" : "balanced";
}

export function App() {
  const [scenarioId, setScenarioId] = useState<string>(DEFAULT_SCENARIO_ID);
  const [variant, setVariant] = useState<TrackingVariant>(DEFAULT_VARIANT);
  const [customScenario, setCustomScenario] = useState<ScenarioSimulationResult | null>(null);
  const [reloadTick, setReloadTick] = useState<number>(0);

  const [scenario, setScenario] = useState<ScenarioSimulationResult | null>(null);
  const [dataOrigin, setDataOrigin] = useState<DataOrigin>("online-api");
  const [loadingError, setLoadingError] = useState<string | null>(null);
  const [switchLatencyMs, setSwitchLatencyMs] = useState<number>(0);

  const [selectedAlertId, setSelectedAlertId] = useState<string | null>(null);
  const [selectedOptionId, setSelectedOptionId] = useState<string | null>(null);
  const [selectedObjectId, setSelectedObjectId] = useState<string | null>(null);
  const [hoveredMarker, setHoveredMarker] = useState<{ objectId: string; x: number; y: number } | null>(null);

  const [clockOffsetS, setClockOffsetS] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [speedMultiplier, setSpeedMultiplier] = useState<number>(60);
  const [viewMode, setViewMode] = useState<ViewMode>("globe");
  const [qualityPreset, setQualityPreset] = useState<QualityPreset>(initialQualityPreset);
  const [showAllCatalog, setShowAllCatalog] = useState<boolean>(false);

  const [alertsDrawerOpen, setAlertsDrawerOpen] = useState<boolean>(true);
  const [filterConfig, setFilterConfig] = useState<DashboardFilterConfig>({
    maxWindowHours: 24,
    maxMissKm: 150,
    minRelSpeedKmS: 1,
  });

  const [firstVisitDismissed, setFirstVisitDismissed] = useState<boolean>(false);
  const [cameraCommand, setCameraCommand] = useState<CameraCommand | null>({
    type: "whole-earth",
    seq: 1,
  });
  const [canGoBackView, setCanGoBackView] = useState<boolean>(false);
  const camSeqRef = useRef<number>(1);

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

  // Off-thread Web Worker orbital state
  const workerClientRef = useRef<OrbitWorkerClient | null>(null);
  const [workerFrame, setWorkerFrame] = useState<WorkerFrameSnapshot | null>(null);
  const [selectedOrbitRing, setSelectedOrbitRing] = useState<Array<[number, number, number]>>([]);

  // Optional Operator / Test Spacecraft Health Telemetry (Section 5B)
  const [healthFeedConnected, setHealthFeedConnected] = useState<boolean>(false);
  const [telemetryRecords, setTelemetryRecords] = useState<TelemetryRecordInput[]>([]);
  const [acknowledgedHealthIds, setAcknowledgedHealthIds] = useState<Set<string>>(() => new Set());

  const requestSeqRef = useRef<number>(0);
  const lastReplayRef = useRef<{ id: string; variant: TrackingVariant }>({
    id: DEFAULT_SCENARIO_ID,
    variant: DEFAULT_VARIANT,
  });

  const issueCameraCommand = useCallback(
    (type: CameraCommand["type"], objectId?: string) => {
      camSeqRef.current += 1;
      setCameraCommand({ type, objectId, seq: camSeqRef.current });
    },
    []
  );

  // Initialize Web Worker & browser listeners
  useEffect(() => {
    const client = new OrbitWorkerClient();
    workerClientRef.current = client;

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
      client.dispose();
      workerClientRef.current = null;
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
    if (scenarioId === "custom-tle-screen" && customScenario) {
      setScenario(customScenario);
      setLoadingError(null);
      return;
    }

    const reqId = ++requestSeqRef.current;
    const controller = new AbortController();
    setLoadingError(null);

    loadScenarioSimulation(scenarioId, variant, controller.signal)
      .then(({ result, origin, switchLatencyMs: lat }) => {
        if (controller.signal.aborted || reqId !== requestSeqRef.current) return;
        setScenario(result);
        setDataOrigin(origin);
        setSwitchLatencyMs(Math.round(lat));

        const firstAlert =
          result.alerts.find((a) => a.alert_id === result.avoidance?.target_alert_id) ??
          result.alerts[0] ??
          null;
        setSelectedAlertId(firstAlert?.alert_id ?? null);
        setSelectedObjectId(null);

        const defaultAvoid =
          (firstAlert && result.avoidance_by_alert?.[firstAlert.alert_id]) ?? result.avoidance;
        const defaultOpt =
          defaultAvoid.supported
            ? defaultAvoid.recommended_option_id ??
              defaultAvoid.options.find((o) => !o.is_baseline)?.option_id ??
              null
            : null;
        setSelectedOptionId(defaultOpt);

        const defaultOffset = Math.max(
          0,
          (Date.parse(result.default_clock_utc) - Date.parse(result.window_start_utc)) / 1000
        );
        setClockOffsetS(defaultOffset);
        setIsPlaying(false);

        if (result.scenario_id === "public-tle-catalog") {
          setFilterConfig({ maxWindowHours: 24, maxMissKm: 150, minRelSpeedKmS: 1 });
          issueCameraCommand("whole-earth");
        } else {
          setFilterConfig({ maxWindowHours: 24, maxMissKm: 25, minRelSpeedKmS: 0 });
        }
      })
      .catch((err) => {
        if (controller.signal.aborted || reqId !== requestSeqRef.current) return;
        setLoadingError(err instanceof Error ? err.message : "Failed to load scenario");
      });

    return () => {
      controller.abort();
    };
  }, [scenarioId, variant, reloadTick, customScenario, issueCameraCommand]);

  // Register active scenario inside off-thread Web Worker
  useEffect(() => {
    if (!scenario || !workerClientRef.current) return;
    workerClientRef.current.setScenario(scenario);
    let active = true;
    workerClientRef.current.evaluateFrame(clockOffsetS).then((snap) => {
      if (active) setWorkerFrame(snap);
    });
    return () => {
      active = false;
    };
  }, [scenario]);

  // Update Web Worker positions synchronously as clock scrubs/plays
  useEffect(() => {
    if (!scenario || !workerClientRef.current) return;
    let active = true;
    workerClientRef.current.evaluateFrame(clockOffsetS).then((snap) => {
      if (active) setWorkerFrame(snap);
    });
    return () => {
      active = false;
    };
  }, [clockOffsetS, scenario]);

  // Compute detailed orbital trail ring off-thread for selected satellite
  useEffect(() => {
    if (!scenario || !selectedObjectId || !workerClientRef.current) {
      setSelectedOrbitRing([]);
      return;
    }
    let active = true;
    workerClientRef.current.computeOrbitRing(selectedObjectId, clockOffsetS).then((pts) => {
      if (active) setSelectedOrbitRing(pts);
    });
    return () => {
      active = false;
    };
  }, [selectedObjectId, scenario]);

  // Smooth RAF simulation clock loop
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
    if (!scenario || scenario.alerts.length === 0) return null;
    if (selectedAlertId) {
      const found = scenario.alerts.find((a) => a.alert_id === selectedAlertId);
      if (found) return found;
    }
    return scenario.alerts[0] ?? null;
  }, [scenario, selectedAlertId]);

  const secondaryObject = useMemo(() => {
    if (!scenario || !selectedAlert) return null;
    return scenario.objects.find((o) => o.object_id === selectedAlert.secondary_id) ?? null;
  }, [scenario, selectedAlert]);

  // STRICT PER-ENCOUNTER BINDING (Section 8.2): never inherit DEBRIS-ALPHA's avoidance onto Beta
  const activeAvoidance = useMemo<AvoidanceAnalysis>(() => {
    if (!scenario || !selectedAlert) return NO_AVOIDANCE_FALLBACK;
    const byMap = scenario.avoidance_by_alert?.[selectedAlert.alert_id];
    if (byMap) return byMap;
    if (scenario.avoidance.target_alert_id === selectedAlert.alert_id) {
      return scenario.avoidance;
    }
    return {
      ...NO_AVOIDANCE_FALLBACK,
      target_alert_id: selectedAlert.alert_id,
      unavailable_reason: `No avoidance manoeuvre was calculated for ${selectedAlert.secondary_name} (${selectedAlert.tca_utc}).`,
    };
  }, [scenario, selectedAlert]);

  const activeVariantComparison = useMemo(() => {
    if (!scenario || !selectedAlert) return [];
    const byMap = scenario.variant_comparison_by_alert?.[selectedAlert.alert_id];
    if (byMap) return byMap;
    if (selectedAlert.secondary_id === "DEBRIS-ALPHA") return scenario.variant_comparison;
    return [];
  }, [scenario, selectedAlert]);

  const selectedOption = useMemo(() => {
    if (!activeAvoidance.supported) return null;
    return activeAvoidance.options.find((o) => o.option_id === selectedOptionId) ?? null;
  }, [activeAvoidance, selectedOptionId]);

  // Re-bind selectedOptionId strictly whenever selectedAlert changes
  useEffect(() => {
    if (!activeAvoidance.supported) {
      setSelectedOptionId(null);
      return;
    }
    const valid = activeAvoidance.options.some((o) => o.option_id === selectedOptionId);
    if (!valid) {
      setSelectedOptionId(
        activeAvoidance.recommended_option_id ??
          activeAvoidance.options.find((o) => !o.is_baseline)?.option_id ??
          null
      );
    }
  }, [activeAvoidance, selectedAlert?.alert_id]);

  const currentClockUtc = useMemo(
    () => (scenario ? formatUtcTime(scenario.window_start_utc, clockOffsetS) : ""),
    [clockOffsetS, scenario]
  );

  // Evaluate Type B Spacecraft Health Telemetry against the active simulation UTC clock
  const healthResult = useMemo(
    () => evaluateHealthTelemetryLocal(telemetryRecords, currentClockUtc || "2026-12-06T06:00:00Z", healthFeedConnected),
    [currentClockUtc, healthFeedConnected, telemetryRecords]
  );

  const selectedObject = useMemo(() => {
    if (!scenario || !selectedObjectId) return null;
    return scenario.objects.find((o) => o.object_id === selectedObjectId) ?? null;
  }, [scenario, selectedObjectId]);

  const hoveredObject = useMemo(() => {
    if (!scenario || !hoveredMarker) return null;
    return scenario.objects.find((o) => o.object_id === hoveredMarker.objectId) ?? null;
  }, [hoveredMarker, scenario]);

  const handleSelectScenario = useCallback(
    (id: string, defVar: TrackingVariant) => {
      setCustomScenario(null);
      lastReplayRef.current = { id, variant: defVar };
      setScenarioId(id);
      setVariant(defVar);
      setViewMode("globe");
      setSelectedObjectId(null);
      setHoveredMarker(null);
      setReloadTick((t) => t + 1);
    },
    []
  );

  const handleSelectObjectAndFly = useCallback(
    (objectId: string | null) => {
      setHoveredMarker(null);
      if (!objectId) {
        setSelectedObjectId(null);
        return;
      }
      setSelectedObjectId(objectId);
      setViewMode("globe");
      issueCameraCommand("fly-satellite", objectId);
    },
    [issueCameraCommand]
  );

  const handleSelectAlertAndFocus = useCallback(
    (alertId: string) => {
      setSelectedAlertId(alertId);
      if (!scenario) return;
      const al = scenario.alerts.find((a) => a.alert_id === alertId);
      if (al) {
        setSelectedObjectId(al.secondary_id);
        setViewMode("globe");
        issueCameraCommand("fly-satellite", al.primary_id);
      }
    },
    [issueCameraCommand, scenario]
  );

  const handleJumpToTCA = useCallback(() => {
    if (!selectedAlert) return;
    setIsPlaying(false);
    setClockOffsetS(selectedAlert.tca_offset_s);
  }, [selectedAlert]);

  const handleCompareOptions = useCallback(() => {
    if (!activeAvoidance.supported) return;
    const rec =
      activeAvoidance.recommended_option_id ??
      activeAvoidance.options.find((o) => !o.is_baseline)?.option_id ??
      null;
    if (rec) setSelectedOptionId(rec);
    document.getElementById("avoidance-comparison")?.scrollIntoView({
      behavior: reducedMotion ? "auto" : "smooth",
      block: "start",
    });
  }, [activeAvoidance, reducedMotion]);

  // BUG FIX #4 (Section 8.4): Restores baseline replay cleanly after custom TLE screening
  const handleResetDemo = useCallback(() => {
    setIsPlaying(false);
    setViewMode("globe");
    setShowAllCatalog(false);
    setSelectedObjectId(null);
    setHoveredMarker(null);
    setCustomScenario(null);
    const target =
      lastReplayRef.current.id !== "custom-tle-screen"
        ? lastReplayRef.current
        : { id: DEFAULT_SCENARIO_ID, variant: DEFAULT_VARIANT };
    setScenarioId(target.id);
    setVariant(target.variant);
    setReloadTick((t) => t + 1);
    if (target.id === "public-tle-catalog") {
      issueCameraCommand("whole-earth");
    }
  }, [issueCameraCommand]);

  const handleTrySimulatedEncounter = useCallback(() => {
    setFirstVisitDismissed(true);
    setAlertsDrawerOpen(true);
    handleSelectScenario("replay-2-critical-conjunction", "nominal");
  }, [handleSelectScenario]);

  const handleHoverObject = useCallback((objectId: string | null, clientX: number, clientY: number) => {
    if (!objectId || isCompactLayout) {
      setHoveredMarker(null);
      return;
    }
    setHoveredMarker({ objectId, x: clientX, y: clientY });
  }, [isCompactLayout]);

  // Global keyboard controls (Space, ArrowLeft/Right, J, V, R)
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
        setViewMode((m) => {
          const next = m === "globe" ? "encounter" : "globe";
          issueCameraCommand(next === "encounter" ? "encounter" : "whole-earth");
          return next;
        });
      } else if (e.key.toLowerCase() === "r") {
        handleResetDemo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleJumpToTCA, handleResetDemo, issueCameraCommand, openDialog, scenario]);

  const triggerInstallPrompt = async () => {
    if (!installPromptEvent) return;
    await installPromptEvent.prompt();
    await installPromptEvent.userChoice;
    setInstallPromptEvent(null);
  };

  const use2D = !webGLAvailable || force2D;
  const lowGraphics = qualityPreset === "low-graphics";

  const alertsForObject = useCallback(
    (oid: string | null) =>
      oid && scenario
        ? scenario.alerts.filter((a) => a.primary_id === oid || a.secondary_id === oid)
        : [],
    [scenario]
  );

  const healthAlertsForObject = useCallback(
    (oid: string | null) =>
      oid ? healthResult.active_alerts.filter((h) => h.object_id === oid) : [],
    [healthResult.active_alerts]
  );

  return (
    <div
      className={`app-shell ${lowGraphics ? "is-low-graphics" : ""} ${
        !alertsDrawerOpen && !isCompactLayout ? "alerts-collapsed" : ""
      }`}
    >
      <a href="#main-viewport" className="skip-link visually-hidden">
        Skip to orbital viewport
      </a>

      <HeaderBar
        activeScenarioId={scenario?.scenario_id ?? scenarioId}
        activeVariant={scenario?.tracking_variant ?? variant}
        isFictional={scenario?.is_fictional ?? false}
        qualityPreset={qualityPreset}
        force2D={force2D}
        webGLAvailable={webGLAvailable}
        offlineStatus={offlineStatus}
        dataOrigin={dataOrigin}
        isOnline={isOnline}
        canInstallPrompt={Boolean(installPromptEvent)}
        onSelectScenario={handleSelectScenario}
        onSelectVariant={(v) => {
          lastReplayRef.current = { id: scenarioId, variant: v };
          setVariant(v);
        }}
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
          <p>Loading DebrisWatch orbital catalog…</p>
        </main>
      ) : (
        <div className="workspace-grid">
          {!isCompactLayout && alertsDrawerOpen && (
            <div className="desktop-left-rail">
              <AlertsSidebar
                alerts={scenario.alerts}
                selectedAlertId={selectedAlert?.alert_id ?? null}
                clockOffsetS={clockOffsetS}
                windowStartUtc={scenario.window_start_utc}
                isFictional={scenario.is_fictional}
                onSelectAlert={handleSelectAlertAndFocus}
                showAllCatalog={showAllCatalog}
                onToggleShowAllCatalog={() => setShowAllCatalog((v) => !v)}
                objectCount={scenario.objects.length}
                filterConfig={filterConfig}
                onFilterConfigChange={setFilterConfig}
                healthResult={healthResult}
                acknowledgedHealthIds={acknowledgedHealthIds}
                onAcknowledgeHealthAlert={(id) =>
                  setAcknowledgedHealthIds((prev) => new Set(prev).add(id))
                }
                onFocusHealthSatellite={handleSelectObjectAndFly}
                onSubmitTestTelemetry={(rec) => {
                  setHealthFeedConnected(true);
                  setTelemetryRecords((prev) => [...prev, rec]);
                }}
                onDisconnectTestTelemetry={() => {
                  setHealthFeedConnected(false);
                  setTelemetryRecords([]);
                }}
                onCollapse={() => setAlertsDrawerOpen(false)}
              />
            </div>
          )}

          <main id="main-viewport" className="center-stage" tabIndex={-1}>
            <div className="viewport-frame">
              {/* Upper-left Search & Catalogue Provenance Dock + Welcome Paths */}
              <div className="viewport-overlay-top">
                <SearchDock
                  objects={scenario.objects}
                  selectedObjectId={selectedObjectId}
                  plottedCount={workerFrame?.plottedCount ?? scenario.catalog_plotted_count ?? scenario.objects.length}
                  catalogTotalCount={scenario.catalog_total_count ?? scenario.objects.length}
                  failedCount={workerFrame?.failedCount ?? scenario.catalog_failed_count ?? 0}
                  sourceName={scenario.catalog_source_name || scenario.data_source_label}
                  fetchUtc={scenario.catalog_fetch_utc || scenario.window_start_utc}
                  currentClockUtc={currentClockUtc}
                  isOfflineSnapshot={dataOrigin === "offline-snapshot" || !isOnline}
                  canGoBackView={canGoBackView}
                  alertsOpen={alertsDrawerOpen}
                  alertCount={scenario.alerts.length + healthResult.active_alerts.length}
                  isCompact={isCompactLayout}
                  onSelectObject={(oid) => handleSelectObjectAndFly(oid)}
                  onShowWholeEarth={() => {
                    setViewMode("globe");
                    issueCameraCommand("whole-earth");
                  }}
                  onPreviousView={() => issueCameraCommand("previous")}
                  onToggleAlerts={() => setAlertsDrawerOpen((o) => !o)}
                />

                {!firstVisitDismissed && (
                  <aside className="glass-panel onboarding-card" aria-label="Quick Start Guide">
                    <div className="onboarding-head">
                      <span className="onboarding-tip">
                        Drag to rotate Earth. Hover or tap a satellite to inspect it.
                      </span>
                      <button
                        type="button"
                        className="glass-icon-btn"
                        onClick={() => setFirstVisitDismissed(true)}
                        aria-label="Dismiss tip"
                      >
                        ✕
                      </button>
                    </div>
                    <div className="onboarding-actions">
                      <button
                        type="button"
                        className="glass-btn btn-xs"
                        onClick={() => {
                          setFirstVisitDismissed(true);
                          document.getElementById("sat-search-input")?.focus();
                        }}
                      >
                        Explore satellites
                      </button>
                      <button
                        type="button"
                        className="glass-btn btn-xs"
                        onClick={() => {
                          setFirstVisitDismissed(true);
                          setAlertsDrawerOpen(true);
                        }}
                      >
                        Investigate an encounter
                      </button>
                      <button
                        type="button"
                        className="btn-primary btn-xs"
                        onClick={handleTrySimulatedEncounter}
                      >
                        Try a simulated encounter
                      </button>
                    </div>
                  </aside>
                )}

                {!isCompactLayout && selectedObject && (
                  <SatellitePinnedCard
                    object={selectedObject}
                    liveState={workerFrame?.states[selectedObject.object_id] ?? null}
                    conjunctionAlerts={alertsForObject(selectedObject.object_id)}
                    healthAlerts={healthAlertsForObject(selectedObject.object_id)}
                    onDismiss={() => setSelectedObjectId(null)}
                    onFocusAlert={(aid) => handleSelectAlertAndFocus(aid)}
                  />
                )}
              </div>

              {use2D ? (
                <Fallback2DView
                  scenario={scenario}
                  workerFrame={workerFrame}
                  selectedObjectId={selectedObjectId}
                  selectedOrbitRing={selectedOrbitRing}
                  selectedAlert={selectedAlert}
                  selectedOption={selectedOption}
                  clockOffsetS={clockOffsetS}
                  viewMode={viewMode}
                  onHoverObject={handleHoverObject}
                  onSelectObject={handleSelectObjectAndFly}
                />
              ) : (
                <GlobeView
                  scenario={scenario}
                  workerFrame={workerFrame}
                  selectedObjectId={selectedObjectId}
                  selectedOrbitRing={selectedOrbitRing}
                  selectedAlert={selectedAlert}
                  selectedOption={selectedOption}
                  clockOffsetS={clockOffsetS}
                  viewMode={viewMode}
                  qualityPreset={qualityPreset}
                  showAllCatalog={showAllCatalog}
                  reducedMotion={reducedMotion}
                  isCompactLayout={isCompactLayout}
                  cameraCommand={cameraCommand}
                  onCameraHistoryChange={setCanGoBackView}
                  onHoverObject={handleHoverObject}
                  onSelectObject={handleSelectObjectAndFly}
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
              supportsAvoidance={activeAvoidance.supported}
              onTogglePlay={() => setIsPlaying((p) => !p)}
              onSpeedChange={setSpeedMultiplier}
              onScrub={(off) => {
                setIsPlaying(false);
                setClockOffsetS(off);
              }}
              onJumpToTCA={handleJumpToTCA}
              onCompareOptions={handleCompareOptions}
              onResetDemo={handleResetDemo}
              onViewModeChange={(mode) => {
                setViewMode(mode);
                issueCameraCommand(mode === "encounter" ? "encounter" : "whole-earth");
              }}
            />

            <span className="visually-hidden" aria-live="off">
              {scenario.title} · Switch {switchLatencyMs} ms
            </span>
          </main>

          {!isCompactLayout && (
            <div className="desktop-right-rail">
              <EventDetailsPanel
                alert={selectedAlert}
                secondaryObject={secondaryObject}
                avoidance={activeAvoidance}
                variantComparison={activeVariantComparison}
                activeVariant={scenario.tracking_variant}
                selectedOptionId={selectedOption?.option_id ?? null}
                clockOffsetS={clockOffsetS}
                windowStartUtc={scenario.window_start_utc}
                onSelectOption={setSelectedOptionId}
                onSelectVariant={(v) => {
                  lastReplayRef.current = { id: scenarioId, variant: v };
                  setVariant(v);
                }}
                onFlyToEncounter={() => {
                  setViewMode("encounter");
                  issueCameraCommand("encounter");
                }}
                onTrySimulatedEncounter={handleTrySimulatedEncounter}
              />
            </div>
          )}

          {isCompactLayout && (
            <MobileBottomSheet
              scenario={scenario}
              selectedObject={selectedObject}
              selectedLiveState={selectedObject ? workerFrame?.states[selectedObject.object_id] ?? null : null}
              selectedObjConjunctionAlerts={alertsForObject(selectedObject?.object_id ?? null)}
              selectedObjHealthAlerts={healthAlertsForObject(selectedObject?.object_id ?? null)}
              selectedAlert={selectedAlert}
              secondaryObject={secondaryObject}
              activeAvoidance={activeAvoidance}
              activeVariantComparison={activeVariantComparison}
              selectedOption={selectedOption}
              clockOffsetS={clockOffsetS}
              showAllCatalog={showAllCatalog}
              filterConfig={filterConfig}
              healthResult={healthResult}
              acknowledgedHealthIds={acknowledgedHealthIds}
              onSelectAlert={handleSelectAlertAndFocus}
              onSelectOption={setSelectedOptionId}
              onSelectVariant={(v) => {
                lastReplayRef.current = { id: scenarioId, variant: v };
                setVariant(v);
              }}
              onToggleShowAllCatalog={() => setShowAllCatalog((v) => !v)}
              onFilterConfigChange={setFilterConfig}
              onAcknowledgeHealthAlert={(id) =>
                setAcknowledgedHealthIds((prev) => new Set(prev).add(id))
              }
              onFocusSatellite={(oid) => handleSelectObjectAndFly(oid)}
              onDismissPinnedObject={() => setSelectedObjectId(null)}
              onSubmitTestTelemetry={(rec) => {
                setHealthFeedConnected(true);
                setTelemetryRecords((prev) => [...prev, rec]);
              }}
              onDisconnectTestTelemetry={() => {
                setHealthFeedConnected(false);
                setTelemetryRecords([]);
              }}
              onFlyToEncounter={() => {
                setViewMode("encounter");
                issueCameraCommand("encounter");
              }}
              onTrySimulatedEncounter={handleTrySimulatedEncounter}
              onScrub={(off) => {
                setIsPlaying(false);
                setClockOffsetS(off);
              }}
            />
          )}
        </div>
      )}

      {!isCompactLayout && hoveredObject && hoveredMarker && (
        <SatelliteHoverCard
          object={hoveredObject}
          liveState={workerFrame?.states[hoveredObject.object_id] ?? null}
          x={hoveredMarker.x}
          y={hoveredMarker.y}
          conjunctionAlerts={alertsForObject(hoveredObject.object_id)}
          healthAlerts={healthAlertsForObject(hoveredObject.object_id)}
        />
      )}

      <Dialogs
        openDialog={openDialog}
        onClose={() => setOpenDialog(null)}
        offlineStatus={offlineStatus}
        canInstallPrompt={Boolean(installPromptEvent)}
        onTriggerInstall={triggerInstallPrompt}
        onCustomResult={(res) => {
          setCustomScenario(res);
          setScenarioId("custom-tle-screen");
          setScenario(res);
          setDataOrigin("online-api");
          setSelectedAlertId(res.alerts[0]?.alert_id ?? null);
          setSelectedOptionId(null);
          setSelectedObjectId(null);
          setClockOffsetS(
            Math.max(0, (Date.parse(res.default_clock_utc) - Date.parse(res.window_start_utc)) / 1000)
          );
          setViewMode("globe");
          issueCameraCommand("whole-earth");
        }}
      />
    </div>
  );
}

export default App;
