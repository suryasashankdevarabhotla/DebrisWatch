/**
 * Modular CesiumJS overlay hook for the Single WorldGlobe viewer:
 * - 1-sigma / 2-sigma / 3-sigma RTN 3D uncertainty ellipsoids around a selected satellite
 * - OceanMarks: Cyan Point Nemo landmark + 2023 Offshore Archive + optional 2026 imported platforms
 * - Transparent canvas-rendered Debris Exposure Heatmap from re-entry Monte Carlo samples
 * - Independent Historical Replays (10 Feb 2009 Iridium 33 x Cosmos 2251 & 21 Feb 2024 ERS-2) + Fictional Launch timing arcs
 */
import { useEffect, type RefObject } from "react";
import * as C from "cesium";
import type { ReentryFullAnalysisResult } from "../types/reentry";

export type PerformancePreset = "Low" | "Balanced" | "High" | "Ultra";

export interface UncertaintyVisualState {
  satName: string;
  xyzMeters: [number, number, number];
  sigmaPosMeters: [number, number, number]; // [R, T, N] 1-sigma in meters
  label: string;
}

export interface OceanMarksData {
  point_nemo: {
    id: string;
    name: string;
    lat_deg: number;
    lon_deg: number;
    color: string;
    description: string;
  };
  archive_2023_offshore_sites: Array<{
    id: string;
    name: string;
    lat_deg: number;
    lon_deg: number;
    dataset_date: string;
    stale_warning: string;
  }>;
  dated_2026_offshore_sites: Array<{
    id: string;
    name: string;
    lat_deg: number;
    lon_deg: number;
    dataset_date: string;
  }>;
}

export interface HistoricalIridiumReplay {
  title: string;
  event_utc: string;
  objects: Array<{
    name: string;
    norad_id: number;
    color: string;
    track: Array<{ t_offset_s: number; lat_deg: number; lon_deg: number; alt_km: number }>;
  }>;
}

export interface HistoricalErs2Replay {
  title: string;
  event_utc: string;
  track: Array<{ t_offset_s: number; lat_deg: number; lon_deg: number; alt_km: number; phase: string }>;
}

export interface LaunchCorridorVisual {
  mission_name: string;
  timing_offset_s: number;
  points: Array<{ t_offset_s: number; lat_deg: number; lon_deg: number; alt_km: number }>;
}

export interface MasterOverlayProps {
  viewer: RefObject<C.Viewer | null>;
  ready: boolean;
  perfPreset: PerformancePreset;
  uncertaintyVis: UncertaintyVisualState | null;
  oceanMarks: OceanMarksData | null;
  showPointNemo: boolean;
  showArchive2023Rigs: boolean;
  reentryHeatmapResult: ReentryFullAnalysisResult | null;
  showReentryHeatmap: boolean;
  iridiumReplay: HistoricalIridiumReplay | null;
  ers2Replay: HistoricalErs2Replay | null;
  launchCorridor: LaunchCorridorVisual | null;
  historyScrubFraction: number; // 0..1
}

function buildHeatmapDataUrl(result: ReentryFullAnalysisResult): {
  url: string;
  west: number;
  south: number;
  east: number;
  north: number;
} | null {
  const pts = result.footprint.exercise_samples ?? [];
  if (pts.length === 0) return null;

  let minLat = 90;
  let maxLat = -90;
  let minLon = 180;
  let maxLon = -180;
  for (const s of pts) {
    if (s.lat_deg < minLat) minLat = s.lat_deg;
    if (s.lat_deg > maxLat) maxLat = s.lat_deg;
    if (s.lon_deg < minLon) minLon = s.lon_deg;
    if (s.lon_deg > maxLon) maxLon = s.lon_deg;
  }

  // Handle antimeridian split gently by bounding tightly if normal or clamping pad
  if (maxLon - minLon > 180) return null;
  const padLat = Math.max(0.8, (maxLat - minLat) * 0.28);
  const padLon = Math.max(1.0, (maxLon - minLon) * 0.28);
  const south = Math.max(-85, minLat - padLat);
  const north = Math.min(85, maxLat + padLat);
  const west = Math.max(-179.9, minLon - padLon);
  const east = Math.min(179.9, maxLon + padLon);

  const w = 160;
  const h = 120;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const density = new Float32Array(w * h);
  const sigmaPx = 11.5;
  const twoSigSq = 2 * sigmaPx * sigmaPx;

  for (const s of pts) {
    const px = ((s.lon_deg - west) / Math.max(1e-6, east - west)) * w;
    const py = (1 - (s.lat_deg - south) / Math.max(1e-6, north - south)) * h;
    const x0 = Math.max(0, Math.floor(px - 28));
    const x1 = Math.min(w - 1, Math.ceil(px + 28));
    const y0 = Math.max(0, Math.floor(py - 28));
    const y1 = Math.min(h - 1, Math.ceil(py + 28));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const d2 = (x - px) * (x - px) + (y - py) * (y - py);
        density[y * w + x] += Math.exp(-d2 / twoSigSq);
      }
    }
  }

  let peak = 0;
  for (let i = 0; i < density.length; i++) if (density[i] > peak) peak = density[i];
  if (peak <= 0) return null;

  const img = ctx.createImageData(w, h);
  for (let i = 0; i < density.length; i++) {
    const norm = Math.min(1, density[i] / peak);
    const idx = i * 4;
    if (norm < 0.08) {
      img.data[idx + 3] = 0;
      continue;
    }
    // Plasma ramp: Cyan/amber -> bright orange -> crimson core
    const r = Math.round(norm < 0.5 ? 245 * (norm * 2) : 250);
    const g = Math.round(norm < 0.5 ? 190 * (norm * 2) : 210 * (1 - norm));
    const b = Math.round(norm < 0.35 ? 220 : 48);
    img.data[idx] = r;
    img.data[idx + 1] = g;
    img.data[idx + 2] = b;
    img.data[idx + 3] = Math.round(Math.min(195, norm * 215));
  }
  ctx.putImageData(img, 0, 0);
  return { url: canvas.toDataURL("image/png"), west, south, east, north };
}

export function applyPerformancePreset(v: C.Viewer, preset: PerformancePreset): void {
  if (v.isDestroyed()) return;
  if (preset === "Low") {
    v.resolutionScale = 0.72;
    v.scene.globe.maximumScreenSpaceError = 3.2;
    v.scene.msaaSamples = 1;
    v.scene.globe.showGroundAtmosphere = false;
  } else if (preset === "Balanced") {
    v.resolutionScale = Math.min(window.devicePixelRatio || 1, 1.25);
    v.scene.globe.maximumScreenSpaceError = 2.0;
    v.scene.msaaSamples = 2;
    v.scene.globe.showGroundAtmosphere = true;
  } else if (preset === "High") {
    v.resolutionScale = Math.min(window.devicePixelRatio || 1, 1.75);
    v.scene.globe.maximumScreenSpaceError = 1.4;
    v.scene.msaaSamples = 4;
    v.scene.globe.showGroundAtmosphere = true;
  } else {
    v.resolutionScale = Math.min(window.devicePixelRatio || 1, 2.0);
    v.scene.globe.maximumScreenSpaceError = 1.0;
    v.scene.msaaSamples = 4;
    v.scene.globe.showGroundAtmosphere = true;
  }
  v.scene.requestRender();
}

export function useMasterGlobeOverlays(props: MasterOverlayProps): void {
  const {
    viewer,
    ready,
    perfPreset,
    uncertaintyVis,
    oceanMarks,
    showPointNemo,
    showArchive2023Rigs,
    reentryHeatmapResult,
    showReentryHeatmap,
    iridiumReplay,
    ers2Replay,
    launchCorridor,
    historyScrubFraction,
  } = props;

  // Apply performance preset immediately when changed
  useEffect(() => {
    const v = viewer.current;
    if (!v || !ready || v.isDestroyed()) return;
    applyPerformancePreset(v, perfPreset);
  }, [viewer, ready, perfPreset]);

  // 3D Uncertainty 1-sigma / 2-sigma / 3-sigma concentric ellipsoids around inspected satellite
  useEffect(() => {
    const v = viewer.current;
    if (!v || !ready || v.isDestroyed()) return;
    if (!uncertaintyVis) return;

    const ds = new C.CustomDataSource("dw_uncertainty_3d");
    const pos = new C.Cartesian3(
      uncertaintyVis.xyzMeters[0],
      uncertaintyVis.xyzMeters[1],
      uncertaintyVis.xyzMeters[2]
    );
    // Minimum visual exaggeration floor of 25 km so meter-scale shells remain clickable/visible at orbital scale
    const exagFloor = 25000;
    const baseR = [
      Math.max(exagFloor, uncertaintyVis.sigmaPosMeters[0] * 35),
      Math.max(exagFloor, uncertaintyVis.sigmaPosMeters[1] * 35),
      Math.max(exagFloor, uncertaintyVis.sigmaPosMeters[2] * 35),
    ];

    const shells: Array<{ k: number; hex: string; fillAlpha: number; name: string }> = [
      { k: 1, hex: "#10b981", fillAlpha: 0.22, name: "1-sigma" },
      { k: 2, hex: "#f59e0b", fillAlpha: 0.14, name: "2-sigma" },
      { k: 3, hex: "#38bdf8", fillAlpha: 0.09, name: "3-sigma" },
    ];
    for (const sh of shells) {
      ds.entities.add({
        name: `${uncertaintyVis.satName} (${sh.name})`,
        position: pos,
        ellipsoid: {
          radii: new C.Cartesian3(baseR[0] * sh.k, baseR[1] * sh.k, baseR[2] * sh.k),
          material: C.Color.fromCssColorString(sh.hex).withAlpha(sh.fillAlpha),
          outline: true,
          outlineColor: C.Color.fromCssColorString(sh.hex).withAlpha(0.88),
          slicePartitions: 14,
          stackPartitions: 14,
        },
      });
    }
    ds.entities.add({
      position: pos,
      label: {
        text: `${uncertaintyVis.satName} · ${uncertaintyVis.label}\n3σ RTN: ${(uncertaintyVis.sigmaPosMeters[0] * 3).toFixed(0)}m × ${(uncertaintyVis.sigmaPosMeters[1] * 3).toFixed(0)}m × ${(uncertaintyVis.sigmaPosMeters[2] * 3).toFixed(0)}m`,
        font: "600 11px Inter, system-ui, sans-serif",
        fillColor: C.Color.fromCssColorString("#e0f2fe"),
        outlineColor: C.Color.fromCssColorString("#040812"),
        outlineWidth: 3,
        showBackground: true,
        backgroundColor: C.Color.fromCssColorString("#09101d").withAlpha(0.86),
        pixelOffset: new C.Cartesian2(0, -34),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      },
    });

    v.dataSources.add(ds);
    v.scene.requestRender();
    return () => {
      if (!v.isDestroyed()) {
        v.dataSources.remove(ds, true);
        v.scene.requestRender();
      }
    };
  }, [viewer, ready, uncertaintyVis]);

  // OceanMarks: Cyan Point Nemo + Purple 2023 Offshore Archive + Dated 2026 imports
  useEffect(() => {
    const v = viewer.current;
    if (!v || !ready || v.isDestroyed() || !oceanMarks) return;
    if (!showPointNemo && !showArchive2023Rigs && oceanMarks.dated_2026_offshore_sites.length === 0) return;

    const ds = new C.CustomDataSource("dw_ocean_marks");
    if (showPointNemo) {
      const pn = oceanMarks.point_nemo;
      ds.entities.add({
        id: "ocean_mark_point_nemo",
        name: pn.name,
        description: pn.description,
        position: C.Cartesian3.fromDegrees(pn.lon_deg, pn.lat_deg, 12000),
        point: {
          pixelSize: 12,
          color: C.Color.fromCssColorString("#06b6d4"),
          outlineColor: C.Color.WHITE,
          outlineWidth: 2,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: {
          text: "Point Nemo (Geographic Reference Only)",
          font: "600 11px Inter, system-ui, sans-serif",
          fillColor: C.Color.fromCssColorString("#67e8f9"),
          outlineColor: C.Color.fromCssColorString("#030712"),
          outlineWidth: 3,
          showBackground: true,
          backgroundColor: C.Color.fromCssColorString("#09101d").withAlpha(0.84),
          pixelOffset: new C.Cartesian2(0, -18),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      });
    }

    if (showArchive2023Rigs) {
      for (const rig of oceanMarks.archive_2023_offshore_sites) {
        ds.entities.add({
          id: rig.id,
          name: `${rig.name}`,
          description: `${rig.stale_warning} Dataset date: ${rig.dataset_date}`,
          position: C.Cartesian3.fromDegrees(rig.lon_deg, rig.lat_deg, 10000),
          point: {
            pixelSize: 9,
            color: C.Color.fromCssColorString("#a855f7"),
            outlineColor: C.Color.fromCssColorString("#f3e8ff"),
            outlineWidth: 1.5,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
          label: {
            text: `${rig.name}`,
            font: "600 10px Inter, system-ui, sans-serif",
            fillColor: C.Color.fromCssColorString("#e9d5ff"),
            outlineColor: C.Color.fromCssColorString("#030712"),
            outlineWidth: 2.5,
            showBackground: true,
            backgroundColor: C.Color.fromCssColorString("#09101d").withAlpha(0.78),
            pixelOffset: new C.Cartesian2(0, 14),
            distanceDisplayCondition: new C.DistanceDisplayCondition(0, 7_500_000),
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
        });
      }
    }

    v.dataSources.add(ds);
    v.scene.requestRender();
    return () => {
      if (!v.isDestroyed()) {
        v.dataSources.remove(ds, true);
        v.scene.requestRender();
      }
    };
  }, [viewer, ready, oceanMarks, showPointNemo, showArchive2023Rigs]);

  // Transparent Re-entry Debris Exposure Heatmap Grid
  useEffect(() => {
    const v = viewer.current;
    if (!v || !ready || v.isDestroyed() || !showReentryHeatmap || !reentryHeatmapResult) return;

    const heat = buildHeatmapDataUrl(reentryHeatmapResult);
    if (!heat) return;

    const ds = new C.CustomDataSource("dw_debris_heatmap");
    ds.entities.add({
      id: "dw_reentry_heatmap_rect",
      rectangle: {
        coordinates: C.Rectangle.fromDegrees(heat.west, heat.south, heat.east, heat.north),
        material: new C.ImageMaterialProperty({
          image: heat.url,
          transparent: true,
        }),
        classificationType: C.ClassificationType.BOTH,
      },
    });
    v.dataSources.add(ds);
    v.scene.requestRender();
    return () => {
      if (!v.isDestroyed()) {
        v.dataSources.remove(ds, true);
        v.scene.requestRender();
      }
    };
  }, [viewer, ready, reentryHeatmapResult, showReentryHeatmap]);

  // Independent Historical Replays (Iridium 33 x Cosmos 2251, ERS-2) + Launch Corridor
  useEffect(() => {
    const v = viewer.current;
    if (!v || !ready || v.isDestroyed()) return;
    if (!iridiumReplay && !ers2Replay && !launchCorridor) return;

    const ds = new C.CustomDataSource("dw_history_and_launch");

    if (iridiumReplay) {
      for (const obj of iridiumReplay.objects) {
        const carts = obj.track.map((pt) => C.Cartesian3.fromDegrees(pt.lon_deg, pt.lat_deg, pt.alt_km * 1000));
        ds.entities.add({
          name: obj.name,
          polyline: {
            positions: carts,
            width: 3.0,
            material: C.Color.fromCssColorString(obj.color).withAlpha(0.92),
          },
        });
        const idx = Math.max(0, Math.min(obj.track.length - 1, Math.round(historyScrubFraction * (obj.track.length - 1))));
        const cur = obj.track[idx];
        ds.entities.add({
          name: `${obj.name} Marker`,
          position: C.Cartesian3.fromDegrees(cur.lon_deg, cur.lat_deg, cur.alt_km * 1000),
          point: {
            pixelSize: 11,
            color: C.Color.fromCssColorString(obj.color),
            outlineColor: C.Color.WHITE,
            outlineWidth: 2,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
          label: {
            text: `${obj.name.split("(")[0].trim()} · ${cur.alt_km.toFixed(0)} km`,
            font: "600 11px Inter, system-ui, sans-serif",
            fillColor: C.Color.fromCssColorString("#f8fafc"),
            outlineColor: C.Color.BLACK,
            outlineWidth: 3,
            showBackground: true,
            backgroundColor: C.Color.fromCssColorString("#09101d").withAlpha(0.84),
            pixelOffset: new C.Cartesian2(0, -18),
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
        });
      }
      // Explicitly draw historical ~789 km crossing halo (NOT ground impact)
      ds.entities.add({
        position: C.Cartesian3.fromDegrees(97.88, 72.51, 789000),
        point: {
          pixelSize: 14,
          color: C.Color.fromCssColorString("#fbbf24").withAlpha(0.85),
          outlineColor: C.Color.fromCssColorString("#f43f5e"),
          outlineWidth: 2.5,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: {
          text: "2009-02-10 16:56Z · Orbital Crossing (~789 km, Siberia)\nOrbital event only (no instant ground impact)",
          font: "600 11px Inter, system-ui, sans-serif",
          fillColor: C.Color.fromCssColorString("#fde68a"),
          outlineColor: C.Color.BLACK,
          outlineWidth: 3,
          showBackground: true,
          backgroundColor: C.Color.fromCssColorString("#09101d").withAlpha(0.88),
          pixelOffset: new C.Cartesian2(0, 26),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      });
    }

    if (ers2Replay) {
      const carts = ers2Replay.track.map((pt) => C.Cartesian3.fromDegrees(pt.lon_deg, pt.lat_deg, Math.max(4000, pt.alt_km * 1000)));
      ds.entities.add({
        name: ers2Replay.title,
        polyline: {
          positions: carts,
          width: 3.2,
          material: new C.PolylineDashMaterialProperty({
            color: C.Color.fromCssColorString("#fb923c"),
            dashLength: 12,
          }),
        },
      });
      const idx = Math.max(0, Math.min(ers2Replay.track.length - 1, Math.round(historyScrubFraction * (ers2Replay.track.length - 1))));
      const cur = ers2Replay.track[idx];
      ds.entities.add({
        position: C.Cartesian3.fromDegrees(cur.lon_deg, cur.lat_deg, Math.max(6000, cur.alt_km * 1000)),
        point: {
          pixelSize: 12,
          color: C.Color.fromCssColorString("#fb923c"),
          outlineColor: C.Color.WHITE,
          outlineWidth: 2,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: {
          text: `ERS-2 (Historical Illustration · ~${cur.alt_km.toFixed(0)} km)\n${cur.phase}\nNo confirmed recovery coordinates`,
          font: "600 11px Inter, system-ui, sans-serif",
          fillColor: C.Color.fromCssColorString("#fed7aa"),
          outlineColor: C.Color.BLACK,
          outlineWidth: 3,
          showBackground: true,
          backgroundColor: C.Color.fromCssColorString("#09101d").withAlpha(0.88),
          pixelOffset: new C.Cartesian2(0, -26),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      });
    }

    if (launchCorridor && launchCorridor.points.length >= 2) {
      const carts = launchCorridor.points.map((pt) => C.Cartesian3.fromDegrees(pt.lon_deg, pt.lat_deg, Math.max(3000, pt.alt_km * 1000)));
      ds.entities.add({
        name: launchCorridor.mission_name,
        polyline: {
          positions: carts,
          width: 3.0,
          material: C.Color.fromCssColorString("#38bdf8"),
        },
      });
      const idx = Math.max(0, Math.min(launchCorridor.points.length - 1, Math.round(historyScrubFraction * (launchCorridor.points.length - 1))));
      const cur = launchCorridor.points[idx];
      ds.entities.add({
        position: C.Cartesian3.fromDegrees(cur.lon_deg, cur.lat_deg, Math.max(5000, cur.alt_km * 1000)),
        point: {
          pixelSize: 11,
          color: C.Color.fromCssColorString("#38bdf8"),
          outlineColor: C.Color.WHITE,
          outlineWidth: 2,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: {
          text: `${launchCorridor.mission_name}\nOffset ${launchCorridor.timing_offset_s >= 0 ? "+" : ""}${launchCorridor.timing_offset_s}s · ${cur.alt_km.toFixed(0)} km`,
          font: "600 11px Inter, system-ui, sans-serif",
          fillColor: C.Color.fromCssColorString("#bae6fd"),
          outlineColor: C.Color.BLACK,
          outlineWidth: 3,
          showBackground: true,
          backgroundColor: C.Color.fromCssColorString("#09101d").withAlpha(0.88),
          pixelOffset: new C.Cartesian2(0, -24),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      });
    }

    v.dataSources.add(ds);
    v.scene.requestRender();
    return () => {
      if (!v.isDestroyed()) {
        v.dataSources.remove(ds, true);
        v.scene.requestRender();
      }
    };
  }, [viewer, ready, iridiumReplay, ers2Replay, launchCorridor, historyScrubFraction]);
}
