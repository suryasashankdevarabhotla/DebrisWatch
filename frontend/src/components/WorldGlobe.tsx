import { useEarthMap, EarthMapMenu, AtlasTools } from "./EarthMap";
import { flyCameraToReentry, useReentryOverlay } from "./ReentryOverlay";
import { ReentryMenu, ReentryResultsSheet } from "./ReentryPanel";
import { isReentryFeatureEnabled } from "../engine/reentryConfig";
import { loadReentryBundle } from "../engine/reentryClient";
import {
  loadMasterDemoBundle,
  type MasterDemoBundle,
  type UncertaintySummary,
  type WorkerScreeningReport,
} from "../engine/masterClient";
import {
  useMasterGlobeOverlays,
  type HistoricalErs2Replay,
  type HistoricalIridiumReplay,
  type LaunchCorridorVisual,
  type PerformancePreset,
  type UncertaintyVisualState,
} from "./MasterOverlays";
import {
  FlightLaunchPanel,
  GlobalScreeningPanel,
  GroupedOptionsMenu,
  HackathonDemosPanel,
  HistoryEventsPanel,
  type MasterPage,
  OceanMarksPanel,
  PerformancePresetControl,
  ReportsHubPanel,
  UncertaintyPanel,
} from "./MasterMenus";
import type { GlobeControl } from "../engine/bruno";
import type { AlertTone } from "./useBruno";
import { DebrisWatchAI } from "./DebrisWatchAI";
import { SatelliteAlertsWindow } from "./SatelliteAlertsWindow";
import { CameraDiagnosticsModal } from "./CameraDiagnosticsModal";
import { fetchEmergencyInvestigation } from "../engine/aiClient";
import type {
  AIClientCommand,
  AIEmergencyInvestigation,
  AISelectedSatelliteContext,
} from "../types/ai";
import type {
  GroundMode,
  ObservationUpdateReport,
  ReentryFullAnalysisResult,
  ReentryPracticeBundle,
} from "../types/reentry";
import { CategoryMenu, KeyDot } from "./CategoryMenu";
import {
  groups,
  palette,
  type Group,
  categoryOf,
  combineRows,
  countGroups,
  pastRoles,
} from "../engine/categories";
import { useEffect, useMemo, useRef, useState } from "react";
import * as C from "cesium";
import {
  readWorld,
  intervalText,
  type Frame,
  type Satellite,
  type WorldEvent,
  type Snapshot,
} from "../engine/world";
import { HealthReport } from "./HealthAlerts";
import { useIncidents } from "./IncidentMonitor";
import { eventKey } from "../engine/incidents";
import { GlobeTargets } from "../engine/globeTargets";
import { encounterSummary } from "../engine/selectedObject";
import { MissionCard, missionSummary } from "./MissionCard";
import { json2satrec, propagate, eciToEcf, gstime } from "satellite.js";
import "../styles/world.css";
import { ImpactEstimate } from "./ImpactEstimate";

function position(
  xyz: Float64Array,
  offset: number,
  result = new C.Cartesian3(),
) {
  return C.Cartesian3.fromElements(
    xyz[offset],
    xyz[offset + 1],
    xyz[offset + 2],
    result,
  );
}

function FeedStamp({ stamp }: { stamp?: string }) {
  return (
    <>
      {stamp
        ? new Date(stamp).toISOString().replace("T", " ").slice(0, 19) + " UTC"
        : "loading…"}
    </>
  );
}
type Page = MasterPage;
type DashboardProps = {
  openLab: (id: string, use2dMode?: boolean) => void;
  dialog: (kind: "install" | "attribution" | "custom-tle") => void;
};
const colors = Object.fromEntries(
  groups.map((k) => [
    k,
    C.Color.fromCssColorString(palette[k][1]).withAlpha(
      k === "communications" ? 0.76 : 1,
    ),
  ]),
) as Record<Group, C.Color>;
function fit(v: C.Viewer) {
  const frustum = v.camera.frustum as C.PerspectiveFrustum;
  const aspect = v.canvas.clientWidth / Math.max(1, v.canvas.clientHeight);
  const half = Math.atan(
    Math.tan((frustum.fovy ?? Math.PI / 3) / 2) * Math.min(1, aspect) * 0.72,
  );
  const distance = 6378137 / Math.sin(half);
  v.camera.cancelFlight();
  v.camera.setView({
    destination: C.Cartesian3.fromDegrees(77, 19, distance - 6378137),
  });
  v.scene.requestRender();
}
function forecast(s: Satellite, time: number) {
  const rec = json2satrec(s);
  const path: C.Cartesian3[] = [];
  for (let i = 0; i <= 60; i++) {
    const date = new Date(time + i * 30000);
    const state = propagate(rec, date);
    if (!state?.position) return [];
    const pos = eciToEcf(state.position, gstime(date));
    if (!Number.isFinite(pos.x + pos.y + pos.z)) return [];
    path.push(new C.Cartesian3(pos.x * 1000, pos.y * 1000, pos.z * 1000));
  }
  return path;
}
export function WorldGlobe({ openLab, dialog }: DashboardProps) {
  const [page, setPage] = useState<Page | null>(null);
  const [anchor, setAnchor] = useState({ x: 0, y: 0 });
  const [roles, setRoles] = useState<Record<string, string>>({});
  const [paths, setPaths] = useState(true);
  const [hasPath, setHasPath] = useState(false);
  const [preferLeft, setPreferLeft] = useState(false);
  const [size, setSize] = useState(2.1);
  const [filter, setFilter] = useState<number | null>(null);
  const {
    events,
    current,
    items,
    cases,
    ack,
    dismiss,
    review,
    connected,
    simulate,
    problem,
  } = useIncidents();
  const menuButton = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLElement>(null);
  const home = useRef(true);
  const [fullscreenError, setFullscreenError] = useState(false);
  const [full, setFull] = useState(!!document.fullscreenElement);
  useEffect(() => {
    const changed = () => setFull(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", changed);
    const controller = new AbortController();
    fetch("/data/mission-types.json", { signal: controller.signal })
      .then((r) => r.json())
      .then(setRoles)
      .catch(() => {});
    return () => {
      controller.abort();
      document.removeEventListener("fullscreenchange", changed);
    };
  }, []);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (document.querySelector("dialog[open]")) return;
      if (e.key === "Escape") {
        if (page) {
          setPage(null);
          menuButton.current?.focus();
        } else {
          pin(null);
          setHover(null);
        }
      }
      if (e.key === "/" && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) {
        e.preventDefault();
        setPage("Find a satellite");
      }
    }
    function outside(e: PointerEvent) {
      if (
        !menu.current?.contains(e.target as Node) &&
        !menuButton.current?.contains(e.target as Node)
      )
        setPage(null);
    }
    window.addEventListener("keydown", key);
    document.addEventListener("pointerdown", outside);
    return () => {
      window.removeEventListener("keydown", key);
      document.removeEventListener("pointerdown", outside);
    };
  }, [page]);
  const [live, setCatalog] = useState<Snapshot<Satellite> | null>(null);
  const catalog = useMemo(
    () => (live ? { ...live, rows: combineRows(live.rows) } : null),
    [live],
  );
  const [selected, setSelected] = useState(() => new Set(groups));
  const filtered = selected.size < groups.length;
  const single = selected.size === 1 ? [...selected][0] : null;
  const ids = useMemo(
    () =>
      catalog?.rows.map((r, i) =>
        categoryOf(r, roles[r.OBJECT_ID], i >= (live?.rows.length ?? 0)),
      ) ?? [],
    [catalog, live, roles],
  );
  function changeGroups(next: Set<Group>) {
    setSelected(next);
    setHover(null);
    pin(null);
    setQuery("");
  }
  function showAll() {
    changeGroups(new Set(groups));
  }
  useEffect(() => {
    if (menu.current) menu.current.scrollTop = 0;
  }, [page]);

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [query, setQuery] = useState(""),
    [pinned, setPinned] = useState<number | null>(null);
  const [cardHidden, setCardHidden] = useState(false);
  const [showCameraDiag, setShowCameraDiag] = useState(false);
  const handTargets = useMemo(() => new GlobeTargets(), []);
  function pin(index: number | null) {
    setCardHidden(false);
    setPinned(index);
  }
  const [hover, setHover] = useState<number | null>(null);
  const [frame, setFrame] = useState<Frame | null>(null),
    [webgl, setWebgl] = useState(true);
  useEffect(() => {
    problem("webgl", !webgl);
    problem("worker", !!errors.worker);
    problem("catalog", !!errors.catalog);
  }, [problem, errors, webgl]);
  useEffect(
    () => () => {
      for (const key of ["webgl", "worker", "catalog"]) problem(key, false);
    },
    [problem],
  );
  const counts = useMemo(() => countGroups(ids, frame?.xyz), [ids, frame]);
  const visible = groups.reduce(
    (sum, k) => sum + (selected.has(k) ? counts[k] : 0),
    0,
  );
  const [selectedEvent, selectEvent] = useState<WorldEvent | null>(null);
  const host = useRef<HTMLDivElement>(null),
    viewer = useRef<C.Viewer | null>(null);
  const layer = useRef<C.PointPrimitiveCollection | null>(null);
  const previousMark = useRef<number | null>(null);
  const [ready, setReady] = useState(false);
  const map = useEarthMap(viewer, ready);
  const reentryEnabled = useMemo(() => isReentryFeatureEnabled(), []);
  const [reentryBundle, setReentryBundle] = useState<ReentryPracticeBundle | null>(null);
  const [reentryBundleOrigin, setReentryBundleOrigin] = useState<"online-api" | "offline-snapshot" | null>(null);
  const [reentryBundleError, setReentryBundleError] = useState<string | null>(null);
  const [reentryResult, setReentryResult] = useState<ReentryFullAnalysisResult | null>(null);
  const [reentryObsUpdate, setReentryObsUpdate] = useState<ObservationUpdateReport | null>(null);
  const [reentryMode, setReentryMode] = useState<GroundMode>("simulation");
  const [reentryContourLevel, setReentryContourLevel] = useState<string>("95%");
  const [showExerciseSamples, setShowExerciseSamples] = useState<boolean>(false);
  const [timelineIndex, setTimelineIndex] = useState<number>(0);
  const [showReentrySheet, setShowReentrySheet] = useState<boolean>(false);

  const [masterBundle, setMasterBundle] = useState<MasterDemoBundle | null>(null);
  const [perfPreset, setPerfPreset] = useState<PerformancePreset>(() =>
    typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)")?.matches ? "Low" : "Balanced"
  );
  const [screeningReport, setScreeningReport] = useState<WorkerScreeningReport | null>(null);
  const [uncertaintySummary, setUncertaintySummary] = useState<UncertaintySummary | null>(null);
  const [uncertaintyVis, setUncertaintyVis] = useState<UncertaintyVisualState | null>(null);
  const [showPointNemo, setShowPointNemo] = useState<boolean>(true);
  const [showArchive2023Rigs, setShowArchive2023Rigs] = useState<boolean>(false);
  const [showReentryHeatmap, setShowReentryHeatmap] = useState<boolean>(true);
  const [iridiumReplay, setIridiumReplay] = useState<HistoricalIridiumReplay | null>(null);
  const [ers2Replay, setErs2Replay] = useState<HistoricalErs2Replay | null>(null);
  const [launchCorridor, setLaunchCorridor] = useState<LaunchCorridorVisual | null>(null);
  const [historyScrub, setHistoryScrub] = useState<number>(0.55);

  // DebrisWatch AI & interconnected floating windows (Window A + B + C)
  const [aiOpen, setAiOpen] = useState<boolean>(false);
  const [aiContextDismissed, setAiContextDismissed] = useState<boolean>(false);
  const [aiPromptQueue, setAiPromptQueue] = useState<{ id: number; text: string } | null>(null);
  const [alertsWinInv, setAlertsWinInv] = useState<AIEmergencyInvestigation | null>(null);
  const prevPoseRef = useRef<{ destination: C.Cartesian3; direction: C.Cartesian3; up: C.Cartesian3 } | null>(null);
  const aiSeqRef = useRef(0);

  useEffect(() => {
    setAiContextDismissed(false);
  }, [pinned]);

  function saveCameraPose() {
    const v = viewer.current;
    if (!v || v.isDestroyed()) return;
    prevPoseRef.current = {
      destination: v.camera.position.clone(),
      direction: v.camera.direction.clone(),
      up: v.camera.up.clone(),
    };
  }

  function queueAIPrompt(text: string) {
    aiSeqRef.current += 1;
    setAiOpen(true);
    setAiPromptQueue({ id: aiSeqRef.current, text });
  }

  const activeContour = useMemo(() => {
    const cs = reentryResult?.footprint.contours ?? [];
    return cs.find((c) => c.level_label === reentryContourLevel) ?? cs[cs.length - 1] ?? null;
  }, [reentryResult, reentryContourLevel]);

  const activeSatCoords = useMemo((): { name: string; xyz: [number, number, number] } | null => {
    if (!catalog?.rows.length || !frame?.xyz) return null;
    const idx = pinned ?? catalog.rows.findIndex((r) => Number(r.NORAD_CAT_ID) === 25544);
    const useIdx = idx >= 0 ? idx : 0;
    const x = frame.xyz[useIdx * 3];
    const y = frame.xyz[useIdx * 3 + 1];
    const z = frame.xyz[useIdx * 3 + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
    return {
      name: catalog.rows[useIdx]?.OBJECT_NAME || `NORAD ${catalog.rows[useIdx]?.NORAD_CAT_ID}`,
      xyz: [x, y, z],
    };
  }, [catalog, frame, pinned]);

  useEffect(() => {
    let active = true;
    loadMasterDemoBundle()
      .then(({ bundle }) => {
        if (!active) return;
        setMasterBundle(bundle);
        if (bundle.cached_global_screening) setScreeningReport((prev) => prev ?? bundle.cached_global_screening);
        if (bundle.sample_uncertainty_6x6) setUncertaintySummary((prev) => prev ?? bundle.sample_uncertainty_6x6);
      })
      .catch(() => {
        // offline bundle missing only in non-bundled unit test mocks
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const onFocusEvt = (ev: Event) => {
      const norad = (ev as CustomEvent<{ noradId?: number }>).detail?.noradId;
      if (!norad || !catalog?.rows) return;
      const i = catalog.rows.findIndex((r) => Number(r.NORAD_CAT_ID) === norad);
      if (i >= 0) focus(i);
    };
    window.addEventListener("dw-focus-satellite", onFocusEvt);
    return () => window.removeEventListener("dw-focus-satellite", onFocusEvt);
  });

  useReentryOverlay(viewer, ready, {
    active: reentryEnabled && !!reentryResult,
    result: reentryResult,
    activeContour,
    obsUpdate: reentryObsUpdate,
    showExerciseSamples,
    timelineIndex,
  });

  useMasterGlobeOverlays({
    viewer,
    ready,
    perfPreset,
    uncertaintyVis,
    oceanMarks: masterBundle?.ocean_marks ?? null,
    showPointNemo,
    showArchive2023Rigs,
    reentryHeatmapResult: reentryResult,
    showReentryHeatmap,
    iridiumReplay,
    ers2Replay,
    launchCorridor,
    historyScrubFraction: historyScrub,
  });

  useEffect(() => {
    if (!reentryEnabled || (page !== "Flight & re-entry" && page !== "Ground")) return;
    if (reentryBundle) return;
    const ac = new AbortController();
    loadReentryBundle(ac.signal)
      .then(({ bundle, origin }) => {
        if (!ac.signal.aborted) {
          setReentryBundle(bundle);
          setReentryBundleOrigin(origin);
          setReentryBundleError(null);
        }
      })
      .catch((err) => {
        if (!ac.signal.aborted) {
          setReentryBundleError(err instanceof Error ? err.message : "Failed to load practice bundle.");
        }
      });
    return () => ac.abort();
  }, [reentryEnabled, page, reentryBundle]);

  function clearReentry() {
    setReentryResult(null);
    setReentryObsUpdate(null);
    setShowReentrySheet(false);
    setShowExerciseSamples(false);
    setTimelineIndex(0);
    setUncertaintyVis(null);
    setIridiumReplay(null);
    setErs2Replay(null);
    setLaunchCorridor(null);
  }

  function flyToDeg(lat: number, lon: number, altM: number) {
    const v = viewer.current;
    if (!v || v.isDestroyed()) return;
    home.current = false;
    v.camera.cancelFlight();
    v.camera.flyTo({
      destination: C.Cartesian3.fromDegrees(lon, lat, altM),
      duration: matchMedia("(prefers-reduced-motion:reduce)").matches ? 0 : 1.05,
    });
  }

  function focusNoradId(noradId: number) {
    const i = catalog?.rows.findIndex((r) => Number(r.NORAD_CAT_ID) === noradId) ?? -1;
    if (i >= 0) focus(i);
  }

  async function runHackathonDemo(demoId: string) {
    if (demoId === "demo-1") return openLab("replay-1-harmless-crossing");
    if (demoId === "demo-2") return openLab("replay-2-critical-conjunction");
    if (demoId === "demo-3") return openLab("replay-3-degraded-tracking");
    if (demoId === "demo-4") {
      clearReentry();
      setPage("Launch monitor");
      setLaunchCorridor({
        mission_name: "DEMO 4 — Liftoff +0s Baseline Corridor",
        timing_offset_s: 0,
        points: Array.from({ length: 10 }, (_, k) => ({
          t_offset_s: k * 60,
          lat_deg: 13.7 + k * 0.65,
          lon_deg: 80.2 + k * 1.45,
          alt_km: 5 + k * 46,
        })),
      });
      flyToDeg(16.5, 85.0, 2_900_000);
      return;
    }
    if (demoId === "demo-5" && masterBundle?.historical_iridium_cosmos) {
      clearReentry();
      setIridiumReplay(masterBundle.historical_iridium_cosmos);
      setHistoryScrub(0.5);
      setPage("Historical events");
      flyToDeg(72.51, 97.88, 3_600_000);
      return;
    }
    if (demoId === "demo-6" && masterBundle?.historical_ers2_reentry) {
      clearReentry();
      setErs2Replay(masterBundle.historical_ers2_reentry);
      setHistoryScrub(0.65);
      setPage("Historical events");
      flyToDeg(36.1, -154.5, 4_200_000);
      return;
    }
    if (demoId === "demo-7") {
      clearReentry();
      const b = reentryBundle ?? (await loadReentryBundle()).bundle;
      if (b) {
        setReentryBundle(b);
        const coastal = b.presets["sim-coastal-kakinada"] ?? Object.values(b.presets)[0];
        const compatibleObs =
          b.precomputed_observation_updates["compatible"] ??
          Object.values(b.precomputed_observation_updates)[0] ??
          null;
        if (coastal) {
          setReentryResult(coastal);
          setReentryObsUpdate(compatibleObs);
          setReentryMode("simulation");
          setShowReentrySheet(true);
          setPage("Ground");
          const v = viewer.current;
          if (v) flyCameraToReentry(v, coastal);
        }
      }
      return;
    }
    if (demoId === "demo-8") {
      setPage(null);
      simulate("fault");
      void fetchEmergencyInvestigation("battery_thermal").then((inv) => {
        if (inv) setAlertsWinInv(inv);
      });
      return;
    }
    if (demoId === "demo-9") {
      setPage(null);
      void fetchEmergencyInvestigation("collision_critical").then((inv) => {
        if (inv) setAlertsWinInv(inv);
      });
      queueAIPrompt("Demo 9: highest predicted collision risk in the fictional exercise");
    }
  }

  function executeAICommand(cmd: AIClientCommand) {
    const p = cmd.params ?? {};
    if (cmd.command === "focus_satellite") {
      const nid = Number(p.norad_id);
      if (Number.isFinite(nid)) focusNoradId(nid);
    } else if (cmd.command === "fly_to_location") {
      saveCameraPose();
      flyToDeg(Number(p.lat ?? 20.59), Number(p.lon ?? 78.96), Number(p.alt_m ?? 2_200_000));
    } else if (cmd.command === "previous_view") {
      const v = viewer.current;
      const prev = prevPoseRef.current;
      if (v && !v.isDestroyed() && prev) {
        v.camera.flyTo({
          destination: prev.destination,
          orientation: { direction: prev.direction, up: prev.up },
          duration: 0.7,
        });
      }
    } else if (cmd.command === "filter_categories") {
      const reqGroups = (p.groups as string[]) ?? [];
      if (reqGroups.includes("all")) {
        changeGroups(new Set(groups));
      } else {
        const valid = reqGroups.filter((g): g is Group => (groups as string[]).includes(g));
        if (valid.length) changeGroups(new Set(valid));
      }
    } else if (cmd.command === "show_whole_earth") {
      reset();
    } else if (cmd.command === "set_trajectory_visible") {
      setPaths(Boolean(p.visible ?? true));
    } else if (cmd.command === "toggle_point_nemo") {
      setShowPointNemo(Boolean(p.visible ?? true));
    } else if (cmd.command === "toggle_oil_rigs") {
      setShowArchive2023Rigs(Boolean(p.visible ?? true));
    } else if (cmd.command === "open_encounter_lab") {
      openLab(String(p.scenario_id ?? "replay-2-critical-conjunction"));
    } else if (cmd.command === "open_reentry_kakinada") {
      void runHackathonDemo("demo-7");
    } else if (cmd.command === "open_alerts_window") {
      if (p.investigation) {
        setAlertsWinInv(p.investigation as AIEmergencyInvestigation);
      } else if (p.demo === "battery") {
        void runHackathonDemo("demo-8");
      } else { alerts(); }
    } else if (cmd.command === "open_launch_monitor") {
      void runHackathonDemo("demo-4");
    } else if (cmd.command === "open_global_screening") {
      setPage("Global screening");
    } else if (cmd.command === "open_historical_iridium") {
      void runHackathonDemo("demo-5");
    } else if (cmd.command === "open_historical_ers2") {
      void runHackathonDemo("demo-6");
    } else if (cmd.command === "show_uncertainty_ellipsoid") {
      const unc = uncertaintySummary ?? masterBundle?.sample_uncertainty_6x6;
      if (unc?.position_sigma_rtn_m && activeSatCoords) {
        setUncertaintyVis({
          satName: activeSatCoords.name,
          xyzMeters: activeSatCoords.xyz,
          sigmaPosMeters: unc.position_sigma_rtn_m as [number, number, number],
          label: unc.uncertainty_label,
        });
      }
    }
  }
  useEffect(() => {
    const ac = new AbortController();
    async function load<T>(kind: string, apply: (s: Snapshot<T>) => void) {
      try {
        const s = await readWorld<T>(kind, ac.signal);
        if (!ac.signal.aborted) {
          apply(s);
          setErrors((e) => ({ ...e, [kind]: "" }));
        }
      } catch {
        if (!ac.signal.aborted)
          setErrors((e) => ({ ...e, [kind]: `Could not update ${kind}.` }));
      }
    }
    function refresh() {
      void load<Satellite>("catalog", (s) =>
        setCatalog((old) => (old?.captured === s.captured ? old : s)),
      );
    }
    refresh();
    const first = setTimeout(refresh, 55000),
      periodic = setInterval(refresh, 15 * 60000);

    return () => {
      ac.abort();
      clearInterval(periodic);
      clearTimeout(first);
    };
  }, []);
  useEffect(() => {
    if (!host.current) return;
    let v: C.Viewer;
    try {
      v = new C.Viewer(host.current, {
        timeline: false,
        animation: false,
        baseLayer: false,
        baseLayerPicker: false,
        geocoder: false,
        homeButton: false,
        sceneModePicker: false,
        navigationHelpButton: false,
        selectionIndicator: false,
        infoBox: false,
        fullscreenButton: false,
        showRenderLoopErrors: false,
        requestRenderMode: true,
        maximumRenderTimeChange: Infinity,
      });
    } catch {
      host.current?.replaceChildren();
      setWebgl(false);
      return;
    }
    viewer.current = v;
    setReady(true);
    v.scene.globe.baseColor = C.Color.fromCssColorString("#173853");
    v.scene.backgroundColor = C.Color.fromCssColorString("#030914");
    if (v.scene.sun) v.scene.sun.show = false;
    if (v.scene.moon) v.scene.moon.show = false;
    v.scene.globe.depthTestAgainstTerrain = true;
    v.scene.globe.enableLighting = false;
    v.scene.globe.showGroundAtmosphere = true;
    v.scene.globe.atmosphereLightIntensity = 7;
    v.scene.screenSpaceCameraController.minimumZoomDistance = 150;
    v.scene.globe.preloadSiblings = false;
    v.scene.globe.preloadAncestors = false;
    v.scene.screenSpaceCameraController.maximumZoomDistance = 150000000;
    v.scene.screenSpaceCameraController.enableTilt = false;
    fit(v);
    const resize = new ResizeObserver(() => {
      v.resize();
      if (home.current) fit(v);
    });
    resize.observe(host.current);
    const interact = () => {
      home.current = false;
      setHover(null);
    };
    v.canvas.addEventListener("wheel", interact);
    v.canvas.addEventListener("pointerdown", interact);
    void C.SingleTileImageryProvider.fromUrl("/earth.jpg")
      .catch(() =>
        C.TileMapServiceImageryProvider.fromUrl(
          "/cesium/Assets/Textures/NaturalEarthII",
          { maximumLevel: 2 },
        ),
      )
      .then((provider) => {
        if (!v.isDestroyed()) {
          const imagery = v.imageryLayers.addImageryProvider(provider, 0);
          imagery.brightness = 0.92;
          imagery.contrast = 1.08;
          v.scene.requestRender();
        }
      })
      .catch(() => {});
    const pick = (pos: C.Cartesian2, width: number) => {
      const id = v.scene.pick(pos, width, width)?.id;
      return typeof id === "number" ? id : null;
    };
    let lastHover: { id: number; pos: C.Cartesian2 } | null = null;
    const handler = new C.ScreenSpaceEventHandler(v.scene.canvas);
    let timer: ReturnType<typeof setTimeout>;
    const leave = () => {
      lastHover = null;
      clearTimeout(timer);
      setHover(null);
    };
    handler.setInputAction((m: C.ScreenSpaceEventHandler.MotionEvent) => {
      clearTimeout(timer);
      if (!window.matchMedia("(hover: hover)").matches) return;
      const pos = C.Cartesian2.clone(m.endPosition);
      timer = setTimeout(() => {
        const id = pick(pos, 7);
        lastHover = id === null ? null : { id, pos };
        setHover(id);
        if (id !== null) setAnchor({ x: pos.x, y: pos.y });
      }, 65);
    }, C.ScreenSpaceEventType.MOUSE_MOVE);
    handler.setInputAction((m: C.ScreenSpaceEventHandler.PositionedEvent) => {
      const hovered =
        lastHover && C.Cartesian2.distance(lastHover.pos, m.position) < 5
          ? lastHover.id
          : null;
      leave();
      pin(
        hovered ??
          pick(
            m.position,
            window.matchMedia("(pointer: coarse)").matches ? 19 : 9,
          ),
      );
    }, C.ScreenSpaceEventType.LEFT_CLICK);
    v.scene.canvas.addEventListener("pointerleave", leave);
    return () => {
      clearTimeout(timer);
      resize.disconnect();
      handler.destroy();
      v.canvas.removeEventListener("pointerleave", leave);
      v.canvas.removeEventListener("wheel", interact);
      v.canvas.removeEventListener("pointerdown", interact);
      viewer.current = null;
      v.destroy();
    };
  }, []);
  useEffect(() => {
    if (!catalog) return;
    pin(null);
    setHover(null);
    setFrame(null);
    const worker = new Worker(
      new URL("../engine/world.worker.ts", import.meta.url),
      { type: "module" },
    );
    let timer: ReturnType<typeof setTimeout>;
    worker.onmessage = ({ data }: { data: Frame }) => {
      setFrame(data);
      setErrors((prev) => (prev.worker ? { ...prev, worker: "" } : prev));
      timer = setTimeout(() => worker.postMessage({ time: Date.now() }), 5000);
    };
    worker.onerror = () =>
      setErrors((e) => ({ ...e, worker: "Orbit calculation unavailable." }));
    worker.postMessage({ rows: catalog.rows, time: Date.now() });
    return () => {
      clearTimeout(timer);
      worker.terminate();
    };
  }, [catalog]);
  useEffect(() => {
    const v = viewer.current;
    if (!v || !catalog || !ready) return;
    const points = v.scene.primitives.add(
      new C.PointPrimitiveCollection(),
    ) as C.PointPrimitiveCollection;
    layer.current = points;
    previousMark.current = null;
    catalog.rows.forEach((_, i) =>
      points.add({ id: i, show: false, pixelSize: 2.1, color: colors.unknown }),
    );
    return () => {
      layer.current = null;
      if (!v.isDestroyed()) v.scene.primitives.remove(points);
    };
  }, [catalog, ready]);
  useEffect(() => {
    const points = layer.current;
    if (!frame || !points || points.length !== frame.xyz.length / 3) return;
    const p = new C.Cartesian3();
    for (let i = 0; i < points.length; i++) {
      const dot = points.get(i),
        offset = i * 3;
      dot.show = selected.has(ids[i]) && Number.isFinite(frame.xyz[offset]);
      if (dot.show) dot.position = position(frame.xyz, offset, p);
    }
    viewer.current?.scene.requestRender();
  }, [frame, ready, ids, selected]);
  const baseSize = useMemo(
    () =>
      ids.map((k) =>
        Math.min(
          9,
          size *
            (filtered
              ? 1.8
              : k === "communications"
                ? 1
                : k === "agriculture" || k === "mapping" || k === "inactive"
                  ? 2.45
                  : 1.56),
        ),
      ),
    [ids, size, filtered],
  );
  useEffect(() => {
    const points = layer.current;
    if (!points || points.length !== ids.length) return;
    for (let i = 0; i < points.length; i++) {
      const dot = points.get(i);
      dot.pixelSize = baseSize[i];
      dot.color = colors[ids[i]];
      dot.outlineWidth = 0;
    }
    viewer.current?.scene.requestRender();
  }, [ids, baseSize, ready]);
  const chosen = pinned ?? hover;
  const active =
    page || chosen === null || !selected.has(ids[chosen]) ? null : chosen;
  useEffect(() => {
    const points = layer.current;
    if (!points) return;
    const last = previousMark.current;
    if (last !== null && last < points.length) {
      const dot = points.get(last);
      dot.pixelSize = baseSize[last];
      dot.outlineWidth = 0;
    }
    if (active !== null && active < points.length) {
      const dot = points.get(active);
      dot.pixelSize = 11;
      dot.outlineWidth = 2;
      dot.outlineColor = C.Color.YELLOW;
    }
    previousMark.current = active;
    viewer.current?.scene.requestRender();
  }, [active, ready, baseSize]);
  const sat = active === null ? null : catalog?.rows[active];
  useEffect(() => {
    const v = viewer.current;
    setHasPath(false);
    if (
      !paths ||
      !sat ||
      !v ||
      !frame ||
      active === null ||
      !Number.isFinite(frame.xyz[active * 3])
    )
      return;
    const positions = forecast(sat, frame.time);
    if (positions.length < 2) return;
    const next = C.SceneTransforms.worldToWindowCoordinates(
      v.scene,
      positions[6],
    );
    const origin = C.SceneTransforms.worldToWindowCoordinates(
      v.scene,
      positions[0],
    );
    setPreferLeft(!!next && !!origin && next.x > origin.x);
    const track = v.entities.add({
      polyline: {
        positions,
        arcType: C.ArcType.NONE,
        width: 2.3,
        material: C.Color.fromCssColorString("#ffe38b"),
      },
    });
    setHasPath(true);
    v.scene.requestRender();
    return () => {
      if (!v.isDestroyed()) {
        v.entities.remove(track);
        v.scene.requestRender();
      }
    };
  }, [sat, paths, frame, active]);
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!catalog) return [];
    const results: number[] = [];
    for (let i = 0; i < catalog.rows.length && results.length < 12; i++) {
      if (!selected.has(ids[i])) continue;
      const r = catalog.rows[i];
      if (
        r.OBJECT_NAME.toLowerCase().includes(q) ||
        Number(r.NORAD_CAT_ID) === Number(q)
      )
        results.push(i);
    }
    return results;
  }, [query, catalog, ids, selected]);
  const upcoming = useMemo(
    () =>
      events?.rows.filter((e) => {
        const t = Date.parse(e.utc);
        return t >= current && t <= current + 86400000;
      }) ?? [],
    [events, current],
  );
  const related =
    filter !== null
      ? upcoming.filter((e) => e.a === filter || e.b === filter)
      : upcoming;
  const latestEvent = events?.rows[events.rows.length - 1];
  const coverageEnded = !!latestEvent && Date.parse(latestEvent.utc) < current;
  const ev =
    (selectedEvent &&
      related.find((e) => eventKey(e) === eventKey(selectedEvent))) ||
    related[0];
  function focus(i: number) {
    clearReentry();
    map.setMarker(null);
    map.setMode("Auto");
    if (!selected.has(ids[i])) setSelected(new Set(groups));
    setPage(null);
    pin(i);
    setHover(null);
    selectEvent(null);
    if (!frame || !Number.isFinite(frame.xyz[3 * i])) return;
    const point = position(frame.xyz, i * 3);
    home.current = false;
    viewer.current?.camera.flyToBoundingSphere(new C.BoundingSphere(point, 1), {
      duration: matchMedia("(prefers-reduced-motion:reduce)").matches ? 0 : 0.7,
      offset: new C.HeadingPitchRange(0, -1.48, 4800000),
    });
  }
  function alerts(id: number | null = null, event: WorldEvent | null = null) {
    setFilter(id);
    selectEvent(event);
    setPage("Alerts");
  }
  function reset() {
    clearReentry();
    setPage(null);
    pin(null);
    setHover(null);
    map.setMarker(null);
    map.setMode("Auto");
    home.current = true;
    const v = viewer.current;
    if (v) fit(v);
  }
  function openDialog(which: Parameters<DashboardProps["dialog"]>[0]) {
    setPage(null);
    dialog(which);
  }
  const alarmCount = items.length;
  const top = items[0];
  const demoNotice = top?.health?.r.norad_id === 0;
  const trigger = top?.health?.metrics.find(m=>m.violated || m.projected)?.p;
  const alarm:AlertTone|null = top ? {
    key:top.key,
    level:demoNotice ? "Simulation" : top.priority <= 2 ? "Critical" : "Warning",
    en:demoNotice ? "Simulation. Check the battery exercise." :
      top.health ? "Health alert for NORAD " + top.health.r.norad_id + ". Review the dashboard." :
      top.approach ? "Predicted close approach. Review the dashboard." : "Monitoring service warning. Check data sources.",
    te:demoNotice ? "అనుకరణ. బ్యాటరీ హెచ్చరిక చూడండి." : "హెచ్చరిక. డాష్‌బోర్డ్ చూడండి.",
    hi:demoNotice ? "अभ्यास। बैटरी की चेतावनी देखें।" : "चेतावनी। डैशबोर्ड देखें।",
  } : alertsWinInv?.is_simulation ? {
    key: alertsWinInv.investigation_id, level:"Simulation",
    en:"Simulated incident. Review the exercise.",te:"అనుకరణ వివరాలు చూడండి.",hi:"अभ्यास का विवरण देखें।"
  } : null;
  const selectedId = Number(sat?.NORAD_CAT_ID);
  const healthCase = cases.find(c => c.r.norad_id === selectedId);
  const health = healthCase?.r.issue || (connected ? "No current issue reported" : "Unknown · operator feed offline");
  const encounter = useMemo(() => pinned === null ? "" :
    encounterSummary(selectedId, events, current), [selectedId, pinned, events, current]);
  const controls:GlobeControl = {
    available: webgl && ready,
    move:(theta,phi,zoom)=>{
      const v=viewer.current;
      if(!v || v.isDestroyed() || page || document.querySelector("dialog[open]"))return;
      const cam=v.camera;
      cam.cancelFlight();
      home.current=false;
      const h=cam.positionCartographic.height;
      const gain=Math.max(.00001,Math.min(1,h/8000000));
      if(theta) cam.rotateRight(Math.max(-.12,Math.min(.12,-theta))*gain);
      if(phi) cam.rotateUp(Math.max(-.12,Math.min(.12,-phi))*gain);
      if(zoom!==1) cam.zoomIn(h-Math.min(150000000,Math.max(150,h*zoom)));
      v.scene.requestRender();
    },
    nearby:p=>{
      const v = viewer.current;
      if (!v || v.isDestroyed() || !frame || !catalog || page ||
          document.querySelector("dialog[open]")) return [];
      return handTargets.near(v, frame, catalog.rows, ids, selected, p);
    },
    pick:target=>{
      const i = target.index;
      if (Number(catalog?.rows[i]?.NORAD_CAT_ID) !== target.id ||
          !controls.nearby(target).some(t => t.id === target.id && t.index === i)) return false;
      setHover(null);
      pin(i);
      setPaths(true);
      setAiContextDismissed(false);
      return true;
    },
    gesture:action=>{
      if (page || document.querySelector("dialog[open]")) return "Close the panel first";
      if (action === "reset") { reset(); return "Whole Earth"; }
      if (action === "clear") { pin(null); setHover(null); return "Selection cleared"; }
      if (pinned === null || !sat) return "Point to select a satellite first";
      if (action === "hide") { setCardHidden(true); return "Card hidden · selection kept"; }
      if (action === "open") {
        setCardHidden(false);
        setAiContextDismissed(false);
        return "Showing " + sat.OBJECT_NAME;
      }
      if (!frame || !Number.isFinite(frame.xyz[pinned * 3])) return "Orbit unavailable";
      setPaths(true);
      return "30-minute trajectory requested";
    },
    selectedAnswer:kind=>{
      if (pinned === null || !sat) return "Select a satellite first.";
      const label = sat.OBJECT_NAME + " (NORAD " + sat.NORAD_CAT_ID + "). ";
      if (kind === "risk") return label + encounter;
      const [role, goal] = missionSummary(sat, ids[pinned], roles[sat.OBJECT_ID] ?? pastRoles[sat.OBJECT_ID]);
      const altitude = frame && Number.isFinite(frame.xyz[pinned * 3]) ?
        C.Cartographic.fromCartesian(position(frame.xyz, pinned * 3)).height / 1000 : null;
      return label + (ids[pinned] === "inactive" ? "Listed inactive. Former mission. " : "") +
        role + ". " + goal + (altitude === null ? "" : " Predicted altitude " +
        altitude.toFixed(1) + " km.") + " Health status is " + health;
    },
    reset, showAlerts:()=>alerts(), screen:()=>setPage("Global screening"),
    demo:id=>void runHackathonDemo(id),focus:n=>{setAiContextDismissed(false);focusNoradId(n)},
    trajectory:()=>setPaths(true),
  };
  return (
    <main className={map.street ? "world street-active" : "world"}>
      <div
        ref={host}
        className={
          pinned !== null && !cardHidden && !page ? "world-canvas inspecting" : "world-canvas"
        }
        aria-label="Interactive satellite globe"
      />
      <AtlasTools
        map={map}
        reset={reset}
        open={() => setPage("Map & places")}
      />
      <div className="brand-lockup">
        <img src="/icons/icon.svg" alt="" />
        <strong>
          Debris<span>Watch</span>
        </strong>
      </div>
      <div className="world-tools">
        <time>
          {new Date(current).toISOString().slice(11, 19)} <span>UTC</span>
        </time>
        <button
          ref={menuButton}
          aria-label="Options"
          aria-expanded={!!page}
          aria-controls="world-options"
          className="glass options-button"
          title="Options"
          onClick={() => setPage(page ? null : "Options")}
        >
          <span aria-hidden="true">•••</span>
          {!!alarmCount && <i />}
        </button>
      </div>
      {!webgl && (
        <div className="glass world-nogl" role="region" aria-label="2D Fallback Notice">
          <p>
            3D WebGL is unavailable on this device. Open Options to search the catalogue or switch to the 2D replay view.
          </p>
          <button
            type="button"
            className="action"
            onClick={() => openLab("public-tle-catalog", true)}
          >
            Open 2D fallback replay
          </button>
        </div>
      )}
      <footer className="world-footer">
        {filtered ? (
          <div className="selected-total">
            {single && <KeyDot group={single} />}
            <b>{visible.toLocaleString("en-US")}</b> ·{" "}
            {single ? palette[single][0] : selected.size + " categories"}{" "}
            <button className="filter-reset" onClick={showAll}>
              Show all
            </button>
          </div>
        ) : (
          <div>
            <b>{frame ? frame.count.toLocaleString("en-US") : "…"}</b>{" "}
            satellites <span>·</span>{" "}
            {catalog ? "Predicted positions" : "Loading catalogue"}
          </div>
        )}
        <span className="hint">
          {matchMedia("(pointer: coarse)").matches
            ? "Tap to inspect"
            : "Hover to inspect · Click to pin"}
        </span>
      </footer>
      {active !== null && !cardHidden && sat && (
        <MissionCard
          key={sat.NORAD_CAT_ID}
          health={health} encounter={encounter}
          index={active}
          sat={sat}
          frame={frame}
          hasPath={hasPath}
          group={ids[active]}
          code={roles[sat.OBJECT_ID] ?? pastRoles[sat.OBJECT_ID]}
          anchor={anchor}
          preferLeft={preferLeft}
          pinned={pinned !== null}
          close={() => {
            pin(null);
            setHover(null);
          }}
          onAskAI={() => {
            setAiContextDismissed(false);
            setAiOpen(true);
          }}
          onRunSimulation={() => openLab("replay-2-critical-conjunction")}
          onTrackSatellite={() => {
            setPaths(true);
            focus(active);
          }}
          showAlerts={() => alerts(Number(sat.NORAD_CAT_ID))}
        />
      )}
      {reentryEnabled && reentryResult && showReentrySheet && (
        <ReentryResultsSheet
          result={reentryResult}
          activeContour={activeContour}
          obsUpdate={reentryObsUpdate}
          showExerciseSamples={showExerciseSamples}
          onClose={() => setShowReentrySheet(false)}
          onExitAll={() => {
            clearReentry();
            reset();
          }}
        />
      )}
      {page && (
        <aside
          ref={menu}
          id="world-options"
          className="world-menu glass"
          aria-label={page}
        >
          <div className="menu-heading">
            {page !== "Options" && (
              <button
                aria-label="Back to options"
                onClick={() => setPage(page === "Ground" ? "Flight & re-entry" : "Options")}
              >
                ‹
              </button>
            )}
            <h2>{page}</h2>
            <button aria-label="Close options" onClick={() => setPage(null)}>
              ×
            </button>
          </div>
          {page === "Map & places" && (
            <EarthMapMenu
              map={map}
              select={(p) => {
                pin(null);
                setHover(null);
                setPage(null);
                home.current = false;
                map.fly(p);
              }}
              reset={reset}
            />
          )}
          {page === "Flight & re-entry" && reentryEnabled && (
            <>
              <button onClick={() => setPage("Launch monitor")}>
                10. Rocket Launch Monitoring &amp; Timing <span>›</span>
              </button>
              <button onClick={() => setPage("Historical events")}>
                11. Historical Events (Iridium-33 / ERS-2) <span>›</span>
              </button>
              <button onClick={() => setPage("Ground")}>
                12–16. Atmospheric Re-entry &amp; Ground Exposure <span>↗</span>
              </button>
              <p>
                Evaluate component survival, Monte Carlo ground envelopes,
                polygon overlaps, and observation search-area updates on the
                3D Earth ellipsoid.
              </p>
              <p>
                Real launch and re-entry feeds remain uncoupled unless imported
                locally. Practice scenarios are strictly simulated.
              </p>
            </>
          )}
          {page === "Ground" && reentryEnabled && (
            <ReentryMenu
              bundle={reentryBundle}
              bundleOrigin={reentryBundleOrigin}
              bundleError={reentryBundleError}
              activeResult={reentryResult}
              obsUpdate={reentryObsUpdate}
              mode={reentryMode}
              setMode={setReentryMode}
              contourLevel={reentryContourLevel}
              setContourLevel={setReentryContourLevel}
              showExerciseSamples={showExerciseSamples}
              setShowExerciseSamples={setShowExerciseSamples}
              timelineIndex={timelineIndex}
              setTimelineIndex={setTimelineIndex}
              showResultsSheet={showReentrySheet}
              setShowResultsSheet={setShowReentrySheet}
              onSelectResult={(res, obs, flyTo) => {
                pin(null);
                setHover(null);
                setReentryResult(res);
                setReentryObsUpdate(obs);
                if (flyTo) {
                  home.current = false;
                  flyCameraToReentry(viewer.current, res);
                }
              }}
              onObsUpdate={(rep) => setReentryObsUpdate(rep)}
              onClearOverlay={clearReentry}
              closeMenu={() => setPage(null)}
            />
          )}
          {page === "Options" && (
            <GroupedOptionsMenu
              masterBundle={masterBundle}
              catalogCount={catalog?.rows.length ?? 0}
              categoryActiveCount={selected.size}
              alarmCount={alarmCount}
              fullscreen={full}
              navigate={(p) => setPage(p)}
              openDialog={openDialog}
              openLab={openLab}
              toggleFullscreen={async () => {
                try {
                  if (full) await document.exitFullscreen();
                  else await document.documentElement.requestFullscreen();
                  setPage(null);
                } catch {
                  setFullscreenError(true);
                }
              }}
              resetEarth={reset}
              closeMenu={() => setPage(null)}
              runHackathonDemo={runHackathonDemo}
              openAI={() => setAiOpen(true)}
              openCameraDiag={() => setShowCameraDiag(true)}
            />
          )}
          {page === "Options" && fullscreenError && (
            <small role="status">Use your browser’s full-screen control.</small>
          )}
          {page === "Global screening" && (
            <GlobalScreeningPanel
              catalogRows={catalog?.rows ?? []}
              report={screeningReport}
              setReport={setScreeningReport}
              onFocusNorad={(nid) => {
                focusNoradId(nid);
                setPage(null);
              }}
            />
          )}
          {page === "Uncertainty" && (
            <UncertaintyPanel
              sampleBundle={masterBundle}
              summary={uncertaintySummary}
              setSummary={setUncertaintySummary}
              activeSatName={activeSatCoords?.name ?? "ISS (ZARYA)"}
              activeSatXyz={activeSatCoords?.xyz ?? null}
              onShow3DEllipsoid={(vis) => {
                setUncertaintyVis(vis);
                if (vis && viewer.current && !viewer.current.isDestroyed()) {
                  home.current = false;
                  const pt = C.Cartesian3.fromElements(
                    vis.xyzMeters[0],
                    vis.xyzMeters[1],
                    vis.xyzMeters[2],
                  );
                  viewer.current.camera.flyToBoundingSphere(
                    new C.BoundingSphere(pt, 1),
                    {
                      duration: matchMedia("(prefers-reduced-motion:reduce)").matches ? 0 : 0.7,
                      offset: new C.HeadingPitchRange(0, -1.48, 3200000),
                    },
                  );
                }
              }}
            />
          )}
          {page === "Ocean marks" && (
            <OceanMarksPanel
              bundle={masterBundle}
              showPointNemo={showPointNemo}
              setShowPointNemo={setShowPointNemo}
              showArchive2023Rigs={showArchive2023Rigs}
              setShowArchive2023Rigs={setShowArchive2023Rigs}
              onFlyToDeg={flyToDeg}
            />
          )}
          {page === "Launch monitor" && (
            <FlightLaunchPanel
              bundle={masterBundle}
              onVisualizeCorridor={(v, scrub) => {
                setIridiumReplay(null);
                setErs2Replay(null);
                setLaunchCorridor(v);
                if (scrub !== undefined) setHistoryScrub(scrub);
                if (v) flyToDeg(16.5, 85.0, 2_900_000);
              }}
              onFocusNorad={(nid) => {
                focusNoradId(nid);
                setPage(null);
              }}
            />
          )}
          {page === "Historical events" && (
            <HistoryEventsPanel
              bundle={masterBundle}
              scrub={historyScrub}
              setScrub={setHistoryScrub}
              activeMode={iridiumReplay ? "iridium" : ers2Replay ? "ers2" : null}
              onSelectIridium={(rep) => {
                setErs2Replay(null);
                setLaunchCorridor(null);
                setIridiumReplay(rep);
                flyToDeg(72.51, 97.88, 3_600_000);
              }}
              onSelectErs2={(rep) => {
                setIridiumReplay(null);
                setLaunchCorridor(null);
                setErs2Replay(rep);
                flyToDeg(36.1, -154.5, 4_200_000);
              }}
              onClearAll={() => {
                setIridiumReplay(null);
                setErs2Replay(null);
              }}
            />
          )}
          {page === "Hackathon demos" && (
            <HackathonDemosPanel
              bundle={masterBundle}
              onRunDemo={(id) => void runHackathonDemo(id)}
            />
          )}
          {page === "Reports & analytics" && (
            <ReportsHubPanel
              masterBundle={masterBundle}
              screeningReport={screeningReport}
              uncertaintySummary={uncertaintySummary}
              activeSatName={activeSatCoords?.name ?? null}
            />
          )}
          {page === "Categories" && (
            <CategoryMenu
              counts={counts}
              selected={selected}
              change={changeGroups}
              close={() => setPage(null)}
            />
          )}
          {page === "Find a satellite" && (
            <>
              <input
                autoFocus
                type="search"
                value={query}
                aria-label="Satellite name or NORAD ID"
                placeholder="Name or NORAD ID"
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && matches.length) focus(matches[0]);
                }}
              />
              {filtered && (
                <div className="group-tools">
                  <button onClick={() => setPage("Categories")}>
                    {single ? palette[single][0] : selected.size + " groups"} ·{" "}
                    {visible.toLocaleString("en-US")}
                  </button>
                  <button onClick={() => setSelected(new Set(groups))}>
                    Search all
                  </button>
                </div>
              )}
              {(query || filtered
                ? matches
                : [25544, 20580, 42063]
                    .map(
                      (id) =>
                        catalog?.rows.findIndex(
                          (s) => Number(s.NORAD_CAT_ID) === id,
                        ) ?? -1,
                    )
                    .filter((i) => i >= 0)
              ).map((i) => (
                <button key={i} className="group-hit" onClick={() => focus(i)}>
                  <KeyDot group={ids[i]} />
                  <div className="hit-text">
                    {catalog?.rows[i].OBJECT_NAME}
                    <small>{palette[ids[i]][0]}</small>
                  </div>
                  <span>{catalog?.rows[i].NORAD_CAT_ID}</span>
                </button>
              ))}
              {query && !matches.length && (
                <p>
                  {catalog ? "No matching satellite" : "Loading catalogue…"}
                </p>
              )}
            </>
          )}
          {page === "Encounter lab" && (
            <>
              <button onClick={() => openLab("replay-1-harmless-crossing")}>
                Harmless crossing
              </button>
              <button onClick={() => openLab("replay-2-critical-conjunction")}>
                Critical conjunction
              </button>
              <button onClick={() => openLab("replay-3-degraded-tracking")}>
                Degraded tracking
              </button>
              <button onClick={() => openLab("public-tle-catalog")}>
                Public catalogue replay
              </button>
              <button onClick={() => openLab("public-tle-catalog", true)}>
                2D Canvas fallback replay
              </button>
              <p>
                Compare approaches, playback charts and simulated manoeuvres in
                the lab.
              </p>
            </>
          )}
          {page === "Display" && (
            <>
              <label>
                Marker size · {size.toFixed(1)} px
                <input
                  type="range"
                  min="1"
                  max="6"
                  step=".1"
                  value={size}
                  onChange={(e) => setSize(+e.target.value)}
                />
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={paths}
                  onChange={() => setPaths((v) => !v)}
                />{" "}
                Show 30-minute trajectory
              </label>
              <PerformancePresetControl
                preset={perfPreset}
                setPreset={setPerfPreset}
                showHeatmap={showReentryHeatmap}
                setShowHeatmap={setShowReentryHeatmap}
              />
              <button onClick={reset}>Show whole Earth</button>
            </>
          )}
          {page === "Sources" && (
            <>
              <p>
                CelesTrak active catalogue ·{" "}
                {live?.rows.length.toLocaleString()} records
                <br />
                Fetched <FeedStamp stamp={catalog?.captured} />
              </p>
              <p>
                SGP4 positions predicted for{" "}
                <FeedStamp
                  stamp={frame ? new Date(frame.time).toISOString() : undefined}
                />
                . Accuracy can decline as elements age.
              </p>
              <p>
                Mission categories adapted from Jonathan McDowell’s{" "}
                <a
                  href="https://planet4589.org/space/gcat/"
                  target="_blank"
                  rel="noreferrer"
                >
                  GCAT
                </a>{" "}
                (CC BY). Descriptions summarise the role of each mission class.
              </p>
              <p>
                Non-operational sample ·{" "}
                {(catalog?.rows.length ?? 0) - (live?.rows.length ?? 0)}{" "}
                additional payloads. CelesTrak SATCAT status “−” checked 12 Dec
                2026. Fixed orbit data from 11 Dec 2026. Predictions become less
                reliable over time.
              </p>
              <p>
                Colours show a single primary group. Named agriculture and
                mapping missions take priority over GCAT defence class D, then
                the primary mission code. Some satellites have multiple uses.
                Unknown or uncertain missions stay unclassified.
              </p>
              <p>Blue Marble · NASA Earth Observatory. Globe · CesiumJS.</p>
              <p>
                Boundaries and labels · Natural Earth. India districts ·
                LGD/Bharatmaps, DataMeet (2023 release). Search ·{" "}
                <a
                  href="https://www.geonames.org/"
                  target="_blank"
                  rel="noreferrer"
                >
                  GeoNames
                </a>{" "}
                (CC BY 4.0). Street tiles ·{" "}
                <a
                  href="https://www.openstreetmap.org/copyright"
                  target="_blank"
                  rel="noreferrer"
                >
                  © OpenStreetMap contributors
                </a>
                .
              </p>
              <button onClick={() => openDialog("attribution")}>
                Methods &amp; credits
              </button>
            </>
          )}
          {page === "Alerts" && (
            <>
              {filter !== null && (
                <button onClick={() => alerts()}>
                  Show all alerts{" "}
                  <span>{filter ? "NORAD " + filter : "Demo"}</span>
                </button>
              )}
              <h3>Spacecraft health</h3>
              <p>
                {connected
                  ? "Operator feed connected"
                  : "Operator telemetry unavailable"}
              </p>
              <button
                onClick={() => {
                  setPage(null);
                  simulate("fault");
                }}
              >
                Test dashboard alert
              </button>
              <button
                onClick={() => {
                  setPage(null);
                  simulate("trend");
                }}
              >
                Test early warning
              </button>
              {cases
                .filter((c) => filter === null || c.r.norad_id === filter)
                .map((c) => (
                  <div key={c.key}>
                    <HealthReport
                      report={c.r}
                      forecast={c.kind === "forecast"}
                    />
                    {!ack.has(c.key) ? (
                      <button className="action" onClick={() => dismiss(c.key)}>
                        Acknowledge
                      </button>
                    ) : (
                      <button
                        className="action"
                        onClick={() => {
                          review(c.key);
                          setPage(null);
                        }}
                      >
                        Reopen analysis
                      </button>
                    )}
                  </div>
                ))}
              <h3>Published close approaches</h3>
              <p>
                {coverageEnded
                  ? "Snapshot expired. Updated screening data needed."
                  : events
                    ? related.length + " in the next 24 hours"
                    : "Loading screenings…"}
              </p>
              {ev && (
                <>
                  <select
                    aria-label="Choose encounter"
                    value={eventKey(ev)}
                    onChange={(e) =>
                      selectEvent(
                        related.find((v) => eventKey(v) === e.target.value) ??
                          null,
                      )
                    }
                  >
                    {related.map((e) => (
                      <option key={eventKey(e)} value={eventKey(e)}>
                        {e.utc.slice(11, 19)}Z · {e.nameA} / {e.nameB}
                      </option>
                    ))}
                  </select>
                  <article className="world-event">
                    <strong>
                      {ev.nameA} / {ev.nameB}
                    </strong>
                    <p>
                      Predicted separation {ev.km.toFixed(3)} km · relative
                      speed {ev.speed.toFixed(3)} km/s
                    </p>
                    <p>
                      <FeedStamp stamp={ev.utc} />
                      <br />
                      {intervalText((Date.parse(ev.utc) - current) / 1000)}{" "}
                      remaining
                    </p>
                    <ImpactEstimate key={eventKey(ev)} />
                  </article>
                  {[ev.a, ev.b].map((id) => {
                    const i =
                      catalog?.rows.findIndex(
                        (s) => Number(s.NORAD_CAT_ID) === id,
                      ) ?? -1;
                    return i >= 0 ? (
                      <button key={id} onClick={() => focus(i)}>
                        Inspect NORAD {id}
                      </button>
                    ) : null;
                  })}
                  {!ack.has(eventKey(ev)) && (
                    <button onClick={() => dismiss(eventKey(ev))}>
                      Acknowledge approach
                    </button>
                  )}
                </>
              )}
              <small>
                SOCRATES · ≤1 km separation, ≥1 km/s relative speed. Fetched{" "}
                <FeedStamp stamp={events?.captured} />. The dashboard flags
                forecasts within 100 m in the next hour from feeds under 24 h
                old. These are review alerts, not confirmed impacts.
              </small>
            </>
          )}
        </aside>
      )}
      {alertsWinInv && (
        <SatelliteAlertsWindow
          investigation={alertsWinInv}
          hasWindowA={!cardHidden && pinned !== null && sat !== null}
          onInvestigateWithAI={(prompt) => queueAIPrompt(prompt)}
          onRunSimulation={() => openLab("replay-2-critical-conjunction")}
          onViewEncounter={() => openLab("replay-2-critical-conjunction")}
          onViewTrajectory={() => setPaths(true)}
          onAcknowledge={() => setAlertsWinInv(null)}
          onClose={() => setAlertsWinInv(null)}
        />
      )}
      <DebrisWatchAI
        controls={controls}
        alarm={alarm}
        open={aiOpen}
        setOpen={setAiOpen}
        selectedSatellite={
          !aiContextDismissed && pinned !== null && sat
            ? ({
                object_name: sat.OBJECT_NAME,
                norad_id: Number(sat.NORAD_CAT_ID),
                object_id: sat.OBJECT_ID,
                category: palette[ids[pinned]][0],
                mission_objective: missionSummary(sat, ids[pinned], roles[sat.OBJECT_ID] ?? pastRoles[sat.OBJECT_ID])[1],
                altitude_km:
                  frame && Number.isFinite(frame.xyz[pinned * 3])
                    ? C.Cartographic.fromCartesian(position(frame.xyz, pinned * 3)).height / 1000
                    : null,
                velocity_km_s:
                  frame && Number.isFinite(frame.speed[pinned]) ? frame.speed[pinned] : null,
                inclination_deg: Number(sat.INCLINATION),
                period_min: 1440 / Math.max(0.05, Number(sat.MEAN_MOTION)),
                eccentricity: Number(sat.ECCENTRICITY),
                epoch_utc: sat.EPOCH,
                data_source: "CelesTrak GP Public Catalogue",
                position_uncertainty_label: "Uncertainty unavailable (public GP/TLE)",
                velocity_uncertainty_label: "Uncertainty unavailable (public GP/TLE)",
                health_status: health,
              } satisfies AISelectedSatelliteContext)
            : null
        }
        onClearSelectedSatellite={() => setAiContextDismissed(true)}
        activeAlert={top?.health && !demoNotice ? {
          health_alert_id:top.health.r.incident_id || top.key,
          norad_id:top.health.r.norad_id, satellite_name:"NORAD "+top.health.r.norad_id,
          source:top.health.r.source, issue:top.health.r.issue, observation_utc:top.health.r.observed,
          expires_utc:top.health.r.expires, operator_cause:top.health.r.cause,
          parameter_name:trigger?.name, measured_value:trigger?.value,
          unit:trigger?.unit, permitted_max:trigger?.upper,
          permitted_min:trigger?.lower, is_test_simulated:false,
          damage_status:top.health.r.damage_status ?? "unknown"
        } : null}
        activeScanSummary={
          screeningReport
            ? {
                valid_screened_objects: screeningReport.valid_screened_objects,
                candidate_encounters_count: screeningReport.candidate_encounters_count,
                threshold_km: screeningReport.threshold_km,
                start_utc: screeningReport.start_utc ?? screeningReport.screened_at_utc,
                snapshot_id: screeningReport.snapshot_id,
              }
            : null
        }
        externalPromptQueue={aiPromptQueue}
        catalogRows={catalog?.rows ?? []}
        onExecuteCommand={executeAICommand}
      />
      {showCameraDiag && <CameraDiagnosticsModal onClose={() => setShowCameraDiag(false)} />}
    </main>
  );
}
