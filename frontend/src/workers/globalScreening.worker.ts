/**
 * Off-UI-thread Web Worker for Full-Catalogue Global Collision Screening (offline + custom TLE support).
 * Mirrors backend shell-pruned spatial voxel hashing + local TCA refinement with cooperative cancellation.
 */
import { json2satrec, propagate, twoline2satrec, type SatRec } from "satellite.js";
import type { Satellite } from "../engine/world";

const MU_EARTH = 398600.4418;

export interface WorkerScreeningStartMsg {
  type: "start";
  runId: number;
  rows: Satellite[];
  customTleText?: string;
  windowMinutes: number;
  thresholdKm: number;
  maxObjects?: number;
}

export interface WorkerCancelMsg {
  type: "cancel";
}

export interface WorkerEncounter {
  event_id: string;
  norad_a: number;
  norad_b: number;
  name_a: string;
  name_b: string;
  object_type_a: string;
  object_type_b: string;
  tca_utc: string;
  tca_offset_s: number;
  current_separation_km: number;
  min_separation_km: number;
  relative_speed_km_s: number;
  pc_status: "UNAVAILABLE";
  pc_label: string;
  screening_priority: "CRITICAL_REVIEW" | "ELEVATED_REVIEW" | "ROUTINE_WATCH";
}

export interface WorkerScreeningReport {
  screened_at_utc: string;
  window_minutes: number;
  threshold_km: number;
  window_validity_note: string;
  total_loaded_objects: number;
  valid_screened_objects: number;
  excluded_count: number;
  excluded_objects_sample: Array<{ object_id: string; name: string; reason: string }>;
  duplicates_removed: number;
  total_possible_pairs: number;
  covered_pairs: number;
  shell_pruned_pairs: number;
  spatial_hash_candidates: number;
  candidate_encounters_count: number;
  processing_ms: number;
  screening_coverage_pct: number;
  method: string;
  encounters: WorkerEncounter[];
}

interface ParsedSatItem {
  norad: number;
  name: string;
  type: string;
  sat: SatRec;
  rpKm: number;
  raKm: number;
}

let cancelledRunId = -1;
let activeRunId = 0;

function parseCustomTles(raw: string): Array<{ norad: number; name: string; sat: SatRec }> {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const out: Array<{ norad: number; name: string; sat: SatRec }> = [];
  for (let i = 0; i < lines.length; ) {
    if (lines[i].startsWith("1 ") && i + 1 < lines.length && lines[i + 1].startsWith("2 ")) {
      try {
        const sat = twoline2satrec(lines[i], lines[i + 1]);
        const norad = Number(lines[i].slice(2, 7).trim()) || 99900 + out.length;
        out.push({ norad, name: `CUSTOM-${norad}`, sat });
      } catch {
        // ignore invalid line
      }
      i += 2;
    } else if (i + 2 < lines.length && lines[i + 1].startsWith("1 ") && lines[i + 2].startsWith("2 ")) {
      try {
        const sat = twoline2satrec(lines[i + 1], lines[i + 2]);
        const norad = Number(lines[i + 1].slice(2, 7).trim()) || 99900 + out.length;
        out.push({ norad, name: lines[i], sat });
      } catch {
        // ignore invalid block
      }
      i += 3;
    } else {
      i += 1;
    }
  }
  return out;
}

function goldenMinSep(
  a: SatRec,
  b: SatRec,
  baseMs: number,
  loS: number,
  hiS: number
): { tS: number; distKm: number; relV: number } {
  const invPhi = (Math.sqrt(5) - 1) / 2;
  const evalDist = (tS: number): { dist: number; relV: number } => {
    const dt = new Date(baseMs + tS * 1000);
    const s1 = propagate(a, dt);
    const s2 = propagate(b, dt);
    if (!s1?.position || !s2?.position || !s1.velocity || !s2.velocity) {
      return { dist: 1e9, relV: 0 };
    }
    const dx = s2.position.x - s1.position.x;
    const dy = s2.position.y - s1.position.y;
    const dz = s2.position.z - s1.position.z;
    const dvx = s2.velocity.x - s1.velocity.x;
    const dvy = s2.velocity.y - s1.velocity.y;
    const dvz = s2.velocity.z - s1.velocity.z;
    return {
      dist: Math.hypot(dx, dy, dz),
      relV: Math.hypot(dvx, dvy, dvz),
    };
  };

  let lo = loS;
  let hi = hiS;
  let c = hi - invPhi * (hi - lo);
  let d = lo + invPhi * (hi - lo);
  let fc = evalDist(c).dist;
  let fd = evalDist(d).dist;
  for (let iter = 0; iter < 18; iter++) {
    if (fc < fd) {
      hi = d;
      d = c;
      fd = fc;
      c = hi - invPhi * (hi - lo);
      fc = evalDist(c).dist;
    } else {
      lo = c;
      c = d;
      fc = fd;
      d = lo + invPhi * (hi - lo);
      fd = evalDist(d).dist;
    }
  }
  const mid = (lo + hi) * 0.5;
  const finalEv = evalDist(mid);
  return { tS: mid, distKm: finalEv.dist, relV: finalEv.relV };
}

self.onmessage = ({ data }: MessageEvent<WorkerScreeningStartMsg | WorkerCancelMsg>) => {
  if (data.type === "cancel") {
    cancelledRunId = activeRunId;
    return;
  }

  const runId = data.runId;
  activeRunId = runId;
  const tStart = performance.now();

  const seenNorad = new Set<number>();
  const items: ParsedSatItem[] = [];
  const excluded: Array<{ object_id: string; name: string; reason: string }> = [];
  let dups = 0;

  for (const r of data.rows) {
    const nid = Number(r.NORAD_CAT_ID);
    if (!Number.isFinite(nid)) {
      excluded.push({ object_id: "UNKNOWN", name: String(r.OBJECT_NAME ?? "?"), reason: "Missing NORAD_CAT_ID" });
      continue;
    }
    if (seenNorad.has(nid)) {
      dups += 1;
      continue;
    }
    seenNorad.add(nid);
    try {
      const sat = json2satrec(r);
      const mm = Number(r.MEAN_MOTION) || 15.0;
      const ecc = Math.max(0, Math.min(0.99, Number(r.ECCENTRICITY) || 0));
      if (mm <= 0.05) throw new Error("Invalid mean motion <= 0.05");
      const nRad = (mm * 2 * Math.PI) / 86400;
      const aKm = Math.cbrt(MU_EARTH / (nRad * nRad));
      items.push({
        norad: nid,
        name: String(r.OBJECT_NAME || `NORAD ${nid}`),
        type: String((r as unknown as Record<string, unknown>).OBJECT_TYPE || "CATALOG"),
        sat,
        rpKm: aKm * (1 - ecc) - 65,
        raKm: aKm * (1 + ecc) + 65,
      });
    } catch (err) {
      excluded.push({
        object_id: String(nid),
        name: String(r.OBJECT_NAME || nid),
        reason: err instanceof Error ? err.message : "OMM init failure",
      });
    }
    if (data.maxObjects && items.length >= data.maxObjects) break;
  }

  if (data.customTleText && data.customTleText.trim()) {
    for (const c of parseCustomTles(data.customTleText)) {
      if (seenNorad.has(c.norad)) {
        dups += 1;
        continue;
      }
      seenNorad.add(c.norad);
      const aKm = 6850;
      items.push({
        norad: c.norad,
        name: c.name,
        type: "CUSTOM_TLE",
        sat: c.sat,
        rpKm: aKm * 0.85,
        raKm: aKm * 1.15,
      });
    }
  }

  const totalLoaded = items.length + excluded.length;
  const durationS = data.windowMinutes * 60;
  const coarseStepS = durationS <= 3600 ? 60 : durationS <= 21600 ? 120 : 180;
  const nSteps = Math.max(2, Math.ceil(durationS / coarseStepS) + 1);
  const actualStep = durationS / (nSteps - 1);
  const refMs = Date.now();

  // Propagate and drop objects failing SGP4 inside horizon
  const validItems: ParsedSatItem[] = [];
  const flatPos: Float32Array[] = [];
  for (let idx = 0; idx < items.length; idx++) {
    if (cancelledRunId === runId) return;
    if (idx % 450 === 0) {
      self.postMessage({
        type: "progress",
        runId,
        pct: Math.round((idx / Math.max(1, items.length)) * 45),
        stage: `Propagating catalogue (${idx}/${items.length})`,
      });
    }
    const it = items[idx];
    const coords = new Float32Array(nSteps * 3);
    let ok = true;
    for (let k = 0; k < nSteps; k++) {
      const dt = new Date(refMs + k * actualStep * 1000);
      const st = propagate(it.sat, dt);
      if (
        !st?.position ||
        !Number.isFinite(st.position.x) ||
        !Number.isFinite(st.position.y) ||
        !Number.isFinite(st.position.z)
      ) {
        ok = false;
        break;
      }
      coords[k * 3] = st.position.x;
      coords[k * 3 + 1] = st.position.y;
      coords[k * 3 + 2] = st.position.z;
    }
    if (ok) {
      validItems.push(it);
      flatPos.push(coords);
    } else {
      excluded.push({ object_id: String(it.norad), name: it.name, reason: "SGP4 propagation error in window" });
    }
  }

  const nValid = validItems.length;
  const totalPairs = Math.floor((nValid * (nValid - 1)) / 2);
  const cellKm = data.thresholdKm + 16.5 * (0.5 * actualStep) + 45;
  const candidateSteps = new Map<string, number>();

  for (let k = 0; k < nSteps; k++) {
    if (cancelledRunId === runId) return;
    self.postMessage({
      type: "progress",
      runId,
      pct: 45 + Math.round(((k + 1) / nSteps) * 40),
      stage: `Spatial voxel scan (${k + 1}/${nSteps})`,
    });

    const buckets = new Map<string, number[]>();
    for (let i = 0; i < nValid; i++) {
      const p = flatPos[i];
      const x = p[k * 3];
      const y = p[k * 3 + 1];
      const z = p[k * 3 + 2];
      const cx = Math.floor(x / cellKm);
      const cy = Math.floor(y / cellKm);
      const cz = Math.floor(z / cellKm);
      const key = `${cx},${cy},${cz}`;
      let arr = buckets.get(key);
      if (!arr) {
        arr = [];
        buckets.set(key, arr);
      }
      arr.push(i);
    }

    for (const [key, idxs] of buckets) {
      const [cx, cy, cz] = key.split(",").map(Number);
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dz = -1; dz <= 1; dz++) {
            const nKey = `${cx + dx},${cy + dy},${cz + dz}`;
            if (nKey < key) continue;
            const other = buckets.get(nKey);
            if (!other) continue;
            const same = nKey === key;
            for (let ai = 0; ai < idxs.length; ai++) {
              const i = idxs[ai];
              const startB = same ? ai + 1 : 0;
              const xi = flatPos[i][k * 3];
              const yi = flatPos[i][k * 3 + 1];
              const zi = flatPos[i][k * 3 + 2];
              for (let bi = startB; bi < other.length; bi++) {
                const j = other[bi];
                if (i === j) continue;
                const ii = i < j ? i : j;
                const jj = i < j ? j : i;
                if (
                  validItems[ii].rpKm > validItems[jj].raKm + data.thresholdKm ||
                  validItems[jj].rpKm > validItems[ii].raKm + data.thresholdKm
                ) {
                  continue;
                }
                const d = Math.hypot(
                  flatPos[j][k * 3] - xi,
                  flatPos[j][k * 3 + 1] - yi,
                  flatPos[j][k * 3 + 2] - zi
                );
                if (d <= cellKm) {
                  const pKey = `${ii}:${jj}`;
                  if (!candidateSteps.has(pKey)) {
                    candidateSteps.set(pKey, k);
                  }
                }
              }
            }
          }
        }
      }
    }
  }

  self.postMessage({
    type: "progress",
    runId,
    pct: 88,
    stage: `Refining ${candidateSteps.size} candidate pairs...`,
  });

  const encounters: WorkerEncounter[] = [];
  for (const [pKey, bestK] of candidateSteps) {
    if (cancelledRunId === runId) return;
    const [iiStr, jjStr] = pKey.split(":");
    const i = Number(iiStr);
    const j = Number(jjStr);
    const loS = Math.max(0, (bestK - 1) * actualStep);
    const hiS = Math.min(durationS, (bestK + 1) * actualStep);
    const refined = goldenMinSep(validItems[i].sat, validItems[j].sat, refMs, loS, hiS);
    if (refined.distKm <= data.thresholdKm) {
      const r0Sep = Math.hypot(
        flatPos[j][0] - flatPos[i][0],
        flatPos[j][1] - flatPos[i][1],
        flatPos[j][2] - flatPos[i][2]
      );
      const tcaIso = new Date(refMs + refined.tS * 1000).toISOString().replace(".000Z", "Z");
      const na = validItems[i].norad;
      const nb = validItems[j].norad;
      encounters.push({
        event_id: `global-${Math.min(na, nb)}-${Math.max(na, nb)}-${tcaIso}`,
        norad_a: na,
        norad_b: nb,
        name_a: validItems[i].name,
        name_b: validItems[j].name,
        object_type_a: validItems[i].type,
        object_type_b: validItems[j].type,
        tca_utc: tcaIso,
        tca_offset_s: Math.round(refined.tS * 100) / 100,
        current_separation_km: Math.round(r0Sep * 1000) / 1000,
        min_separation_km: Math.round(refined.distKm * 10000) / 10000,
        relative_speed_km_s: Math.round(refined.relV * 1000) / 1000,
        pc_status: "UNAVAILABLE",
        pc_label: "Pc unavailable (public GP/TLE elements lack covariance & HBR)",
        screening_priority:
          refined.distKm <= 1.0 ? "CRITICAL_REVIEW" : refined.distKm <= 5.0 ? "ELEVATED_REVIEW" : "ROUTINE_WATCH",
      });
    }
  }

  encounters.sort((a, b) => a.min_separation_km - b.min_separation_km || a.tca_offset_s - b.tca_offset_s);
  const elapsedMs = Math.round((performance.now() - tStart) * 100) / 100;

  const report: WorkerScreeningReport = {
    screened_at_utc: new Date(refMs).toISOString(),
    window_minutes: data.windowMinutes,
    threshold_km: data.thresholdKm,
    window_validity_note:
      data.windowMinutes <= 360
        ? "Valid short/medium-term SGP4 horizon for current GP snapshot."
        : "Longer 12h-24h SGP4 predictions accumulate drag drift; verify element freshness.",
    total_loaded_objects: totalLoaded,
    valid_screened_objects: nValid,
    excluded_count: excluded.length,
    excluded_objects_sample: excluded.slice(0, 20),
    duplicates_removed: dups,
    total_possible_pairs: totalPairs,
    covered_pairs: totalPairs,
    shell_pruned_pairs: Math.max(0, totalPairs - candidateSteps.size),
    spatial_hash_candidates: candidateSteps.size,
    candidate_encounters_count: encounters.length,
    processing_ms: elapsedMs,
    screening_coverage_pct: totalPairs > 0 ? 100 : 0,
    method: "Worker Offline Spatial Voxel Hash + Golden-Section TCA Refinement",
    encounters: encounters.slice(0, 150),
  };

  self.postMessage({ type: "done", runId, report });
};
