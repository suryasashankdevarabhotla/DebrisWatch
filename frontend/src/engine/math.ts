import type { SeparationSeriesPoint, TrajectoryPoint } from "../types/api";

export function findBracketIndex(points: Array<{ t_offset_s: number }>, tOffsetS: number): number {
  let lo = 0;
  let hi = points.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].t_offset_s <= tOffsetS) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return lo;
}

/** Smooth Catmull-Rom spline interpolation along sampled orbital positions (preserves curvature). */
export function interpolateVec3(
  points: TrajectoryPoint[],
  tOffsetS: number,
  key: "eci_km" | "ecef_km"
): [number, number, number] {
  if (points.length === 0) return [0, 0, 0];
  if (tOffsetS <= points[0].t_offset_s) return [...points[0][key]];
  const last = points.length - 1;
  if (tOffsetS >= points[last].t_offset_s) return [...points[last][key]];

  const i1 = findBracketIndex(points, tOffsetS);
  const i2 = Math.min(last, i1 + 1);
  const dt = points[i2].t_offset_s - points[i1].t_offset_s;
  const u = dt > 1e-9 ? (tOffsetS - points[i1].t_offset_s) / dt : 0;

  const i0 = Math.max(0, i1 - 1);
  const i3 = Math.min(last, i2 + 1);
  const p0 = points[i0][key];
  const p1 = points[i1][key];
  const p2 = points[i2][key];
  const p3 = points[i3][key];

  const u2 = u * u;
  const u3 = u2 * u;

  const out: [number, number, number] = [0, 0, 0];
  for (let axis = 0; axis < 3; axis++) {
    const v0 = p0[axis];
    const v1 = p1[axis];
    const v2 = p2[axis];
    const v3 = p3[axis];
    out[axis] =
      0.5 *
      (2 * v1 +
        (-v0 + v2) * u +
        (2 * v0 - 5 * v1 + 4 * v2 - v3) * u2 +
        (-v0 + 3 * v1 - 3 * v2 + v3) * u3);
  }
  return out;
}

export function interpolateSeparationKm(
  series: SeparationSeriesPoint[],
  tOffsetS: number
): number | null {
  if (series.length === 0) return null;
  if (tOffsetS <= series[0].t_offset_s) return series[0].distance_km;
  const last = series.length - 1;
  if (tOffsetS >= series[last].t_offset_s) return series[last].distance_km;
  const i = findBracketIndex(series, tOffsetS);
  const a = series[i];
  const b = series[i + 1];
  const dt = b.t_offset_s - a.t_offset_s;
  const u = dt > 1e-9 ? (tOffsetS - a.t_offset_s) / dt : 0;
  return a.distance_km + (b.distance_km - a.distance_km) * u;
}

export function ecefToLatLonAltKm(ecefKm: [number, number, number]): {
  latDeg: number;
  lonDeg: number;
  altKm: number;
} {
  const [x, y, z] = ecefKm;
  const r = Math.hypot(x, y, z);
  const lonDeg = (Math.atan2(y, x) * 180) / Math.PI;
  const latDeg = (Math.asin(Math.max(-1, Math.min(1, z / Math.max(1e-9, r)))) * 180) / Math.PI;
  const altKm = r - 6378.137;
  return { latDeg, lonDeg, altKm };
}

/** Approximate solar sub-point (lat, lon in degrees) for 2D daylight/night terminator shading. */
export function solarSubpointDeg(utcMs: number): { latDeg: number; lonDeg: number } {
  const daysSinceJ2000 = utcMs / 86400000 - 10957.5;
  const meanAnomaly = ((357.529 + 0.98560028 * daysSinceJ2000) * Math.PI) / 180;
  const eclipticLon =
    ((280.459 + 0.98564736 * daysSinceJ2000 + 1.915 * Math.sin(meanAnomaly) + 0.02 * Math.sin(2 * meanAnomaly)) *
      Math.PI) /
    180;
  const obliquity = (23.439 * Math.PI) / 180;
  const dec = Math.asin(Math.sin(obliquity) * Math.sin(eclipticLon));
  const d = new Date(utcMs);
  const utcHours = d.getUTCHours() + d.getUTCMinutes() / 60 + d.getUTCSeconds() / 3600;
  let lonDeg = (12 - utcHours) * 15;
  while (lonDeg > 180) lonDeg -= 360;
  while (lonDeg < -180) lonDeg += 360;
  return { latDeg: (dec * 180) / Math.PI, lonDeg };
}

export function formatUtcTime(baseUtcIso: string, offsetS: number): string {
  const ms = Date.parse(baseUtcIso) + offsetS * 1000;
  return new Date(ms).toISOString().replace(".000Z", "Z");
}

export function formatClockShort(baseUtcIso: string, offsetS: number): string {
  const ms = Date.parse(baseUtcIso) + offsetS * 1000;
  return new Date(ms).toISOString().slice(11, 19) + " UTC";
}

export function formatLocalTimeWithTz(utcIso: string): string {
  const ms = Date.parse(utcIso);
  if (!Number.isFinite(ms)) return "Unknown local time";
  try {
    return new Intl.DateTimeFormat(undefined, {
      year: "numeric",
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      timeZoneName: "short",
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toLocaleString();
  }
}

export function formatDataAge(utcIso: string, referenceMs: number = Date.now()): string {
  const ts = Date.parse(utcIso);
  if (!Number.isFinite(ts)) return "Age unknown";
  const diffH = Math.max(0, (referenceMs - ts) / 3600000);
  if (diffH < 1) return `${Math.round(diffH * 60)} min old`;
  if (diffH < 48) return `${diffH.toFixed(1)} h old`;
  let days = Math.floor(diffH / 24);
  let remH = Math.round(diffH % 24);
  if (remH === 24) {
    days += 1;
    remH = 0;
  }
  return `${days} d ${remH} h old`;
}

export function formatDurationUnsigned(seconds: number): string {
  const abs = Math.abs(Math.round(seconds));
  const h = Math.floor(abs / 3600);
  const m = Math.floor((abs % 3600) / 60);
  const s = abs % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function formatDurationSigned(deltaS: number): string {
  if (Math.abs(Math.round(deltaS)) === 0) return "00:00:00";
  const sign = deltaS < 0 ? "-" : "+";
  return `${sign}${formatDurationUnsigned(deltaS)}`;
}

export function detectWebGLSupport(): boolean {
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get("mode") === "2d") return false;
    const canvas = document.createElement("canvas");
    const gl =
      canvas.getContext("webgl2", { failIfMajorPerformanceCaveat: false }) ||
      canvas.getContext("webgl", { failIfMajorPerformanceCaveat: false });
    return Boolean(gl);
  } catch {
    return false;
  }
}
