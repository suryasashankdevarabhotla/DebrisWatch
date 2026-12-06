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
} from "../types/api";

export type ViewMode = "globe" | "encounter";

interface GlobeViewProps {
  scenario: ScenarioSimulationResult;
  selectedAlert: ConjunctionAlert | null;
  selectedOption: ManeuverOption | null;
  clockOffsetS: number;
  viewMode: ViewMode;
  qualityPreset: QualityPreset;
  showAllCatalog: boolean;
  reducedMotion: boolean;
  onSelectSecondary: (objectId: string) => void;
  onWebGLError?: () => void;
}

const MARKER_DATA_URIS: Record<ObjectType, string> = {
  CIVILIAN_SATELLITE:
    "data:image/svg+xml;utf8," +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36" viewBox="0 0 36 36"><rect x="3" y="13" width="9" height="10" rx="1.5" fill="#06b6d4" stroke="#082f49" stroke-width="1.5"/><rect x="24" y="13" width="9" height="10" rx="1.5" fill="#06b6d4" stroke="#082f49" stroke-width="1.5"/><circle cx="18" cy="18" r="6.5" fill="#22d3ee" stroke="#08121f" stroke-width="2"/></svg>`
    ),
  PAYLOAD:
    "data:image/svg+xml;utf8," +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 26 26"><circle cx="13" cy="13" r="6" fill="#60a5fa" stroke="#08121f" stroke-width="2"/></svg>`
    ),
  DEBRIS:
    "data:image/svg+xml;utf8," +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 28 28"><polygon points="14,3 25,14 14,25 3,14" fill="#f97316" stroke="#1c0d02" stroke-width="2"/></svg>`
    ),
  "ROCKET BODY":
    "data:image/svg+xml;utf8," +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 26 26"><rect x="6" y="6" width="14" height="14" rx="2" fill="#e879f9" stroke="#1e0624" stroke-width="2"/></svg>`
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
  selectedAlert,
  selectedOption,
  clockOffsetS,
  viewMode,
  qualityPreset,
  showAllCatalog,
  reducedMotion,
  onSelectSecondary,
  onWebGLError,
}: GlobeViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const creditRef = useRef<HTMLDivElement | null>(null);
  const viewerRef = useRef<Cesium.Viewer | null>(null);
  const entityMapRef = useRef<Map<string, Cesium.Entity>>(new Map());
  const maneuverEntityRef = useRef<Cesium.Entity | null>(null);
  const encounterEntitiesRef = useRef<Cesium.Entity[]>([]);
  const onSelectSecondaryRef = useRef(onSelectSecondary);
  onSelectSecondaryRef.current = onSelectSecondary;

  const [viewerReady, setViewerReady] = useState(false);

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
            antialias: qualityPreset !== "fast",
            powerPreference: "high-performance",
          },
        },
      });
    } catch {
      onWebGLError?.();
      return;
    }

    // Load locally bundled offline Natural Earth II imagery (zero remote map/tile dependencies)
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
        // Fallback solid Earth color if tiles fail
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
    viewer.scene.backgroundColor = Cesium.Color.fromCssColorString("#050912");

    // Click picking on orbit paths and spacecraft markers
    const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    handler.setInputAction((movement: Cesium.ScreenSpaceEventHandler.PositionedEvent) => {
      const picked = viewer.scene.pick(movement.position);
      if (Cesium.defined(picked) && picked.id instanceof Cesium.Entity) {
        const oid = picked.id.id;
        if (typeof oid === "string" && !oid.startsWith("__")) {
          onSelectSecondaryRef.current(oid);
        }
      }
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

    viewerRef.current = viewer;
    setViewerReady(true);

    return () => {
      handler.destroy();
      viewerRef.current = null;
      entityMapRef.current.clear();
      encounterEntitiesRef.current = [];
      if (!viewer.isDestroyed()) {
        viewer.destroy();
      }
    };
  }, []);

  // Apply quality preset dynamically without rebuilding viewer
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;
    if (qualityPreset === "fast") {
      viewer.resolutionScale = 0.75;
      viewer.scene.postProcessStages.fxaa.enabled = false;
      viewer.scene.globe.maximumScreenSpaceError = 4;
    } else if (qualityPreset === "balanced") {
      viewer.resolutionScale = 1.0;
      viewer.scene.postProcessStages.fxaa.enabled = true;
      viewer.scene.globe.maximumScreenSpaceError = 2;
    } else {
      viewer.resolutionScale = Math.min(window.devicePixelRatio || 1, 2);
      viewer.scene.postProcessStages.fxaa.enabled = true;
      viewer.scene.globe.maximumScreenSpaceError = 1.5;
    }
    viewer.scene.requestRender();
  }, [qualityPreset, viewerReady]);

  const topAlertIds = useMemo(() => {
    const s = new Set<string>([scenario.primary_object_id]);
    if (selectedAlert) s.add(selectedAlert.secondary_id);
    for (const a of scenario.alerts.slice(0, 4)) {
      s.add(a.secondary_id);
    }
    return s;
  }, [scenario, selectedAlert]);

  // Rebuild/reuse scene entities when scenario or visibility filter changes
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;

    viewer.trackedEntity = undefined;
    viewer.entities.removeAll();
    entityMapRef.current.clear();
    maneuverEntityRef.current = null;
    encounterEntitiesRef.current = [];

    for (const obj of scenario.objects) {
      const pts = scenario.trajectories[obj.object_id];
      if (!pts || pts.length === 0) continue;

      const isPrimary = obj.object_id === scenario.primary_object_id;
      const isTarget = selectedAlert?.secondary_id === obj.object_id;
      const isHighlighted = topAlertIds.has(obj.object_id);
      if (!showAllCatalog && !isHighlighted && scenario.objects.length > 12) {
        // Keep markers lightweight for large catalog; extra non-alert objects toggle via showAllCatalog
        continue;
      }

      const prop = createSampledProperty(scenario.window_start_utc, pts);
      // Downsampled static ECEF orbit path (slice first ~105 min = ~1.1 orbit for crisp readable ring)
      const orbitSlice = pts.slice(0, Math.min(pts.length, 95));
      const orbitCartesians = orbitSlice.map(
        (pt) => new Cesium.Cartesian3(pt.ecef_km[0] * 1000, pt.ecef_km[1] * 1000, pt.ecef_km[2] * 1000)
      );

      const lineColor = isPrimary
        ? Cesium.Color.fromCssColorString("#22d3ee").withAlpha(0.92)
        : isTarget
          ? Cesium.Color.fromCssColorString("#f97316").withAlpha(0.92)
          : obj.object_type === "DEBRIS"
            ? Cesium.Color.fromCssColorString("#fb923c").withAlpha(0.32)
            : Cesium.Color.fromCssColorString("#60a5fa").withAlpha(0.28);

      const showOrbitLine = isPrimary || isTarget || showAllCatalog || scenario.objects.length <= 10;

      const entity = viewer.entities.add({
        id: obj.object_id,
        name: obj.name,
        position: prop,
        billboard: {
          image: MARKER_DATA_URIS[obj.object_type] ?? MARKER_DATA_URIS.PAYLOAD,
          scale: isPrimary ? 1.05 : isTarget ? 1.0 : 0.72,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label:
          isPrimary || isTarget || (showAllCatalog && isHighlighted)
            ? {
                text: obj.name,
                font: "600 12px Inter, system-ui, sans-serif",
                style: Cesium.LabelStyle.FILL_AND_OUTLINE,
                fillColor: isPrimary
                  ? Cesium.Color.fromCssColorString("#a5f3fc")
                  : Cesium.Color.fromCssColorString("#fed7aa"),
                outlineColor: Cesium.Color.fromCssColorString("#09101d"),
                outlineWidth: 3,
                pixelOffset: new Cesium.Cartesian2(0, -22),
                showBackground: true,
                backgroundColor: Cesium.Color.fromCssColorString("#09101d").withAlpha(0.75),
                backgroundPadding: new Cesium.Cartesian2(6, 3),
                disableDepthTestDistance: Number.POSITIVE_INFINITY,
              }
            : undefined,
        polyline: showOrbitLine
          ? {
              positions: orbitCartesians,
              width: isPrimary || isTarget ? 2.4 : 1.1,
              material: lineColor,
            }
          : undefined,
      });

      entityMapRef.current.set(obj.object_id, entity);
    }

    viewer.scene.requestRender();
  }, [scenario, showAllCatalog, topAlertIds, viewerReady]);

  // Update highlighted target styling + before/after simulated maneuver track
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;

    if (maneuverEntityRef.current) {
      viewer.entities.remove(maneuverEntityRef.current);
      maneuverEntityRef.current = null;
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
      const isRejected = selectedOption.status === "REJECTED";
      const color = isRejected
        ? Cesium.Color.fromCssColorString("#f43f5e")
        : Cesium.Color.fromCssColorString("#10b981");

      maneuverEntityRef.current = viewer.entities.add({
        id: "__maneuver_preview__",
        name: `${selectedOption.label} (Simulated)`,
        position: mProp,
        billboard: {
          image: MARKER_DATA_URIS.CIVILIAN_SATELLITE,
          color: color.withAlpha(0.95),
          scale: 0.9,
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
          width: 2.6,
          material: new Cesium.PolylineDashMaterialProperty({
            color,
            dashLength: 14,
          }),
        },
      });
    }

    viewer.scene.requestRender();
  }, [scenario, selectedOption, viewerReady]);

  // Encounter overlays (separation line, relative motion vector, RTN uncertainty ellipsoid) + clock sync
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;

    const baseJd = Cesium.JulianDate.fromIso8601(scenario.window_start_utc);
    viewer.clock.currentTime = Cesium.JulianDate.addSeconds(
      baseJd,
      clockOffsetS,
      new Cesium.JulianDate()
    );

    // Clear previous encounter overlay entities cleanly
    for (const ent of encounterEntitiesRef.current) {
      viewer.entities.remove(ent);
    }
    encounterEntitiesRef.current = [];

    if (selectedAlert) {
      const primPts = scenario.trajectories[scenario.primary_object_id];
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
            width: viewMode === "encounter" ? 2.5 : 1.5,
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
              backgroundColor: Cesium.Color.fromCssColorString("#09101d").withAlpha(0.8),
              disableDepthTestDistance: Number.POSITIVE_INFINITY,
            },
          });
          encounterEntitiesRef.current.push(sepLabel);

          // Relative motion vector arrow at secondary object
          const tNext = Math.min(scenario.duration_s, clockOffsetS + 5);
          const pNext = interpolateVec3(primPts, tNext, "ecef_km");
          const sNext = interpolateVec3(secPts, tNext, "ecef_km");
          const dtScale = Math.max(1, tNext - clockOffsetS);
          const vRelKmS = [
            (sNext[0] - sKm[0] - (pNext[0] - pKm[0])) / dtScale,
            (sNext[1] - sKm[1] - (pNext[1] - pKm[1])) / dtScale,
            (sNext[2] - sKm[2] - (pNext[2] - pKm[2])) / dtScale,
          ];
          const vRelMag = Math.hypot(vRelKmS[0], vRelKmS[1], vRelKmS[2]);
          if (vRelMag > 1e-4) {
            const vecLenM = Math.min(4000, Math.max(800, distKm * 600));
            const tip = new Cesium.Cartesian3(
              sCart.x + (vRelKmS[0] / vRelMag) * vecLenM,
              sCart.y + (vRelKmS[1] / vRelMag) * vecLenM,
              sCart.z + (vRelKmS[2] / vRelMag) * vecLenM
            );
            const relArrow = viewer.entities.add({
              id: "__rel_vel_arrow__",
              polyline: {
                positions: [sCart, tip],
                width: 4,
                material: new Cesium.PolylineArrowMaterialProperty(
                  Cesium.Color.fromCssColorString("#fb7185")
                ),
              },
            });
            encounterEntitiesRef.current.push(relArrow);
          }

          // 3-sigma RTN uncertainty ellipsoid when covariance exists
          const sigRtn = selectedAlert.uncertainty?.sigma_rtn_km;
          if (sigRtn) {
            const radiiM = new Cesium.Cartesian3(
              Math.max(80, sigRtn[0] * 3 * 1000),
              Math.max(80, sigRtn[1] * 3 * 1000),
              Math.max(80, sigRtn[2] * 3 * 1000)
            );
            // Orient roughly along local ENU / radial-tangential frame at secondary position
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
                material: Cesium.Color.fromCssColorString("#f97316").withAlpha(0.18),
                outline: true,
                outlineColor: Cesium.Color.fromCssColorString("#fdba74").withAlpha(0.75),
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
  }, [clockOffsetS, scenario, selectedAlert, viewMode, viewerReady]);

  // Camera choreography: Globe View vs Encounter View
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;

    const duration = reducedMotion ? 0 : 0.85;
    if (viewMode === "encounter") {
      const primEntity = entityMapRef.current.get(scenario.primary_object_id);
      if (primEntity) {
        viewer.trackedEntity = primEntity;
        const rangeM = selectedAlert
          ? Math.max(4000, Math.min(45000, selectedAlert.min_separation_km * 4500 + 3500))
          : 12000;
        const pos = primEntity.position?.getValue(viewer.clock.currentTime);
        if (pos) {
          viewer.camera.lookAt(pos, new Cesium.HeadingPitchRange(0.75, -0.45, rangeM));
          viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
          viewer.trackedEntity = primEntity;
        }
      }
    } else {
      viewer.trackedEntity = undefined;
      const primPts = scenario.trajectories[scenario.primary_object_id];
      const pt = primPts ? interpolateVec3(primPts, clockOffsetS, "ecef_km") : [6900, 0, 0];
      const mag = Math.hypot(pt[0], pt[1], pt[2]) || 6900;
      const dest = new Cesium.Cartesian3(
        (pt[0] / mag) * 21_500_000,
        (pt[1] / mag) * 21_500_000,
        (pt[2] / mag) * 21_500_000
      );
      viewer.camera.flyTo({
        destination: dest,
        orientation: {
          direction: Cesium.Cartesian3.negate(Cesium.Cartesian3.normalize(dest, new Cesium.Cartesian3()), new Cesium.Cartesian3()),
          up: Cesium.Cartesian3.UNIT_Z,
        },
        duration,
      });
    }
    viewer.scene.requestRender();
  }, [viewMode, scenario.scenario_id, selectedAlert?.alert_id, reducedMotion, viewerReady]);

  return (
    <div className="viewport-canvas-wrap" aria-label="3D Orbital Simulation Globe">
      <div ref={containerRef} className="cesium-host" />
      <div ref={creditRef} className="visually-hidden" aria-hidden="true" />
      <div className="viewport-hud-top">
        <span className="hud-pill">
          {viewMode === "globe" ? "Globe Context · Earth-Fixed (ITRF)" : "Encounter Close-Up · 1x Uncertainty Scale"}
        </span>
        <span className="hud-pill hud-muted">Markers enlarged for orbital legibility (not to scale)</span>
      </div>
      {viewMode === "encounter" && selectedAlert?.uncertainty?.sigma_rtn_km && (
        <div className="viewport-hud-legend" role="note">
          <strong>3σ RTN Uncertainty Legend (1x actual km):</strong>{" "}
          R ±{(selectedAlert.uncertainty.sigma_rtn_km[0] * 3).toFixed(2)} km ·{" "}
          T ±{(selectedAlert.uncertainty.sigma_rtn_km[1] * 3).toFixed(2)} km ·{" "}
          N ±{(selectedAlert.uncertainty.sigma_rtn_km[2] * 3).toFixed(2)} km
        </div>
      )}
    </div>
  );
}
