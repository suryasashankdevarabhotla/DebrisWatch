import { useEffect, useRef, type RefObject } from "react";
import * as C from "cesium";
import type {
  ContainmentRegion,
  GeoJSONGeometry,
  ObservationUpdateReport,
  ReentryFullAnalysisResult,
} from "../types/reentry";

function ringToCartesians(ring: number[][], heightM = 0): C.Cartesian3[] {
  return ring.map(([lon, lat]) => C.Cartesian3.fromDegrees(lon, lat, heightM));
}

function extractPolygons(geom: GeoJSONGeometry | null | undefined): number[][][][] {
  if (!geom) return [];
  if (geom.type === "Polygon") return [geom.coordinates as number[][][]];
  if (geom.type === "MultiPolygon") return geom.coordinates as number[][][][];
  return [];
}

function addEnvelopePolygons(
  ds: C.CustomDataSource,
  lines: C.PolylineCollection,
  geom: GeoJSONGeometry | null | undefined,
  fill: C.Color,
  outline: C.Color,
  label: string,
  width = 2.5,
) {
  const polys = extractPolygons(geom);
  polys.forEach((rings, pIdx) => {
    if (!rings.length || rings[0].length < 3) return;
    const outerGround = ringToCartesians(rings[0], 0);
    const outerOutline = ringToCartesians(rings[0], 1800);
    const holes = rings
      .slice(1)
      .filter((r) => r.length >= 3)
      .map((r) => new C.PolygonHierarchy(ringToCartesians(r, 0)));

    // Render translucent filled envelope clamped cleanly on WGS84 globe surface
    ds.entities.add({
      name: `${label}${polys.length > 1 ? ` #${pIdx + 1}` : ""}`,
      polygon: {
        hierarchy: new C.PolygonHierarchy(outerGround, holes),
        material: fill,
        classificationType: C.ClassificationType.BOTH,
      },
    });

    // Render crisp synchronous polyline border elevated slightly (1.8 km) above ellipsoid chord
    lines.add({
      positions: outerOutline,
      width,
      material: C.Material.fromType("Color", { color: outline }),
    });
  });
}

export interface ReentryOverlayState {
  active: boolean;
  result: ReentryFullAnalysisResult | null;
  activeContour: ContainmentRegion | null;
  obsUpdate: ObservationUpdateReport | null;
  showExerciseSamples: boolean;
  timelineIndex: number;
}

export function flyCameraToReentry(
  viewer: C.Viewer | null,
  result: ReentryFullAnalysisResult | null,
) {
  if (!viewer || viewer.isDestroyed() || !result) return;
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;
  const latRng = result.footprint.plausible_lat_range_deg;
  const lonRng = result.footprint.plausible_lon_range_deg;

  let targetLat = 17.5;
  let targetLon = 83.0;
  let rangeM = 1800000;

  if (latRng && latRng.length === 2 && lonRng && lonRng.length === 2) {
    targetLat = 0.5 * (latRng[0] + latRng[1]);
    const dLon = lonRng[1] - lonRng[0];
    targetLon =
      Math.abs(dLon) > 180
        ? ((((lonRng[0] + lonRng[1] + 360) * 0.5 + 180) % 360) - 180)
        : 0.5 * (lonRng[0] + lonRng[1]);
    rangeM = 1450000;
  } else if (result.footprint.descent_path.length > 0) {
    const mid = result.footprint.descent_path[Math.floor(result.footprint.descent_path.length / 2)];
    targetLat = mid.lat_deg;
    targetLon = mid.lon_deg;
    rangeM = 2800000;
  } else {
    return;
  }

  viewer.camera.cancelFlight();
  viewer.camera.flyToBoundingSphere(
    new C.BoundingSphere(C.Cartesian3.fromDegrees(targetLon, targetLat, 0), 1),
    {
      duration: reduced ? 0 : 1.0,
      offset: new C.HeadingPitchRange(0, -1.42, rangeM),
    },
  );
}

export function useReentryOverlay(
  viewer: RefObject<C.Viewer | null>,
  ready: boolean,
  state: ReentryOverlayState,
) {
  const dsRef = useRef<C.CustomDataSource | null>(null);
  const linesRef = useRef<C.PolylineCollection | null>(null);
  const ptsRef = useRef<C.PointPrimitiveCollection | null>(null);
  const labelsRef = useRef<C.LabelCollection | null>(null);

  useEffect(() => {
    const v = viewer.current;
    if (!v || !ready || v.isDestroyed()) return;

    const cleanup = () => {
      if (v.isDestroyed()) return;
      if (dsRef.current) {
        v.dataSources.remove(dsRef.current, true);
        dsRef.current = null;
      }
      if (linesRef.current) {
        v.scene.primitives.remove(linesRef.current);
        linesRef.current = null;
      }
      if (ptsRef.current) {
        v.scene.primitives.remove(ptsRef.current);
        ptsRef.current = null;
      }
      if (labelsRef.current) {
        v.scene.primitives.remove(labelsRef.current);
        labelsRef.current = null;
      }
      v.scene.requestRender();
    };

    cleanup();

    if (!state.active || !state.result) {
      return cleanup;
    }

    const ds = new C.CustomDataSource("debriswatch-reentry");
    const lines = new C.PolylineCollection();
    const pts = new C.PointPrimitiveCollection();
    const labels = new C.LabelCollection({ scene: v.scene });

    dsRef.current = ds;
    linesRef.current = lines;
    ptsRef.current = pts;
    labelsRef.current = labels;

    const { result, activeContour, obsUpdate, showExerciseSamples, timelineIndex } = state;

    // 1. Original / active ground contour polygon + crisp elevated geodesic boundary
    if (activeContour) {
      const isSupplied = activeContour.level_label === "Supplied footprint";
      const fillCol = isSupplied
        ? C.Color.fromCssColorString("#7ee0ff").withAlpha(0.22)
        : C.Color.fromCssColorString("#ffb963").withAlpha(0.22);
      const edgeCol = isSupplied
        ? C.Color.fromCssColorString("#7ee0ff")
        : C.Color.fromCssColorString("#ffd184");
      addEnvelopePolygons(
        ds,
        lines,
        activeContour.geojson_geometry,
        fillCol,
        edgeCol,
        `${activeContour.level_label} Ground Envelope`,
        2.4,
      );
    }

    // 2. Revised review area from Observations update
    if (obsUpdate?.revised_geojson_geometry && obsUpdate.observations_used_count > 0) {
      const revFill = obsUpdate.conflict_detected
        ? C.Color.fromCssColorString("#ff829b").withAlpha(0.24)
        : C.Color.fromCssColorString("#53f2a4").withAlpha(0.28);
      const revEdge = obsUpdate.conflict_detected
        ? C.Color.fromCssColorString("#ff829b")
        : C.Color.fromCssColorString("#53f2a4");
      addEnvelopePolygons(
        ds,
        lines,
        obsUpdate.revised_geojson_geometry,
        revFill,
        revEdge,
        obsUpdate.conflict_detected ? "Conflict-Expanded Review Area" : "Revised Observation Review Area",
        3.0,
      );
    }

    // 3. Elevated 3D Descent Altitude Trajectory (strictly synchronous PolylineCollection!)
    const dPath = result.footprint.descent_path;
    if (dPath.length >= 2) {
      const altPositions = dPath.map((p) =>
        C.Cartesian3.fromDegrees(p.lon_deg, p.lat_deg, p.altitude_km * 1000.0),
      );
      lines.add({
        positions: altPositions,
        width: 3.2,
        material: C.Material.fromType("Color", {
          color: C.Color.fromCssColorString("#56e0ff"),
        }),
      });

      const buPoint = dPath.find((p) => p.phase === "POST_BREAKUP");
      if (buPoint) {
        const buPos = C.Cartesian3.fromDegrees(
          buPoint.lon_deg,
          buPoint.lat_deg,
          buPoint.altitude_km * 1000.0,
        );
        pts.add({
          position: buPos,
          pixelSize: 10,
          color: C.Color.fromCssColorString("#ffd075"),
          outlineColor: C.Color.BLACK,
          outlineWidth: 2,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        });
        labels.add({
          position: buPos,
          text: `Breakup ${buPoint.altitude_km.toFixed(1)} km`,
          font: '600 12px "Segoe UI", sans-serif',
          fillColor: C.Color.fromCssColorString("#fff2c9"),
          outlineColor: C.Color.BLACK,
          outlineWidth: 3,
          style: C.LabelStyle.FILL_AND_OUTLINE,
          pixelOffset: new C.Cartesian2(0, -16),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        });
      }

      const clampedIdx = Math.max(0, Math.min(dPath.length - 1, timelineIndex));
      const curPt = dPath[clampedIdx];
      const curPos = C.Cartesian3.fromDegrees(
        curPt.lon_deg,
        curPt.lat_deg,
        Math.max(1500.0, curPt.altitude_km * 1000.0),
      );
      pts.add({
        position: curPos,
        pixelSize: 11,
        color: C.Color.WHITE,
        outlineColor: C.Color.fromCssColorString("#39d6ff"),
        outlineWidth: 3,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      });
      labels.add({
        position: curPos,
        text: `${curPt.utc.slice(11, 19)}Z · ${curPt.altitude_km.toFixed(1)} km`,
        font: '600 11px "Segoe UI", sans-serif',
        fillColor: C.Color.WHITE,
        backgroundColor: C.Color.fromCssColorString("#0c1d30e8"),
        showBackground: true,
        pixelOffset: new C.Cartesian2(0, 18),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      });
    }

    // 4. Observation Markers (distinct confirmed emerald vs reported amber, elevated & never clipped)
    if (obsUpdate) {
      for (const m of obsUpdate.accepted_markers) {
        const isConfirmed = m.status === "independently_confirmed";
        const col = isConfirmed
          ? C.Color.fromCssColorString("#53f2a4")
          : C.Color.fromCssColorString("#ffbe5c");
        const mPos = C.Cartesian3.fromDegrees(m.lon_deg, m.lat_deg, 2000);
        pts.add({
          position: mPos,
          pixelSize: isConfirmed ? 11 : 9,
          color: col,
          outlineColor: C.Color.BLACK,
          outlineWidth: 2,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        });
        labels.add({
          position: mPos,
          text: `${isConfirmed ? "CONFIRMED" : "REPORTED"}: ${m.obs_id}`,
          font: '600 11px "Segoe UI", sans-serif',
          fillColor: col,
          outlineColor: C.Color.BLACK,
          outlineWidth: 3,
          style: C.LabelStyle.FILL_AND_OUTLINE,
          pixelOffset: new C.Cartesian2(0, -14),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        });
      }
    }

    // 5. Optional Simulated Exercise Sample Dots (only inside visibly labeled exercise)
    if (showExerciseSamples && result.is_simulation) {
      for (const s of result.footprint.exercise_samples) {
        pts.add({
          position: C.Cartesian3.fromDegrees(s.lon_deg, s.lat_deg, 1500),
          pixelSize: 5,
          color: C.Color.fromCssColorString("#8ce4ff").withAlpha(0.9),
          outlineColor: C.Color.BLACK,
          outlineWidth: 1,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        });
      }
    }

    // 6. Geographic Point Nemo Landmark Pin when Ocean case is viewed (pure landmark, never target)
    if (result.event_id.includes("ocean") || result.event_id.includes("dateline")) {
      const nemoPos = C.Cartesian3.fromDegrees(-123.393333, -48.876667, 2000);
      pts.add({
        position: nemoPos,
        pixelSize: 9,
        color: C.Color.fromCssColorString("#5ee7ff"),
        outlineColor: C.Color.BLACK,
        outlineWidth: 2,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      });
      labels.add({
        position: nemoPos,
        text: "Point Nemo (Geographic Reference Only)",
        font: '600 11px "Segoe UI", sans-serif',
        fillColor: C.Color.fromCssColorString("#a8f2ff"),
        outlineColor: C.Color.BLACK,
        outlineWidth: 3,
        style: C.LabelStyle.FILL_AND_OUTLINE,
        pixelOffset: new C.Cartesian2(0, -14),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      });
    }

    v.scene.primitives.add(lines);
    v.scene.primitives.add(pts);
    v.scene.primitives.add(labels);
    v.dataSources.add(ds);
    v.scene.requestRender();

    // Pump render after Cesium's async polygon DataSourceDisplay workers finish building tiles
    const timers = [40, 140, 350, 700].map((ms) =>
      setTimeout(() => {
        if (!v.isDestroyed()) v.scene.requestRender();
      }, ms),
    );

    return () => {
      for (const t of timers) clearTimeout(t);
      cleanup();
    };
  }, [viewer, ready, state]);
}
