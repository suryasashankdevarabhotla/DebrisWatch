import {
  json2satrec,
  propagate,
  gstime,
  eciToEcf,
  type SatRec,
} from "satellite.js";
import type { Satellite, Frame } from "./world";

let records: (SatRec | null)[] = [];
self.onmessage = ({ data }: { data: { rows?: Satellite[]; time: number } }) => {
  if (data.rows)
    records = data.rows.map((row) => {
      try {
        return json2satrec(row);
      } catch {
        return null;
      }
    });
  const date = new Date(data.time),
    angle = gstime(date);
  const xyz = new Float64Array(records.length * 3).fill(NaN);
  const speed = new Float32Array(records.length).fill(NaN);
  let count = 0;
  records.forEach((rec, i) => {
    if (!rec) return;
    const state = propagate(rec, date);
    if (!state?.position || !state.velocity) return;
    const pt = eciToEcf(state.position, angle);
    if (!Number.isFinite(pt.x + pt.y + pt.z)) return;
    xyz.set([pt.x * 1000, pt.y * 1000, pt.z * 1000], 3 * i);
    speed[i] = Math.hypot(state.velocity.x, state.velocity.y, state.velocity.z);
    count++;
  });
  const frame: Frame = { xyz, speed, time: data.time, count };
  self.postMessage(frame, { transfer: [xyz.buffer, speed.buffer] });
};
