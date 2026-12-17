import { useEffect, useMemo, useRef, useState } from "react";
import * as Cesium from "cesium";
import "cesium/Build/Cesium/Widgets/widgets.css";
import { interpolateVec3 } from "../engine/math";
import type {
  ConjunctionAlert,
  ManeuverOption,
  ObjectType,
  QualityPreset,
  ScenarioSimulationResult,
  WorkerFrameSnapshot,
} from "../types/api";

export type ViewMode = "globe" | "encounter";

export interface CameraCommand {
  type: "whole-earth" | "fly-satellite" | "encounter" | "previous";
  objectId?: string;
  seq: number;
}

interface SavedCameraPose {
  position: Cesium.Cartesian3;
  direction: Cesium.Cartesian3;
  up: Cesium.Cartesian3;
}

interface GlobeViewProps {
  scenario: ScenarioSimulationResult;
  workerFrame: WorkerFrameSnapshot | null;
  selectedObjectId: string | null;
  selectedOrbitRing: Array<[number, number, number]>;
  selectedAlert: ConjunctionAlert | null;
  selectedOption: ManeuverOption | null;
  clockOffsetS: number;
  viewMode: ViewMode;
  qualityPreset: QualityPreset;
  showAllCatalog: boolean;
  reducedMotion: boolean;
  isCompactLayout: boolean;
  cameraCommand: CameraCommand | null;
  onCameraHistoryChange: (canGoBack: boolean) => void;
  onHoverObject: (objectId: string | null, clientX: number, clientY: number) => void;
  onSelectObject: (objectId: string | null) => void;
  onWebGLError?: () => void;
}

const MARKER_DATA_URIS: Record<ObjectType, string> = {
  CIVILIAN_SATELLITE:
    "data:image/svg+xml;utf8," +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36" viewBox="0 0 36 36"><rect x="3" y="13" width="9" height="10" rx="1.5" fill="#06b6d4" stroke="#041524" stroke-width="1.8"/><rect x="24" y="13" width="9" height="10" rx="1.5" fill="#06b6d4" stroke="#041524" stroke-width="1.8"/><circle cx="18" cy="18" r="6.5" fill="#22d3ee" stroke="#041524" stroke-width="2"/></svg>`
    ),
  PAYLOAD:
    "data:image/svg+xml;utf8," +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 28 28"><circle cx="14" cy="14" r="6.5" fill="#38bdf8" stroke="#04101f" stroke-width="2.4"/><circle cx="14" cy="14" r="2.2" fill="#f8fafc"/></svg>`
    ),
  DEBRIS:
    "data:image/svg+xml;utf8," +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 28 28"><polygon points="14,3 25,14 14,25 3,14" fill="#f59e0b" stroke="#180a02" stroke-width="2.2"/></svg>`
    ),
  "ROCKET BODY":
    "data:image/svg+xml;utf8," +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 26 26"><rect x="6" y="6" width="14" height="14" rx="2.5" fill="#e879f9" stroke="#180520" stroke-width="2.2"/></svg>`
    ),
};

function createSampledProperty(
  baseIso: string,
  points: Array<{ t_offset_s: number; ecef_km: [number, number, number] }>
): Cesium.SampledPositionProperty {
  const prop = new Cesium.SampledPositionProperty(Cesium.ReferenceFrame.FIXED);
  prop.setInterpolationOptions({
    interpolationDegree: 3,
    interpolationAlgorithm: Cesium.LagrangePolynomialApproximation,
  });
  const baseJd = Cesium.JulianDate.fromIso8601(baseIso);
  for (const pt of points) {
    const t = Cesium.JulianDate.addSeconds(baseJd, pt.t_offset_s, new Cesium.JulianDate());
    prop.addSample(
      t,
      new Cesium.Cartesian3(pt.ecef_km[0] * 1000, pt.ecef_km[1] * 1000, pt.ecef_km[2] * 1000)
    );
  }
  return prop;
}

export function GlobeView({
  scenario,
  workerFrame,
  selectedObjectId,
  selectedOrbitRing,
  selectedAlert,
  selectedOption,
  clockOffsetS,
  viewMode,
  qualityPreset,
  showAllCatalog,
  reducedMotion,
  isCompactLayout,
  cameraCommand,
  onCameraHistoryChange,
  onHoverObject,
  onSelectObject,
  onWebGLError,
}: GlobeViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const creditRef = useRef<HTMLDivElement | null>(null);
  const viewerRef = useRef<Cesium.Viewer | null>(null);
  const entityMapRef = useRef<Map<string, Cesium.Entity>>(new Map());
  const selectedRingRef = useRef<Cesium.Entity | null>(null);
  const maneuverEntityRef = useRef<Cesium.Entity | null>(null);
  const compareEntitiesRef = useRef<Cesium.Entity[]>([]);
  const encounterEntitiesRef = useRef<Cesium.Entity[]>([]);
  const cameraHistoryRef = useRef<SavedCameraPose[]>([]);
  const lastHoveredIdRef = useRef<string | null>(null);

  const onHoverRef = useRef(onHoverObject);
  onHoverRef.current = onHoverObject;
  const onSelectRef = useRef(onSelectObject);
  onSelectRef.current = onSelectObject;
  const onHistChangeRef = useRef(onCameraHistoryChange);
  onHistChangeRef.current = onCameraHistoryChange;

  const [viewerReady, setViewerReady] = useState(false);

  const pushCameraPose = (viewer: Cesium.Viewer) => {
    cameraHistoryRef.current.push({
      position: viewer.camera.positionWC.clone(),
      direction: viewer.camera.directionWC.clone(),
      up: viewer.camera.upWC.clone(),
    });
    if (cameraHistoryRef.current.length > 12) {
      cameraHistoryRef.current.shift();
    }
    onHistChangeRef.current(true);
  };

  // Initialize persistent CesiumJS Viewer ONCE
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let viewer: Cesium.Viewer;
    try {
      viewer = new Cesium.Viewer(el, {
        animation: false,
        timeline: false,
        baseLayerPicker: false,
        geocoder: false,
        homeButton: false,
        infoBox: false,
        sceneModePicker: false,
        selectionIndicator: false,
        navigationHelpButton: false,
        fullscreenButton: false,
        baseLayer: false,
        creditContainer: creditRef.current ?? undefined,
        requestRenderMode: true,
        maximumRenderTimeChange: Infinity,
        contextOptions: {
          webgl: {
            alpha: false,
            antialias: qualityPreset !== "fast" && qualityPreset !== "low-graphics",
            powerPreference: "high-performance",
          },
        },
      });
    } catch {
      onWebGLError?.();
      return;
    }

    Cesium.TileMapServiceImageryProvider.fromUrl("/cesium/Assets/Textures/NaturalEarthII", {
      fileExtension: "jpg",
      maximumLevel: 2,
    })
      .then((provider) => {
        if (!viewer.isDestroyed()) {
          viewer.imageryLayers.addImageryProvider(provider);
          viewer.scene.requestRender();
        }
      })
      .catch(() => {
        // Solid Earth color remains readable offline if tiles absent
      });

    viewer.scene.globe.baseColor = Cesium.Color.fromCssColorString("#0b1d33");
    viewer.scene.globe.enableLighting = true;
    viewer.scene.globe.showGroundAtmosphere = true;
    if (viewer.scene.skyAtmosphere) {
      viewer.scene.skyAtmosphere.show = true;
    }
    if (viewer.scene.sun) {
      viewer.scene.sun.show = true;
    }
    if (viewer.scene.moon) {
      viewer.scene.moon.show = false;
    }
    viewer.scene.highDynamicRange = false;
    viewer.scene.backgroundColor = Cesium.Color.fromCssColorString("#040812");

    // Pick markers cleanly on click (or dismiss when tapping empty space)
    const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    handler.setInputAction((movement: Cesium.ScreenSpaceEventHandler.PositionedEvent) => {
      const picked = viewer.scene.pick(movement.position);
      if (Cesium.defined(picked) && picked.id instanceof Cesium.Entity) {
        const oid = picked.id.id;
        if (typeof oid === "string" && !oid.startsWith("__")) {
          onSelectRef.current(oid);
          return;
        }
      }
      onSelectRef.current(null);
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

    // Throttled pointer hover for non-flickering desktop hovercard
    let hoverRaf = 0;
    let pendingHover: Cesium.Cartesian2 | null = null;
    handler.setInputAction((movement: Cesium.ScreenSpaceEventHandler.MotionEvent) => {
      pendingHover = movement.endPosition.clone();
      if (hoverRaf) return;
      hoverRaf = requestAnimationFrame(() => {
        hoverRaf = 0;
        const pos = pendingHover;
        if (!pos || viewer.isDestroyed()) return;
        const rect = viewer.scene.canvas.getBoundingClientRect();
        const picked = viewer.scene.pick(pos);
        let oid: string | null = null;
        if (Cesium.defined(picked) && picked.id instanceof Cesium.Entity) {
          const candidate = picked.id.id;
          if (typeof candidate === "string" && !candidate.startsWith("__")) {
            oid = candidate;
          }
        }
        if (oid !== lastHoveredIdRef.current || oid !== null) {
          lastHoveredIdRef.current = oid;
          onHoverRef.current(oid, rect.left + pos.x, rect.top + pos.y);
        }
      });
    }, Cesium.ScreenSpaceEventType.MOUSE_MOVE);

    viewerRef.current = viewer;
    setViewerReady(true);

    return () => {
      if (hoverRaf) cancelAnimationFrame(hoverRaf);
      handler.destroy();
      viewerRef.current = null;
      entityMapRef.current.clear();
      encounterEntitiesRef.current = [];
      if (!viewer.isDestroyed()) {
        viewer.destroy();
      }
    };
  }, []);

  // Apply quality & low-graphics presets dynamically without rebuilding Cesium Viewer
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;
    if (qualityPreset === "low-graphics") {
      viewer.resolutionScale = 0.75;
      viewer.scene.postProcessStages.fxaa.enabled = false;
      viewer.scene.globe.maximumScreenSpaceError = 4;
      viewer.scene.globe.showGroundAtmosphere = false;
      if (viewer.scene.skyAtmosphere) viewer.scene.skyAtmosphere.show = false;
    } else if (qualityPreset === "fast") {
      viewer.resolutionScale = 0.78;
      viewer.scene.postProcessStages.fxaa.enabled = false;
      viewer.scene.globe.maximumScreenSpaceError = 3.5;
      viewer.scene.globe.showGroundAtmosphere = true;
      if (viewer.scene.skyAtmosphere) viewer.scene.skyAtmosphere.show = true;
    } else if (qualityPreset === "balanced") {
      viewer.resolutionScale = 1.0;
      viewer.scene.postProcessStages.fxaa.enabled = true;
      viewer.scene.globe.maximumScreenSpaceError = 2;
      viewer.scene.globe.showGroundAtmosphere = true;
      if (viewer.scene.skyAtmosphere) viewer.scene.skyAtmosphere.show = true;
    } else {
      viewer.resolutionScale = Math.min(window.devicePixelRatio || 1, 2);
      viewer.scene.postProcessStages.fxaa.enabled = true;
      viewer.scene.globe.maximumScreenSpaceError = 1.5;
      viewer.scene.globe.showGroundAtmosphere = true;
      if (viewer.scene.skyAtmosphere) viewer.scene.skyAtmosphere.show = true;
    }
    viewer.scene.requestRender();
  }, [qualityPreset, viewerReady]);

  const highlightedPairIds = useMemo(() => {
    const s = new Set<string>();
    if (selectedAlert) {
      s.add(selectedAlert.primary_id);
      s.add(selectedAlert.secondary_id);
    } else {
      s.add(scenario.primary_object_id);
    }
    if (selectedObjectId) s.add(selectedObjectId);
    return s;
  }, [scenario.primary_object_id, selectedAlert, selectedObjectId]);

  // Render ALL valid catalog objects as lightweight pickable markers; orbit trails only for selected / encounter pair
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;

    viewer.trackedEntity = undefined;
    viewer.entities.removeAll();
    entityMapRef.current.clear();
    selectedRingRef.current = null;
    maneuverEntityRef.current = null;
    compareEntitiesRef.current = [];
    encounterEntitiesRef.current = [];

    for (const obj of scenario.objects) {
      const pts = scenario.trajectories[obj.object_id];
      const livePt = workerFrame?.states[obj.object_id];
      if ((!pts || pts.length === 0) && !livePt) continue;

      const isPrimary = obj.object_id === (selectedAlert?.primary_id ?? scenario.primary_object_id);
      const isSecondary = selectedAlert?.secondary_id === obj.object_id;
      const isSelected = selectedObjectId === obj.object_id;
      const isFocused = isPrimary || isSecondary || isSelected;

      const prop =
        pts && pts.length > 0
          ? createSampledProperty(scenario.window_start_utc, pts)
          : new Cesium.ConstantPositionProperty(
              new Cesium.Cartesian3(
                (livePt?.ecefKm[0] ?? 6900) * 1000,
                (livePt?.ecefKm[1] ?? 0) * 1000,
                (livePt?.ecefKm[2] ?? 0) * 1000
              ),
              Cesium.ReferenceFrame.FIXED
            );

      const lineColor = isSelected
        ? Cesium.Color.fromCssColorString("#38bdf8").withAlpha(0.95)
        : isPrimary
          ? Cesium.Color.fromCssColorString("#22d3ee").withAlpha(0.90)
          : isSecondary
            ? Cesium.Color.fromCssColorString("#f59e0b").withAlpha(0.92)
            : obj.object_type === "DEBRIS"
              ? Cesium.Color.fromCssColorString("#fb923c").withAlpha(0.25)
              : Cesium.Color.fromCssColorString("#60a5fa").withAlpha(0.22);

      const showPairTrail =
        (isPrimary || isSecondary) && (viewMode === "encounter" || showAllCatalog || scenario.is_fictional);
      const showTrail = showPairTrail || showAllCatalog;
      const orbitSlice = pts ? pts.slice(0, Math.min(pts.length, 95)) : [];
      const orbitCartesians = orbitSlice.map(
        (pt) => new Cesium.Cartesian3(pt.ecef_km[0] * 1000, pt.ecef_km[1] * 1000, pt.ecef_km[2] * 1000)
      );

      const entity = viewer.entities.add({
        id: obj.object_id,
        name: obj.name,
        position: prop,
        billboard: {
          image: MARKER_DATA_URIS[obj.object_type] ?? MARKER_DATA_URIS.PAYLOAD,
          scale: isSelected ? 1.15 : isPrimary || isSecondary ? 0.98 : 0.68,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: isFocused
          ? {
              text: obj.norad_id ? `${obj.name} (${obj.norad_id})` : obj.name,
              font: "600 12px Inter, system-ui, sans-serif",
              style: Cesium.LabelStyle.FILL_AND_OUTLINE,
              fillColor: isSelected || isPrimary
                ? Cesium.Color.fromCssColorString("#e0f2fe")
                : Cesium.Color.fromCssColorString("#fde68a"),
              outlineColor: Cesium.Color.fromCssColorString("#040812"),
              outlineWidth: 3,
              pixelOffset: new Cesium.Cartesian2(0, -22),
              showBackground: true,
              backgroundColor: Cesium.Color.fromCssColorString("#09101d").withAlpha(0.84),
              backgroundPadding: new Cesium.Cartesian2(6, 3),
              disableDepthTestDistance: Number.POSITIVE_INFINITY,
            }
          : undefined,
        polyline:
          showTrail && orbitCartesians.length >= 2
            ? {
                positions: orbitCartesians,
                width: isSelected || isPrimary || isSecondary ? 2.4 : 1.0,
                material: lineColor,
              }
            : undefined,
      });

      entityMapRef.current.set(obj.object_id, entity);
    }

    viewer.scene.requestRender();
  }, [scenario, showAllCatalog, highlightedPairIds, viewMode, viewerReady]);

  // Draw detailed Web-Worker-computed orbit ring for currently searched/selected satellite
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;

    if (selectedRingRef.current) {
      viewer.entities.remove(selectedRingRef.current);
      selectedRingRef.current = null;
    }

    if (selectedObjectId && selectedOrbitRing.length >= 2) {
      const carts = selectedOrbitRing.map(
        (pt) => new Cesium.Cartesian3(pt[0] * 1000, pt[1] * 1000, pt[2] * 1000)
      );
      selectedRingRef.current = viewer.entities.add({
        id: "__selected_orbit_ring__",
        polyline: {
          positions: carts,
          width: 2.6,
          material: Cesium.Color.fromCssColorString("#38bdf8").withAlpha(0.95),
        },
      });
    }
    viewer.scene.requestRender();
  }, [selectedObjectId, selectedOrbitRing, viewerReady]);

  // Highlight selected avoidance maneuver AND simultaneously display comparison trajectories
  // (Yellow = Original Baseline, Green = Accepted/Recommended, Red = Rejected/High-Risk, Cyan = Comparison)
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;

    if (maneuverEntityRef.current) {
      viewer.entities.remove(maneuverEntityRef.current);
      maneuverEntityRef.current = null;
    }
    for (const ent of compareEntitiesRef.current) {
      viewer.entities.remove(ent);
    }
    compareEntitiesRef.current = [];

    const activeAvoidance =
      (selectedAlert && scenario.avoidance_by_alert?.[selectedAlert.alert_id]) || scenario.avoidance;
    const allOpts = activeAvoidance?.options ?? [];

    const roleHex = (opt: ManeuverOption): string => {
      if (opt.trajectory_color_role === "yellow" || opt.is_baseline) return "#fbbf24";
      if (opt.trajectory_color_role === "green" || opt.status === "RECOMMENDED") return "#10b981";
      if (opt.trajectory_color_role === "red" || opt.status === "REJECTED") return "#f43f5e";
      return "#38bdf8";
    };

    for (const opt of allOpts) {
      if (selectedOption && opt.option_id === selectedOption.option_id && !opt.is_baseline) continue;
      if (!opt.post_trajectory_points || opt.post_trajectory_points.length < 2) continue;
      const slice = opt.post_trajectory_points.slice(0, Math.min(opt.post_trajectory_points.length, 130));
      const carts = slice.map(
        (pt) => new Cesium.Cartesian3(pt.ecef_km[0] * 1000, pt.ecef_km[1] * 1000, pt.ecef_km[2] * 1000)
      );
      const col = Cesium.Color.fromCssColorString(roleHex(opt)).withAlpha(opt.is_baseline ? 0.85 : 0.62);
      const ent = viewer.entities.add({
        id: `__compare_traj_${opt.option_id}__`,
        name: `${opt.label} Comparison`,
        polyline: {
          positions: carts,
          width: opt.is_baseline ? 2.2 : 1.7,
          material: opt.is_baseline
            ? col
            : new Cesium.PolylineDashMaterialProperty({ color: col, dashLength: 10 }),
        },
      });
      compareEntitiesRef.current.push(ent);
    }

    if (selectedOption && !selectedOption.is_baseline && selectedOption.post_trajectory_points.length > 0) {
      const mProp = createSampledProperty(
        scenario.window_start_utc,
        selectedOption.post_trajectory_points
      );
      const slice = selectedOption.post_trajectory_points.slice(
        0,
        Math.min(selectedOption.post_trajectory_points.length, 130)
      );
      const mCart = slice.map(
        (pt) => new Cesium.Cartesian3(pt.ecef_km[0] * 1000, pt.ecef_km[1] * 1000, pt.ecef_km[2] * 1000)
      );
      const color = Cesium.Color.fromCssColorString(roleHex(selectedOption));

      maneuverEntityRef.current = viewer.entities.add({
        id: "__maneuver_preview__",
        name: `${selectedOption.label} (Simulated)`,
        position: mProp,
        billboard: {
          image: MARKER_DATA_URIS.CIVILIAN_SATELLITE,
          color: color.withAlpha(0.95),
          scale: 0.92,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: {
          text: `${selectedOption.label.split("·")[0].trim()} (Sim)`,
          font: "600 11px Inter, system-ui, sans-serif",
          fillColor: color,
          outlineColor: Cesium.Color.fromCssColorString("#09101d"),
          outlineWidth: 3,
          pixelOffset: new Cesium.Cartesian2(0, 20),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        polyline: {
          positions: mCart,
          width: 3.0,
          material: new Cesium.PolylineDashMaterialProperty({
            color,
            dashLength: 14,
          }),
        },
      });
    }

    viewer.scene.requestRender();
  }, [scenario.window_start_utc, scenario.avoidance, scenario.avoidance_by_alert, selectedAlert, selectedOption, viewerReady]);

  // Encounter overlays + synchronized UTC clock update
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;

    const baseJd = Cesium.JulianDate.fromIso8601(scenario.window_start_utc);
    viewer.clock.currentTime = Cesium.JulianDate.addSeconds(
      baseJd,
      clockOffsetS,
      new Cesium.JulianDate()
    );

    for (const ent of encounterEntitiesRef.current) {
      viewer.entities.remove(ent);
    }
    encounterEntitiesRef.current = [];

    if (selectedAlert) {
      const primPts = scenario.trajectories[selectedAlert.primary_id];
      const secPts = scenario.trajectories[selectedAlert.secondary_id];
      if (primPts && secPts) {
        const pKm = interpolateVec3(primPts, clockOffsetS, "ecef_km");
        const sKm = interpolateVec3(secPts, clockOffsetS, "ecef_km");
        const pCart = new Cesium.Cartesian3(pKm[0] * 1000, pKm[1] * 1000, pKm[2] * 1000);
        const sCart = new Cesium.Cartesian3(sKm[0] * 1000, sKm[1] * 1000, sKm[2] * 1000);
        const distKm = Math.hypot(sKm[0] - pKm[0], sKm[1] - pKm[1], sKm[2] - pKm[2]);

        const sepLine = viewer.entities.add({
          id: "__sep_line__",
          polyline: {
            positions: [pCart, sCart],
            width: viewMode === "encounter" ? 2.5 : 1.4,
            material: new Cesium.PolylineDashMaterialProperty({
              color: Cesium.Color.fromCssColorString("#fbbf24"),
              dashLength: 10,
            }),
          },
        });
        encounterEntitiesRef.current.push(sepLine);

        if (viewMode === "encounter") {
          const midCart = new Cesium.Cartesian3(
            (pCart.x + sCart.x) * 0.5,
            (pCart.y + sCart.y) * 0.5,
            (pCart.z + sCart.z) * 0.5
          );
          const sepLabel = viewer.entities.add({
            id: "__sep_label__",
            position: midCart,
            label: {
              text: `Δr = ${distKm.toFixed(3)} km`,
              font: "600 12px 'JetBrains Mono', monospace",
              fillColor: Cesium.Color.fromCssColorString("#fde68a"),
              outlineColor: Cesium.Color.fromCssColorString("#09101d"),
              outlineWidth: 3,
              showBackground: true,
              backgroundColor: Cesium.Color.fromCssColorString("#09101d").withAlpha(0.84),
              disableDepthTestDistance: Number.POSITIVE_INFINITY,
            },
          });
          encounterEntitiesRef.current.push(sepLabel);

          const sigRtn = selectedAlert.uncertainty?.sigma_rtn_km;
          if (sigRtn) {
            const radiiM = new Cesium.Cartesian3(
              Math.max(80, sigRtn[0] * 3 * 1000),
              Math.max(80, sigRtn[1] * 3 * 1000),
              Math.max(80, sigRtn[2] * 3 * 1000)
            );
            const orientation = Cesium.Transforms.headingPitchRollQuaternion(
              sCart,
              new Cesium.HeadingPitchRoll(0, 0, 0)
            );
            const ellip = viewer.entities.add({
              id: "__uncertainty_ellipsoid__",
              position: sCart,
              orientation,
              ellipsoid: {
                radii: radiiM,
                material: Cesium.Color.fromCssColorString("#f59e0b").withAlpha(0.18),
                outline: true,
                outlineColor: Cesium.Color.fromCssColorString("#fcd34d").withAlpha(0.75),
                slicePartitions: 16,
                stackPartitions: 16,
              },
            });
            encounterEntitiesRef.current.push(ellip);
          }
        }
      }
    }

    viewer.scene.requestRender();
  }, [clockOffsetS, scenario.window_start_utc, scenario.trajectories, selectedAlert, viewMode, viewerReady]);

  // Execute explicit camera commands: Whole Earth, Fly to Satellite, Encounter Close-Up, Previous View
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed() || !cameraCommand) return;

    const duration = reducedMotion ? 0 : 0.75;

    if (cameraCommand.type === "previous") {
      const prev = cameraHistoryRef.current.pop();
      onHistChangeRef.current(cameraHistoryRef.current.length > 0);
      if (prev) {
        viewer.trackedEntity = undefined;
        viewer.camera.flyTo({
          destination: prev.position,
          orientation: { direction: prev.direction, up: prev.up },
          duration: reducedMotion ? 0 : 0.65,
        });
      }
      return;
    }

    if (cameraCommand.type === "whole-earth") {
      viewer.trackedEntity = undefined;
      const dest = new Cesium.Cartesian3(13_500_000, -16_500_000, 9_500_000);
      viewer.camera.flyTo({
        destination: dest,
        orientation: {
          direction: Cesium.Cartesian3.negate(
            Cesium.Cartesian3.normalize(dest, new Cesium.Cartesian3()),
            new Cesium.Cartesian3()
          ),
          up: Cesium.Cartesian3.UNIT_Z,
        },
        duration,
      });
      return;
    }

    if (cameraCommand.type === "fly-satellite" && cameraCommand.objectId) {
      pushCameraPose(viewer);
      viewer.trackedEntity = undefined;
      const oid = cameraCommand.objectId;
      const livePt = workerFrame?.states[oid]?.ecefKm;
      const pts = scenario.trajectories[oid];
      const pt = livePt ?? (pts ? interpolateVec3(pts, clockOffsetS, "ecef_km") : [6900, 0, 0]);
      const mag = Math.hypot(pt[0], pt[1], pt[2]) || 6900;
      const target = new Cesium.Cartesian3(pt[0] * 1000, pt[1] * 1000, pt[2] * 1000);
      // Offset south/down slightly on mobile portrait so selected satellite stays visible above bottom sheet
      const zShift = isCompactLayout ? -650_000 : 0;
      const dest = new Cesium.Cartesian3(
        (pt[0] / mag) * (mag * 1000 + 4_800_000),
        (pt[1] / mag) * (mag * 1000 + 4_800_000),
        (pt[2] / mag) * (mag * 1000 + 4_800_000) + zShift
      );
      const dir = Cesium.Cartesian3.normalize(
        Cesium.Cartesian3.subtract(target, dest, new Cesium.Cartesian3()),
        new Cesium.Cartesian3()
      );
      viewer.camera.flyTo({
        destination: dest,
        orientation: { direction: dir, up: Cesium.Cartesian3.UNIT_Z },
        duration,
      });
      return;
    }

    if (cameraCommand.type === "encounter") {
      pushCameraPose(viewer);
      const primId = selectedAlert?.primary_id ?? scenario.primary_object_id;
      const primEntity = entityMapRef.current.get(primId);
      if (primEntity) {
        const rangeM = selectedAlert
          ? Math.max(4500, Math.min(85000, selectedAlert.min_separation_km * 4500 + 4000))
          : 14000;
        const pos = primEntity.position?.getValue(viewer.clock.currentTime);
        if (pos) {
          viewer.camera.lookAt(
            pos,
            new Cesium.HeadingPitchRange(0.75, isCompactLayout ? -0.65 : -0.45, rangeM)
          );
          viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
          viewer.trackedEntity = primEntity;
        }
      }
    }
  }, [cameraCommand, viewerReady]);

  return (
    <div className="viewport-canvas-wrap" aria-label="3D Orbital Simulation Globe">
      <div ref={containerRef} className="cesium-host" />
      <div ref={creditRef} className="visually-hidden" aria-hidden="true" />
      <div className="viewport-hud-top">
        <span className="hud-pill glass-chip">
          {viewMode === "globe"
            ? "Whole Earth · Earth-Fixed (ITRF)"
            : "Encounter Close-Up · Same UTC Clock"}
        </span>
        <span className="hud-pill glass-chip hud-muted">
          Markers enlarged for orbital legibility (not to scale)
        </span>
      </div>
      {viewMode === "encounter" && selectedAlert?.uncertainty?.sigma_rtn_km && (
        <div className="viewport-hud-legend glass-chip" role="note">
          <strong>3σ RTN Uncertainty Legend (1x actual km):</strong>{" "}
          R ±{(selectedAlert.uncertainty.sigma_rtn_km[0] * 3).toFixed(2)} km ·{" "}
          T ±{(selectedAlert.uncertainty.sigma_rtn_km[1] * 3).toFixed(2)} km ·{" "}
          N ±{(selectedAlert.uncertainty.sigma_rtn_km[2] * 3).toFixed(2)} km
        </div>
      )}
    </div>
  );
}
