import {
  eciToEcf,
  eciToGeodetic,
  gstime,
  propagate,
  radiansToDegrees,
  twoline2satrec,
  type SatRec,
} from "satellite.js";
import { ecefToLatLonAltKm, interpolateVec3 } from "../engine/math";
import type {
  CatalogObject,
  LiveObjectState,
  TrajectoryPoint,
  WorkerFrameSnapshot,
} from "../types/api";

export interface LoadedScenarioPropagator {
  scenarioId: string;
  windowStartMs: number;
  objects: CatalogObject[];
  trajectories: Record<string, TrajectoryPoint[]>;
  satrecMap: Map<string, SatRec>;
}

export function buildLoadedPropagator(
  scenarioId: string,
  windowStartUtc: string,
  objects: CatalogObject[],
  trajectories: Record<string, TrajectoryPoint[]>
): LoadedScenarioPropagator {
  const satrecMap = new Map<string, SatRec>();
  for (const obj of objects) {
    if (obj.tle_line1 && obj.tle_line2) {
      try {
        satrecMap.set(obj.object_id, twoline2satrec(obj.tle_line1, obj.tle_line2));
      } catch {
        // Explicit failure handled dynamically during evaluation & counted honestly
      }
    }
  }
  return {
    scenarioId,
    windowStartMs: Date.parse(windowStartUtc),
    objects,
    trajectories,
    satrecMap,
  };
}

export function evaluateScenarioFrame(
  loaded: LoadedScenarioPropagator,
  tOffsetS: number
): WorkerFrameSnapshot {
  const utcMs = loaded.windowStartMs + tOffsetS * 1000;
  const dt = new Date(utcMs);
  const gmst = gstime(dt);
  const states: Record<string, LiveObjectState> = {};
  let failedCount = 0;

  for (const obj of loaded.objects) {
    const satrec = loaded.satrecMap.get(obj.object_id);
    if (satrec) {
      try {
        const pv = propagate(satrec, dt);
        if (
          pv &&
          pv.position &&
          typeof pv.position !== "boolean" &&
          pv.velocity &&
          typeof pv.velocity !== "boolean"
        ) {
          const pos = pv.position;
          const vel = pv.velocity;
          if (
            Number.isFinite(pos.x) &&
            Number.isFinite(pos.y) &&
            Number.isFinite(pos.z) &&
            Number.isFinite(vel.x) &&
            Number.isFinite(vel.y) &&
            Number.isFinite(vel.z)
          ) {
            const ecf = eciToEcf(pos, gmst);
            const geo = eciToGeodetic(pos, gmst);
            const orbitalSpeedKmS = Math.hypot(vel.x, vel.y, vel.z);
            states[obj.object_id] = {
              objectId: obj.object_id,
              eciKm: [pos.x, pos.y, pos.z],
              ecefKm: [ecf.x, ecf.y, ecf.z],
              latDeg: radiansToDegrees(geo.latitude),
              lonDeg: radiansToDegrees(geo.longitude),
              altKm: geo.height,
              orbitalSpeedKmS,
              speedFrameLabel: "TEME/ECI inertial orbital speed",
            };
            continue;
          }
        }
      } catch {
        // fall through to precomputed fallback or failure count
      }
    }

    const pts = loaded.trajectories[obj.object_id];
    if (pts && pts.length >= 2) {
      const ecefKm = interpolateVec3(pts, tOffsetS, "ecef_km");
      const eciKm = interpolateVec3(pts, tOffsetS, "eci_km");
      const dtEps = 2.0;
      const tA = Math.max(0, tOffsetS - dtEps * 0.5);
      const tB = tA + dtEps;
      const eciA = interpolateVec3(pts, tA, "eci_km");
      const eciB = interpolateVec3(pts, tB, "eci_km");
      const orbitalSpeedKmS =
        Math.hypot(eciB[0] - eciA[0], eciB[1] - eciA[1], eciB[2] - eciA[2]) / dtEps;
      const { latDeg, lonDeg, altKm } = ecefToLatLonAltKm(ecefKm);
      states[obj.object_id] = {
        objectId: obj.object_id,
        eciKm,
        ecefKm,
        latDeg,
        lonDeg,
        altKm,
        orbitalSpeedKmS,
        speedFrameLabel: "J2000/ECI inertial orbital speed",
      };
    } else {
      failedCount += 1;
    }
  }

  return {
    tOffsetS,
    utc: dt.toISOString().replace(".000Z", "Z"),
    plottedCount: Object.keys(states).length,
    catalogCount: loaded.objects.length,
    failedCount,
    states,
  };
}

export function computeOrbitRingEcef(
  loaded: LoadedScenarioPropagator,
  objectId: string,
  centerOffsetS: number
): Array<[number, number, number]> {
  const obj = loaded.objects.find((o) => o.object_id === objectId);
  const satrec = loaded.satrecMap.get(objectId);
  const periodS = (obj?.orbital_period_min ?? 96) * 60;
  const spanS = Math.max(5400, Math.min(periodS * 1.05, 8400));
  const samples = 96;
  const out: Array<[number, number, number]> = [];

  if (satrec) {
    const startMs = loaded.windowStartMs + Math.max(0, centerOffsetS - spanS * 0.25) * 1000;
    const stepMs = (spanS / samples) * 1000;
    for (let i = 0; i <= samples; i++) {
      const dt = new Date(startMs + i * stepMs);
      const pv = propagate(satrec, dt);
      if (pv && pv.position && typeof pv.position !== "boolean") {
        const ecf = eciToEcf(pv.position, gstime(dt));
        if (Number.isFinite(ecf.x) && Number.isFinite(ecf.y) && Number.isFinite(ecf.z)) {
          out.push([ecf.x, ecf.y, ecf.z]);
        }
      }
    }
    if (out.length > 4) return out;
  }

  const pts = loaded.trajectories[objectId];
  if (!pts || pts.length === 0) return out;
  const slice = pts.slice(0, Math.min(pts.length, 95));
  return slice.map((p) => p.ecef_km);
}
