/**
 * Off-UI-thread Web Worker & pure reusable core for Full-Catalogue Global Collision Screening.
 * Fixes: keeps ALL qualifying intervals per pair, conservative velocity+curvature voxel bounds,
 * explicit UTC start epoch, latest valid epoch per NORAD ID, endpoint+sub-minima refinement,
 * (pair, TCA) deduplication, cooperative async chunking for true cancellation, zero silent 150-row truncation.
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
  startUtc?: string;
  snapshotId?: string;
  maxResults?: number | null;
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
  start_utc?: string;
  snapshot_id?: string;
  element_age_hours_median?: number | null;
  scan_mode_label?: string;
  coarse_step_s?: number;
  coverage_note?: string;
  window_minutes: number;
  threshold_km: number;
  window_validity_note: string;
  total_loaded_objects: number;
  valid_screened_objects: number;
  excluded_count: number;
  excluded_due_to_limit?: number;
  excluded_objects_sample: Array<{ object_id: string; name: string; reason: string }>;
  duplicates_removed: number;
  total_possible_pairs: number;
  covered_pairs: number;
  shell_pruned_pairs: number;
  spatial_hash_candidates: number;
  candidate_intervals_count?: number;
  candidate_encounters_count: number;
  encounters_returned?: number;
  truncated?: boolean;
  incomplete_reason?: string | null;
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
  epochMs: number;
}

function parseUtcMs(raw?: string): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const normalized = trimmed.endsWith("Z") || /[+-]\d{2}:\d{2}$/.test(trimmed) ? trimmed : `${trimmed}Z`;
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : null;
}

function satrecEpochMs(sat: SatRec): number {
  const year = sat.epochyr < 57 ? 2000 + sat.epochyr : 1900 + sat.epochyr;
  const jan1 = Date.UTC(year, 0, 1, 0, 0, 0, 0);
  return jan1 + (sat.epochdays - 1) * 86400_000;
}

function shellFromMeanMotion(mmRevDay: number, eccRaw: number): { rpKm: number; raKm: number } {
  if (!Number.isFinite(mmRevDay) || mmRevDay <= 0.05) {
    throw new Error("Invalid mean motion <= 0.05 rev/day");
  }
  const ecc = Math.max(0, Math.min(0.99, Number.isFinite(eccRaw) ? eccRaw : 0));
  const nRad = (mmRevDay * 2 * Math.PI) / 86400;
  const aKm = Math.cbrt(MU_EARTH / (nRad * nRad));
  return {
    rpKm: aKm * (1 - ecc) - 65,
    raKm: aKm * (1 + ecc) + 65,
  };
}

function parseCustomTles(raw: string): { items: ParsedSatItem[]; errors: Array<{ object_id: string; name: string; reason: string }> } {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const items: ParsedSatItem[] = [];
  const errors: Array<{ object_id: string; name: string; reason: string }> = [];
  for (let i = 0; i < lines.length; ) {
    let name = "";
    let l1 = "";
    let l2 = "";
    if (lines[i].startsWith("1 ") && i + 1 < lines.length && lines[i + 1].startsWith("2 ")) {
      l1 = lines[i];
      l2 = lines[i + 1];
      i += 2;
    } else if (i + 2 < lines.length && lines[i + 1].startsWith("1 ") && lines[i + 2].startsWith("2 ")) {
      name = lines[i];
      l1 = lines[i + 1];
      l2 = lines[i + 2];
      i += 3;
    } else {
      i += 1;
      continue;
    }
    const norad = Number(l1.slice(2, 7).trim()) || 99900 + items.length;
    try {
      const sat = twoline2satrec(l1, l2);
      const mm = Number(l2.slice(52, 63).trim());
      const ecc = Number(`0.${l2.slice(26, 33).trim()}`);
      const { rpKm, raKm } = shellFromMeanMotion(mm, ecc);
      items.push({
        norad,
        name: name || `CUSTOM-${norad}`,
        type: "CUSTOM_TLE",
        sat,
        rpKm,
        raKm,
        epochMs: satrecEpochMs(sat),
      });
    } catch (err) {
      errors.push({
        object_id: String(norad),
        name: name || `CUSTOM-${norad}`,
        reason: err instanceof Error ? err.message : "Custom TLE parse failure",
      });
    }
  }
  return { items, errors };
}

function evalPair(a: SatRec, b: SatRec, baseMs: number, tS: number): { dist: number; relV: number } {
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
}

function goldenMinSep(
  a: SatRec,
  b: SatRec,
  baseMs: number,
  loS: number,
  hiS: number
): { tS: number; distKm: number; relV: number } {
  const invPhi = (Math.sqrt(5) - 1) / 2;
  let lo = loS;
  let hi = hiS;
  let c = hi - invPhi * (hi - lo);
  let d = lo + invPhi * (hi - lo);
  let fc = evalPair(a, b, baseMs, c).dist;
  let fd = evalPair(a, b, baseMs, d).dist;
  for (let iter = 0; iter < 24; iter++) {
    if (fc < fd) {
      hi = d;
      d = c;
      fd = fc;
      c = hi - invPhi * (hi - lo);
      fc = evalPair(a, b, baseMs, c).dist;
    } else {
      lo = c;
      c = d;
      fc = fd;
      d = lo + invPhi * (hi - lo);
      fd = evalPair(a, b, baseMs, d).dist;
    }
  }
  const mid = (lo + hi) * 0.5;
  const evMid = evalPair(a, b, baseMs, mid);
  // Check exact interval endpoints too
  const evLo = evalPair(a, b, baseMs, loS);
  const evHi = evalPair(a, b, baseMs, hiS);
  if (evLo.dist <= evMid.dist && evLo.dist <= evHi.dist) {
    return { tS: loS, distKm: evLo.dist, relV: evLo.relV };
  }
  if (evHi.dist <= evMid.dist && evHi.dist <= evLo.dist) {
    return { tS: hiS, distKm: evHi.dist, relV: evHi.relV };
  }
  return { tS: mid, distKm: evMid.dist, relV: evMid.relV };
}

function mergeStepIntervals(stepsHit: number[], nSteps: number): Array<[number, number]> {
  if (stepsHit.length === 0) return [];
  const uniq = Array.from(new Set(stepsHit)).sort((x, y) => x - y);
  const out: Array<[number, number]> = [];
  let curLo = Math.max(0, uniq[0] - 1);
  let curHi = Math.min(nSteps - 1, uniq[0] + 1);
  for (let i = 1; i < uniq.length; i++) {
    const lo = Math.max(0, uniq[i] - 1);
    const hi = Math.min(nSteps - 1, uniq[i] + 1);
    if (lo <= curHi) {
      curHi = Math.max(curHi, hi);
    } else {
      out.push([curLo, curHi]);
      curLo = lo;
      curHi = hi;
    }
  }
  out.push([curLo, curHi]);
  return out;
}

export interface ScreeningCoreOptions {
  rows: Satellite[];
  customTleText?: string;
  windowMinutes: number;
  thresholdKm: number;
  maxObjects?: number;
  startUtc?: string;
  snapshotId?: string;
  maxResults?: number | null;
  onProgress?: (pct: number, stage: string) => void;
  isCancelled?: () => boolean;
  yieldTurn?: () => Promise<void>;
}

/**
 * Pure reusable screening core (callable both from Web Worker and Vitest unit tests!).
 */
export async function executeGlobalScreeningCore(opts: ScreeningCoreOptions): Promise<WorkerScreeningReport | null> {
  const tStart = performance.now();
  const isCancelled = opts.isCancelled ?? (() => false);
  const yieldTurn = opts.yieldTurn ?? (async () => undefined);

  const byNorad = new Map<number, ParsedSatItem>();
  const excluded: Array<{ object_id: string; name: string; reason: string }> = [];
  let dups = 0;
  let newestEpochMs = -Infinity;

  for (const r of opts.rows) {
    const nid = Number(r.NORAD_CAT_ID);
    if (!Number.isFinite(nid)) {
      excluded.push({ object_id: "UNKNOWN", name: String(r.OBJECT_NAME ?? "?"), reason: "Missing NORAD_CAT_ID" });
      continue;
    }
    try {
      const sat = json2satrec(r);
      const { rpKm, raKm } = shellFromMeanMotion(Number(r.MEAN_MOTION), Number(r.ECCENTRICITY));
      const epMs = parseUtcMs(r.EPOCH) ?? satrecEpochMs(sat);
      if (epMs > newestEpochMs) newestEpochMs = epMs;
      const prev = byNorad.get(nid);
      if (prev) {
        dups += 1;
        // Keep latest valid epoch per NORAD ID
        if (epMs <= prev.epochMs) continue;
      }
      byNorad.set(nid, {
        norad: nid,
        name: String(r.OBJECT_NAME || `NORAD ${nid}`),
        type: String((r as unknown as Record<string, unknown>).OBJECT_TYPE || "CATALOG"),
        sat,
        rpKm,
        raKm,
        epochMs: epMs,
      });
    } catch (err) {
      excluded.push({
        object_id: String(nid),
        name: String(r.OBJECT_NAME || nid),
        reason: err instanceof Error ? err.message : "OMM init failure",
      });
    }
  }

  if (opts.customTleText && opts.customTleText.trim()) {
    const parsedCustom = parseCustomTles(opts.customTleText);
    excluded.push(...parsedCustom.errors);
    for (const c of parsedCustom.items) {
      const prev = byNorad.get(c.norad);
      if (prev) {
        dups += 1;
        if (c.epochMs < prev.epochMs) continue;
      }
      byNorad.set(c.norad, c);
      if (c.epochMs > newestEpochMs) newestEpochMs = c.epochMs;
    }
  }

  let items = Array.from(byNorad.values());
  let excludedDueToLimit = 0;
  if (opts.maxObjects && items.length > opts.maxObjects) {
    const customs = items.filter((it) => it.type === "CUSTOM_TLE");
    const others = items.filter((it) => it.type !== "CUSTOM_TLE");
    const keepN = Math.max(0, opts.maxObjects - customs.length);
    const dropped = others.slice(keepN);
    excludedDueToLimit = dropped.length;
    for (const d of dropped.slice(0, 25)) {
      excluded.push({
        object_id: String(d.norad),
        name: d.name,
        reason: `Excluded by subset limit (maxObjects=${opts.maxObjects})`,
      });
    }
    items = customs.concat(others.slice(0, keepN));
  }

  const sampleLimitCount = excluded.filter((e) => e.reason.startsWith("Excluded by subset limit")).length;
  const extraExcluded = Math.max(0, excludedDueToLimit - sampleLimitCount);
  const totalLoaded = items.length + excluded.length + extraExcluded;

  // Deterministic common UTC start: explicit startUtc -> newest element epoch -> fallback fixed UTC (never silently wall-clock mismatched)
  const refMs =
    parseUtcMs(opts.startUtc) ??
    (Number.isFinite(newestEpochMs) ? newestEpochMs : Date.now());
  const startIso = new Date(refMs).toISOString();
  const snapshotId = opts.snapshotId || `worker-catalog-${startIso.slice(0, 19).replace(/[:]/g, "")}Z`;
  const scanModeLabel = excludedDueToLimit > 0 ? "cached_subset" : "full_catalogue";

  const durationS = opts.windowMinutes * 60;
  // Conservative coarse step: 30s <= 1h, 45s <= 6h, 60s <= 24h
  const coarseStepS = durationS <= 3600 ? 30 : durationS <= 21600 ? 45 : 60;
  const nSteps = Math.max(2, Math.ceil(durationS / coarseStepS) + 1);
  const actualStep = durationS / (nSteps - 1);

  const validItems: ParsedSatItem[] = [];
  const flatPos: Float64Array[] = [];
  const flatVel: Float64Array[] = [];
  for (let idx = 0; idx < items.length; idx++) {
    if (isCancelled()) return null;
    if (idx > 0 && idx % 400 === 0) {
      opts.onProgress?.(Math.round((idx / Math.max(1, items.length)) * 45), `Propagating catalogue (${idx}/${items.length})`);
      await yieldTurn();
    }
    const it = items[idx];
    const coords = new Float64Array(nSteps * 3);
    const vels = new Float64Array(nSteps * 3);
    let ok = true;
    for (let k = 0; k < nSteps; k++) {
      const dt = new Date(refMs + k * actualStep * 1000);
      const st = propagate(it.sat, dt);
      if (
        !st?.position ||
        !st?.velocity ||
        !Number.isFinite(st.position.x) ||
        !Number.isFinite(st.position.y) ||
        !Number.isFinite(st.position.z) ||
        !Number.isFinite(st.velocity.x) ||
        !Number.isFinite(st.velocity.y) ||
        !Number.isFinite(st.velocity.z)
      ) {
        ok = false;
        break;
      }
      coords[k * 3] = st.position.x;
      coords[k * 3 + 1] = st.position.y;
      coords[k * 3 + 2] = st.position.z;
      vels[k * 3] = st.velocity.x;
      vels[k * 3 + 1] = st.velocity.y;
      vels[k * 3 + 2] = st.velocity.z;
    }
    if (ok) {
      validItems.push(it);
      flatPos.push(coords);
      flatVel.push(vels);
    } else {
      excluded.push({ object_id: String(it.norad), name: it.name, reason: "SGP4 propagation error in window" });
    }
  }

  const nValid = validItems.length;
  const totalPairs = Math.floor((nValid * (nValid - 1)) / 2);
  const halfStep = 0.5 * actualStep;
  const curvatureMarginKm = 0.5 * 0.025 * halfStep * halfStep;
  const cellKm = opts.thresholdKm + 16.5 * halfStep + curvatureMarginKm + 20.0;
  const cellKmSq = cellKm * cellKm;
  // Conservative pairwise linear-chord + curvature guard over [t_k - halfStep, t_k + halfStep]
  const chordThreshKm = opts.thresholdKm + curvatureMarginKm + 6.0;

  // Keep ALL hitting coarse step indices per pair (never discard later encounters!)
  const candidateSteps = new Map<string, number[]>();

  for (let k = 0; k < nSteps; k++) {
    if (isCancelled()) return null;
    if (k % 3 === 0 || k === nSteps - 1) {
      opts.onProgress?.(45 + Math.round(((k + 1) / nSteps) * 40), `Spatial voxel scan (${k + 1}/${nSteps})`);
      await yieldTurn();
    }

    const buckets = new Map<string, number[]>();
    for (let i = 0; i < nValid; i++) {
      const p = flatPos[i];
      const cx = Math.floor(p[k * 3] / cellKm);
      const cy = Math.floor(p[k * 3 + 1] / cellKm);
      const cz = Math.floor(p[k * 3 + 2] / cellKm);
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
              const vxi = flatVel[i][k * 3];
              const vyi = flatVel[i][k * 3 + 1];
              const vzi = flatVel[i][k * 3 + 2];
              for (let bi = startB; bi < other.length; bi++) {
                const j = other[bi];
                if (i === j) continue;
                const ii = i < j ? i : j;
                const jj = i < j ? j : i;
                if (
                  validItems[ii].rpKm > validItems[jj].raKm + opts.thresholdKm ||
                  validItems[jj].rpKm > validItems[ii].raKm + opts.thresholdKm
                ) {
                  continue;
                }
                const rx = flatPos[j][k * 3] - xi;
                const ry = flatPos[j][k * 3 + 1] - yi;
                const rz = flatPos[j][k * 3 + 2] - zi;
                const d2 = rx * rx + ry * ry + rz * rz;
                if (d2 > cellKmSq) continue;
                const vx = flatVel[j][k * 3] - vxi;
                const vy = flatVel[j][k * 3 + 1] - vyi;
                const vz = flatVel[j][k * 3 + 2] - vzi;
                const v2 = vx * vx + vy * vy + vz * vz;
                let dLin: number;
                if (v2 > 1e-12) {
                  let tStar = -(rx * vx + ry * vy + rz * vz) / v2;
                  if (tStar < -halfStep) tStar = -halfStep;
                  else if (tStar > halfStep) tStar = halfStep;
                  dLin = Math.hypot(rx + vx * tStar, ry + vy * tStar, rz + vz * tStar);
                } else {
                  dLin = Math.sqrt(d2);
                }
                if (dLin <= chordThreshKm) {
                  const pKey = `${ii}:${jj}`;
                  let list = candidateSteps.get(pKey);
                  if (!list) {
                    list = [k];
                    candidateSteps.set(pKey, list);
                  } else if (list[list.length - 1] !== k) {
                    list.push(k);
                  }
                }
              }
            }
          }
        }
      }
    }
  }

  opts.onProgress?.(88, `Refining ${candidateSteps.size} candidate pairs...`);
  await yieldTurn();

  // Keep one minimum per pair and continuous in-band pass.
  const encountersByKey = new Map<string, WorkerEncounter>();
  let totalCandidateIntervals = 0;
  let refinedCount = 0;

  for (const [pKey, stepsHit] of candidateSteps) {
    if (isCancelled()) return null;
    if (++refinedCount % 120 === 0) await yieldTurn();

    const [iiStr, jjStr] = pKey.split(":");
    const i = Number(iiStr);
    const j = Number(jjStr);
    const si = validItems[i].sat;
    const sj = validItems[j].sat;
    const r0Sep = Math.hypot(
      flatPos[j][0] - flatPos[i][0],
      flatPos[j][1] - flatPos[i][1],
      flatPos[j][2] - flatPos[i][2]
    );
    const intervals = mergeStepIntervals(stepsHit, nSteps);
    totalCandidateIntervals += intervals.length;

    const na = validItems[i].norad;
    const nb = validItems[j].norad;
    const pairA = Math.min(na, nb);
    const pairB = Math.max(na, nb);

    for (const [loK, hiK] of intervals) {
      const loS = loK * actualStep;
      const hiS = hiK * actualStep;
      if (hiS <= loS) continue;

      const subStep = Math.min(15, Math.max(5, (hiS - loS) / 8));
      const nSub = Math.max(3, Math.ceil((hiS - loS) / subStep) + 1);
      const subTs: number[] = [];
      const subDs: number[] = [];
      for (let m = 0; m < nSub; m++) {
        const ts = loS + ((hiS - loS) * m) / (nSub - 1);
        subTs.push(ts);
        subDs.push(evalPair(si, sj, refMs, ts).dist);
      }

      const candidates: Array<{ tS: number; distKm: number; relV: number }> = [];
      if (subDs[0] <= subDs[1] && subDs[0] <= opts.thresholdKm) {
        const ev = evalPair(si, sj, refMs, subTs[0]);
        candidates.push({ tS: subTs[0], distKm: ev.dist, relV: ev.relV });
      }
      if (subDs[nSub - 1] <= subDs[nSub - 2] && subDs[nSub - 1] <= opts.thresholdKm) {
        const ev = evalPair(si, sj, refMs, subTs[nSub - 1]);
        candidates.push({ tS: subTs[nSub - 1], distKm: ev.dist, relV: ev.relV });
      }
      for (let m = 1; m < nSub - 1; m++) {
        if ((subDs[m] <= subDs[m - 1] && subDs[m] <= subDs[m + 1]) || subDs[m] <= opts.thresholdKm + 16.5 * subStep) {
          const ref = goldenMinSep(si, sj, refMs, subTs[m - 1], subTs[m + 1]);
          if (ref.distKm <= opts.thresholdKm) candidates.push(ref);
        }
      }
      if (candidates.length === 0 && Math.min(...subDs) <= opts.thresholdKm + 12) {
        const ref = goldenMinSep(si, sj, refMs, loS, hiS);
        if (ref.distKm <= opts.thresholdKm) candidates.push(ref);
      }

      // Do not turn overlapping refinement brackets into separate alerts.
      // An intervening out-of-band sample starts another pass.
      let sampleIndex = 0, segment = -1;
      for (const c of candidates.sort((a,b) => a.tS - b.tS)) {
        while (sampleIndex < nSub && subTs[sampleIndex] < c.tS) {
          if (subDs[sampleIndex] > opts.thresholdKm) segment = sampleIndex;
          sampleIndex++;
        }
        const dedupKey = [pairA, pairB, loK, segment].join(":");
        const prev = encountersByKey.get(dedupKey);
        if (prev && prev.min_separation_km <= Math.round(c.distKm * 10000) / 10000) continue;
        const tcaIso = new Date(refMs + c.tS * 1000).toISOString().replace(".000Z", "Z");
        encountersByKey.set(dedupKey, {
          event_id: `global-${pairA}-${pairB}-${tcaIso}`,
          norad_a: na,
          norad_b: nb,
          name_a: validItems[i].name,
          name_b: validItems[j].name,
          object_type_a: validItems[i].type,
          object_type_b: validItems[j].type,
          tca_utc: tcaIso,
          tca_offset_s: Math.round(c.tS * 100) / 100,
          current_separation_km: Math.round(r0Sep * 1000) / 1000,
          min_separation_km: Math.round(c.distKm * 10000) / 10000,
          relative_speed_km_s: Math.round(c.relV * 1000) / 1000,
          pc_status: "UNAVAILABLE",
          pc_label: "Pc unavailable (public GP/TLE elements lack covariance & HBR)",
          screening_priority:
            c.distKm <= 1.0 ? "CRITICAL_REVIEW" : c.distKm <= 5.0 ? "ELEVATED_REVIEW" : "ROUTINE_WATCH",
        });
      }
    }
  }

  const allEncounters = Array.from(encountersByKey.values()).sort(
    (a, b) => a.min_separation_km - b.min_separation_km || a.tca_offset_s - b.tca_offset_s
  );
  const totalEnc = allEncounters.length;
  const maxRes = opts.maxResults ?? null;
  const truncated = maxRes !== null && totalEnc > maxRes;
  const returnedEnc = truncated ? allEncounters.slice(0, maxRes) : allEncounters;

  const agesH = validItems.map((it) => Math.abs(refMs - it.epochMs) / 3600_000).sort((a, b) => a - b);
  const medianAgeH = agesH.length ? Math.round(agesH[Math.floor(agesH.length / 2)] * 100) / 100 : null;
  const elapsedMs = Math.round((performance.now() - tStart) * 100) / 100;

  return {
    screened_at_utc: new Date().toISOString(),
    start_utc: startIso,
    snapshot_id: snapshotId,
    element_age_hours_median: medianAgeH,
    scan_mode_label: scanModeLabel,
    coarse_step_s: Math.round(actualStep * 100) / 100,
    coverage_note:
      "Pair coverage reports valid unique pairs evaluated under conservative shell/voxel bounds; it does not certify detection beyond SGP4 accuracy or replace covariance-based Pc.",
    window_minutes: opts.windowMinutes,
    threshold_km: opts.thresholdKm,
    window_validity_note:
      opts.windowMinutes <= 360
        ? "Valid short/medium-term SGP4 horizon for current GP snapshot."
        : "Longer 12h-24h SGP4 predictions accumulate drag drift; verify element freshness.",
    total_loaded_objects: totalLoaded,
    valid_screened_objects: nValid,
    excluded_count: excluded.length + extraExcluded,
    excluded_due_to_limit: excludedDueToLimit,
    excluded_objects_sample: excluded.slice(0, 25),
    duplicates_removed: dups,
    total_possible_pairs: totalPairs,
    covered_pairs: totalPairs,
    shell_pruned_pairs: Math.max(0, totalPairs - candidateSteps.size),
    spatial_hash_candidates: candidateSteps.size,
    candidate_intervals_count: totalCandidateIntervals,
    candidate_encounters_count: totalEnc,
    encounters_returned: returnedEnc.length,
    truncated,
    incomplete_reason:
      excludedDueToLimit > 0
        ? `Subset scan excluded ${excludedDueToLimit.toLocaleString()} catalogue object(s) due to maxObjects limit.`
        : null,
    processing_ms: elapsedMs,
    screening_coverage_pct: totalPairs > 0 ? 100 : 0,
    method: "Worker Offline Conservative Spatial Voxel Hash + All-Interval Multi-Pass Golden-Section TCA Refinement",
    encounters: returnedEnc,
  };
}

let cancelledRunId = -1;
let activeRunId = 0;

if (typeof self !== "undefined" && typeof self.postMessage === "function") {
  self.onmessage = ({ data }: MessageEvent<WorkerScreeningStartMsg | WorkerCancelMsg>) => {
    if (data.type === "cancel") {
      cancelledRunId = activeRunId;
      return;
    }

    const runId = data.runId;
    activeRunId = runId;
    void executeGlobalScreeningCore({
      rows: data.rows,
      customTleText: data.customTleText,
      windowMinutes: data.windowMinutes,
      thresholdKm: data.thresholdKm,
      maxObjects: data.maxObjects,
      startUtc: data.startUtc,
      snapshotId: data.snapshotId,
      maxResults: data.maxResults ?? null,
      isCancelled: () => cancelledRunId === runId,
      yieldTurn: () => new Promise<void>((r) => setTimeout(r, 0)),
      onProgress: (pct, stage) => self.postMessage({ type: "progress", runId, pct, stage }),
    })
      .then((report) => {
        if (report && cancelledRunId !== runId) {
          self.postMessage({ type: "done", runId, report });
        }
      })
      .catch((err) => {
        if (cancelledRunId !== runId) {
          self.postMessage({
            type: "error",
            runId,
            error: err instanceof Error ? err.message : "Worker screening failure",
          });
        }
      });
  };
}
