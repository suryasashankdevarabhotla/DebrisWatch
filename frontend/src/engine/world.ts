import type { OMMJsonObject } from "satellite.js";
import { apiUrl } from "./apiConfig";

export type Satellite = OMMJsonObject;
export type WorldEvent = {
  a: number;
  b: number;
  nameA: string;
  nameB: string;
  utc: string;
  km: number;
  speed: number;
};
export type Snapshot<T> = { captured: string; source: string; rows: T[] };
export type Frame = {
  xyz: Float64Array;
  speed: Float32Array;
  time: number;
  count: number;
};

export async function readWorld<T>(
  kind: string,
  signal: AbortSignal,
): Promise<Snapshot<T>> {
  for (const path of [apiUrl(`/api/v1/world/${kind}`), `/data/world-${kind}.json`]) {
    try {
      const response = await fetch(path, { signal });
      if (response.ok) {
        const data = await response.json();
        if (
          Array.isArray(data.rows) &&
          Number.isFinite(Date.parse(data.captured))
        )
          return data;
      }
    } catch (error) {
      if (signal.aborted) throw error;
    }
  }
  throw new Error(`World ${kind} unavailable`);
}
export function intervalText(seconds: number) {
  const n = Math.round(Math.abs(seconds));
  const h = Math.floor(n / 3600),
    m = Math.floor((n % 3600) / 60);
  return `${h}h ${m}m ${n % 60}s`;
}
