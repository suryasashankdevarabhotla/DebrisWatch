/**
 * Grouped 24-item Options menu & interactive views for Master Integration modules inside WorldGlobe.
 */
import { useState } from "react";
import type { Satellite } from "../engine/world";
import {
  cancelGlobalScreeningWorker,
  importCcsdsOnlineOrOffline,
  propagateUncertaintyOnlineOrFallback,
  runGlobalScreeningHybrid,
  screenAscentOnlineOrOffline,
  type AscentScreenSummary,
  type MasterDemoBundle,
  type UncertaintySummary,
  type WorkerScreeningReport,
} from "../engine/masterClient";
import { downloadReportFile, type ExportFormat } from "../engine/reports";
import type {
  HistoricalErs2Replay,
  HistoricalIridiumReplay,
  LaunchCorridorVisual,
  PerformancePreset,
  UncertaintyVisualState,
} from "./MasterOverlays";

export type MasterPage =
  | "Options"
  | "Map & places"
  | "Categories"
  | "Ocean marks"
  | "Find a satellite"
  | "Alerts"
  | "Global screening"
  | "Uncertainty"
  | "Avoidance"
  | "Encounter lab"
  | "Flight & re-entry"
  | "Ground"
  | "Historical events"
  | "Hackathon demos"
  | "Reports & analytics"
  | "Display"
  | "Sources"
  | "Launch monitor";

export function GroupedOptionsMenu({
  masterBundle,
  catalogCount,
  categoryActiveCount,
  alarmCount,
  fullscreen,
  navigate,
  openDialog,
  openLab,
  toggleFullscreen,
  resetEarth,
  closeMenu,
  runHackathonDemo,
  openAI,
  openCameraDiag,
}: {
  masterBundle: MasterDemoBundle | null;
  catalogCount: number;
  categoryActiveCount: number;
  alarmCount: number;
  fullscreen: boolean;
  navigate: (p: MasterPage) => void;
  openDialog: (which: "install" | "attribution" | "custom-tle") => void;
  openLab: (id: string, use2d?: boolean) => void;
  toggleFullscreen: () => void;
  resetEarth: () => void;
  closeMenu: () => void;
  runHackathonDemo: (demoId: string) => void;
  openAI?: () => void;
  openCameraDiag?: () => void;
}) {
  return (
    <div className="dw-grouped-options">
      <div className="dw-demo-quickbar" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {openAI && (
          <button
            className="action"
            style={{ background: "linear-gradient(135deg, rgba(0,229,255,0.28), rgba(167,139,250,0.28))", borderColor: "rgba(0,229,255,0.55)" }}
            onClick={() => { openAI(); closeMenu(); }}
          >
            AI Assistant · BRUNO <span>✦</span>
          </button>
        )}
        {openCameraDiag && (
          <button
            onClick={() => { openCameraDiag(); closeMenu(); }}
            style={{ fontSize: 12 }}
          >
            BRUNO · Camera Calibration &amp; Diagnostics <span>◎</span>
          </button>
        )}
        <button className="action" onClick={() => navigate("Hackathon demos")}>
          Hackathon Demos (DEMO 1–9) <span>↗</span>
        </button>
      </div>

      <details open className="dw-acc">
        <summary>1. Monitoring, Map &amp; Oceans (01–04)</summary>
        <div className="dw-acc-body">
          <button onClick={() => navigate("Find a satellite")}>01. Satellite Search <span>{catalogCount.toLocaleString()}</span></button>
          <button onClick={() => navigate("Categories")}>02. Satellite Categories <span>{categoryActiveCount}/16</span></button>
          <button onClick={() => navigate("Map & places")}>03. Map &amp; Places <span>↗</span></button>
          <button onClick={() => navigate("Ocean marks")}>04. Ocean Markers (Point Nemo &amp; Rigs) <span>›</span></button>
        </div>
      </details>

      <details open className="dw-acc">
        <summary>2. Collision, Uncertainty &amp; Avoidance (05–09)</summary>
        <div className="dw-acc-body">
          <button onClick={() => navigate("Alerts")}>05. Alerts &amp; Satellite Health <span>{alarmCount || "›"}</span></button>
          <button onClick={() => navigate("Global screening")}>06. Global Collision Screening <span>›</span></button>
          <button onClick={() => openLab("replay-2-critical-conjunction")}>07. Collision Analysis &amp; Simulation <span>↗</span></button>
          <button onClick={() => navigate("Uncertainty")}>08. Position &amp; Velocity Uncertainty <span>›</span></button>
          <button onClick={() => { openLab("replay-2-critical-conjunction"); closeMenu(); }}>09. Autonomous Avoidance Simulation <span>↗</span></button>
        </div>
      </details>

      <details className="dw-acc">
        <summary>3. Launches, History &amp; Re-entry Intelligence (10–17)</summary>
        <div className="dw-acc-body">
          <button onClick={() => navigate("Launch monitor")}>10. Rocket Launch Monitoring <span>›</span></button>
          <button onClick={() => navigate("Historical events")}>11. Historical Space Events <span>›</span></button>
          <button onClick={() => navigate("Flight & re-entry")}>12. Atmospheric Re-entry Simulation <span>›</span></button>
          <button onClick={() => navigate("Ground")}>13. Surviving Fragment Analysis <span>↗</span></button>
          <button onClick={() => navigate("Ground")}>14. Debris Impact Footprint <span>↗</span></button>
          <button onClick={() => navigate("Ground")}>15. Geographical Exposure Analysis <span>↗</span></button>
          <button onClick={() => navigate("Ground")}>16. Recovery Area Analysis <span>↗</span></button>
          <button onClick={() => runHackathonDemo("demo-8")}>17. Emergency Recovery Simulation <span>▶</span></button>
        </div>
      </details>

      <details className="dw-acc">
        <summary>4. Tools, Reports &amp; System (18–24)</summary>
        <div className="dw-acc-body">
          <button onClick={() => openDialog("custom-tle")}>18. Custom TLE Upload <span>↗</span></button>
          <button onClick={() => navigate("Display")}>19. Display, Trajectory &amp; Perf Settings <span>›</span></button>
          <button onClick={() => navigate("Reports & analytics")}>20. Reports &amp; Analytics (PDF/CSV/JSON) <span>›</span></button>
          <button onClick={() => { navigate("Sources"); }}>21. Data Sources &amp; Limitations <span>›</span></button>
          <button onClick={toggleFullscreen}>22. {fullscreen ? "Exit Full Screen" : "Full Screen"} <span>⛶</span></button>
          <button onClick={() => openDialog("install")}>23. Install &amp; Offline Status <span>{masterBundle ? "Cached" : "…"}</span></button>
          <button onClick={resetEarth}>24. Show Whole Earth <span>⌖</span></button>
        </div>
      </details>
    </div>
  );
}

export function GlobalScreeningPanel({
  catalogRows,
  report,
  setReport,
  onFocusNorad,
}: {
  catalogRows: Satellite[];
  report: WorkerScreeningReport | null;
  setReport: (r: WorkerScreeningReport) => void;
  onFocusNorad: (noradId: number) => void;
}) {
  const [windowMin, setWindowMin] = useState<number>(report?.window_minutes ?? 60);
  const [thresholdKm, setThresholdKm] = useState<number>(report?.threshold_km ?? 10);
  const [maxObjs, setMaxObjs] = useState<number>(1500);
  const [page, setPage] = useState<number>(0);
  const [busy, setBusy] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [stage, setStage] = useState("Ready");
  const [err, setErr] = useState<string | null>(null);
  const pageSize = 25;

  async function runScan() {
    setBusy(true);
    setErr(null);
    setPage(0);
    setProgressPct(5);
    setStage("Initializing full-catalogue spatial index...");
    try {
      const res = await runGlobalScreeningHybrid({
        rows: catalogRows,
        windowMinutes: windowMin,
        thresholdKm,
        maxObjects: maxObjs === 0 ? undefined : maxObjs,
        preferWorker: !navigator.onLine,
        onProgress: (p, s) => {
          setProgressPct(p);
          setStage(s);
        },
      });
      setReport(res);
      setProgressPct(100);
      setStage("Completed cleanly");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Screening failed");
    } finally {
      setBusy(false);
    }
  }

  const totalPages = report ? Math.max(1, Math.ceil(report.encounters.length / pageSize)) : 1;
  const pageRows = report ? report.encounters.slice(page * pageSize, (page + 1) * pageSize) : [];
  const modeBadge =
    report?.scan_mode_label === "full_catalogue"
      ? "FULL CATALOGUE"
      : report?.scan_mode_label === "cached_subset"
        ? "SUBSET / CACHED DEMO"
        : report?.valid_screened_objects === 500
          ? "CACHED 500-OBJ DEMO"
          : "SCREENING REPORT";

  return (
    <div className="dw-subpanel">
      <p className="dw-note">
        Screens loaded objects independently of visual category/camera filters using orbital shell pruning + conservative 3D voxel hashing + multi-interval refinement. Public GP/TLE runs mark collision probability as <strong>Pc unavailable</strong>.
      </p>
      <div className="dw-row">
        <label>
          Window
          <select value={windowMin} onChange={(e) => setWindowMin(Number(e.target.value))}>
            <option value={15}>15 min</option>
            <option value={30}>30 min</option>
            <option value={60}>1 hour</option>
            <option value={180}>3 hours</option>
            <option value={360}>6 hours</option>
            <option value={720}>12 hours</option>
            <option value={1440}>24 hours</option>
          </select>
        </label>
        <label>
          Threshold (km)
          <input type="number" min={0.5} max={100} step={0.5} value={thresholdKm} onChange={(e) => setThresholdKm(Number(e.target.value))} />
        </label>
        <label>
          Objects
          <select value={maxObjs} onChange={(e) => setMaxObjs(Number(e.target.value))}>
            <option value={500}>500 (Fast Subset)</option>
            <option value={1500}>1,500 (Subset)</option>
            <option value={4000}>4,000 (Extended Subset)</option>
            <option value={0}>Full Catalogue ({catalogRows.length.toLocaleString()})</option>
          </select>
        </label>
      </div>
      <div className="dw-btn-row">
        <button className="action" disabled={busy || catalogRows.length === 0} onClick={runScan}>
          {busy ? `Scanning (${progressPct}%)…` : "Run Global Screening"}
        </button>
        {busy && (
          <button onClick={() => { cancelGlobalScreeningWorker(); setBusy(false); setStage("Cancelled"); }}>
            Cancel
          </button>
        )}
      </div>
      {busy && <div className="dw-progress"><div style={{ width: `${progressPct}%` }} /></div>}
      <small>{stage}</small>
      {err && <p className="dw-err">{err}</p>}

      {report && (
        <div className="dw-card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 4 }}>
            <span style={{ fontSize: 10, padding: "2px 6px", borderRadius: 4, flexShrink: 0, background: report.scan_mode_label === "full_catalogue" ? "rgba(34,197,94,0.18)" : "rgba(251,191,36,0.18)", color: report.scan_mode_label === "full_catalogue" ? "#86efac" : "#fde68a" }}>
              {modeBadge}
            </span>
            <small style={{ overflowWrap: "anywhere" }}>{report.snapshot_id || "snapshot"} · start {(report.start_utc || report.screened_at_utc).slice(0, 19)}Z</small>
          </div>
          <div className="dw-metrics">
            <span><strong>{report.valid_screened_objects.toLocaleString()}</strong> / {report.total_loaded_objects.toLocaleString()} Valid</span>
            <span><strong>{report.covered_pairs.toLocaleString()}</strong> Pairs ({report.screening_coverage_pct}%)</span>
            <span><strong>{report.candidate_intervals_count ?? report.spatial_hash_candidates}</strong> Intervals · <strong>{report.candidate_encounters_count}</strong> Events</span>
            <span><strong>{report.processing_ms} ms</strong> ({report.excluded_count} excl, {report.duplicates_removed} dups)</span>
          </div>
          {report.element_age_hours_median !== undefined && report.element_age_hours_median !== null && (
            <small style={{ display: "block", color: "#9ec5e6" }}>Median element age: {report.element_age_hours_median} h · Coarse step: {report.coarse_step_s ?? 30} s</small>
          )}
          {report.incomplete_reason && (
            <small style={{ display: "block", color: "#fbbf24" }}>{report.incomplete_reason}</small>
          )}
          <small>{report.window_validity_note} {report.coverage_note || "Pair coverage alone does not establish covariance-validated collision probability."}</small>
          <div className="dw-scroll-list">
            {pageRows.map((enc) => (
              <button key={enc.event_id} className="dw-list-btn" onClick={() => onFocusNorad(enc.norad_a)}>
                <span>
                  <strong>{enc.name_a} / {enc.name_b}</strong>
                  <small>
                    Min {enc.min_separation_km.toFixed(3)} km · Rel {enc.relative_speed_km_s.toFixed(2)} km/s · {enc.tca_utc.slice(11, 19)}Z · {enc.pc_status}
                  </small>
                </span>
                <i>Focus</i>
              </button>
            ))}
            {report.encounters.length === 0 && <small>No approaches found below {report.threshold_km} km.</small>}
          </div>
          {report.encounters.length > pageSize && (
            <div className="dw-btn-row" style={{ alignItems: "center", justifyContent: "space-between", fontSize: 11 }}>
              <button disabled={page === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>Prev</button>
              <span>Page {page + 1} / {totalPages} ({report.encounters.length} rows)</span>
              <button disabled={page + 1 >= totalPages} onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}>Next</button>
            </div>
          )}
          <div className="dw-btn-row">
            {(["pdf", "csv", "json"] as ExportFormat[]).map((f) => (
              <button
                key={f}
                onClick={() =>
                  downloadReportFile(
                    `DebrisWatch_Global_Screening_${report.window_minutes}m`,
                    f,
                    {
                      kind: "global_screening",
                      title: `Global Catalogue Screening (${report.window_minutes} min, <= ${report.threshold_km} km)`,
                      summaryRows: [
                        { label: "Valid Screened Objects", value: `${report.valid_screened_objects} / ${report.total_loaded_objects}` },
                        { label: "Pairs Covered", value: `${report.covered_pairs.toLocaleString()} (${report.screening_coverage_pct}%)` },
                        { label: "Excluded Objects", value: String(report.excluded_count) },
                        { label: "Runtime", value: `${report.processing_ms} ms` },
                      ],
                      tableHeaders: ["Event ID", "Object A", "Object B", "Min Sep (km)", "Rel Speed (km/s)", "TCA UTC", "Pc"],
                      tableRows: report.encounters.map((e) => [e.event_id, e.name_a, e.name_b, e.min_separation_km, e.relative_speed_km_s, e.tca_utc, "Pc unavailable"]),
                      rawObject: report,
                    },
                    {
                      generatedUtc: report.screened_at_utc,
                      source: "CelesTrak Active OMM Snapshot / Local SGP4",
                      modelVersion: "DebrisWatch-VoxelSGP4-v1",
                      classification: "PUBLIC CATALOGUE SCREENING (NO COVARIANCE)",
                      assumptions: ["Perigee/apogee shell margin ±65 km.", report.window_validity_note],
                      limitations: ["Public TLE/GP elements omit validated covariance matrices; Pc stays unavailable."],
                    }
                  )
                }
              >
                {f.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function UncertaintyPanel({
  sampleBundle,
  summary,
  setSummary,
  activeSatName,
  activeSatXyz,
  onShow3DEllipsoid,
}: {
  sampleBundle: MasterDemoBundle | null;
  summary: UncertaintySummary | null;
  setSummary: (u: UncertaintySummary) => void;
  activeSatName: string;
  activeSatXyz: [number, number, number] | null;
  onShow3DEllipsoid: (vis: UncertaintyVisualState | null) => void;
}) {
  const [cdmText, setCdmText] = useState(sampleBundle?.sample_cdm_kvn ?? "");
  const effectiveCdm = cdmText || sampleBundle?.sample_cdm_kvn || "";
  const [horizonH, setHorizonH] = useState(6);
  const [ageH, setAgeH] = useState(1.5);
  const [parseStatus, setParseStatus] = useState<string | null>(null);

  async function propagateCdmOrSim() {
    setParseStatus(null);
    const parsed = await importCcsdsOnlineOrOffline(effectiveCdm);
    if (!parsed.valid || !parsed.cov_6x6_rtn) {
      setParseStatus(`Rejected: ${parsed.errors.join("; ")} (${parsed.uncertainty_label})`);
      onShow3DEllipsoid(null);
      return;
    }
    const { result } = await propagateUncertaintyOnlineOrFallback(
      {
        objectId: parsed.object_id || "CUSTOM-SAT",
        objectName: parsed.object_name || activeSatName || "SENTINEL-EDU-1",
        epochUtc: parsed.epoch_utc || "2026-12-11T05:00:00Z",
        rEciKm: [6918.137, 0, 0],
        vEciKmS: [0, 7.59, 0],
        cov6x6Rtn: parsed.cov_6x6_rtn,
        horizonHours: horizonH,
        dataAgeHours: ageH,
        uncertaintyLabel: parsed.uncertainty_label,
        source: `CCSDS ${parsed.message_type} (${parsed.reference_frame ?? "RTN"})`,
      },
      sampleBundle?.sample_uncertainty_6x6 ?? null
    );
    setSummary(result);
    setParseStatus(`Valid 6×6 ${parsed.message_type} covariance propagated via CW STM.`);
    if (result.position_sigma_rtn_m && activeSatXyz) {
      onShow3DEllipsoid({
        satName: result.object_name,
        xyzMeters: activeSatXyz,
        sigmaPosMeters: result.position_sigma_rtn_m as [number, number, number],
        label: result.uncertainty_label,
      });
    }
  }

  return (
    <div className="dw-subpanel">
      <p className="dw-note">
        Full 6×6 Clohessy-Wiltshire State Transition Matrix covariance propagation with cross-correlation &amp; Monte Carlo sigma verification. Missing/corrupted inputs never fabricate covariance.
      </p>
      <div className="dw-row">
        <label>
          Horizon (h)
          <input type="number" min={0} max={72} step={1} value={horizonH} onChange={(e) => setHorizonH(Number(e.target.value))} />
        </label>
        <label>
          Data age (h)
          <input type="number" min={0} max={120} step={0.5} value={ageH} onChange={(e) => setAgeH(Number(e.target.value))} />
        </label>
      </div>
      <textarea
        rows={5}
        value={effectiveCdm}
        onChange={(e) => setCdmText(e.target.value)}
        placeholder="Paste CCSDS CDM / OEM / OPM KVN or JSON..."
      />
      <div className="dw-btn-row">
        <button className="action" onClick={propagateCdmOrSim}>Propagate 6×6 &amp; Render 3D Ellipsoid</button>
        <button onClick={() => onShow3DEllipsoid(null)}>Hide Ellipsoid</button>
      </div>
      {parseStatus && <small>{parseStatus}</small>}

      {summary && (
        <div className="dw-card">
          <div className="dw-badge-row">
            <span className="dw-pill">{summary.uncertainty_label}</span>
            <span className="dw-pill">{summary.data_quality}</span>
          </div>
          {summary.position_sigma_rtn_m && summary.velocity_sigma_rtn_m_s ? (
            <>
              <small>1σ RTN Pos (m): {summary.position_sigma_rtn_m.join(" / ")}</small>
              <small>2σ RTN Pos (m): {summary.sigma_levels_m?.["2sigma"]?.join(" / ")}</small>
              <small>3σ RTN Pos (m): {summary.sigma_levels_m?.["3sigma"]?.join(" / ")}</small>
              <small>1σ RTN Vel (m/s): {summary.velocity_sigma_rtn_m_s.join(" / ")}</small>
              <small>Cross-corr R↔Vt: {summary.cross_corr_r_vt} · MC 1σ: {String(summary.mc_validation?.along_track_1sigma_pct ?? "-")}%</small>
            </>
          ) : (
            <small>{summary.notes.join(" ")}</small>
          )}
        </div>
      )}
    </div>
  );
}

export function OceanMarksPanel({
  bundle,
  showPointNemo,
  setShowPointNemo,
  showArchive2023Rigs,
  setShowArchive2023Rigs,
  onFlyToDeg,
}: {
  bundle: MasterDemoBundle | null;
  showPointNemo: boolean;
  setShowPointNemo: (v: boolean) => void;
  showArchive2023Rigs: boolean;
  setShowArchive2023Rigs: (v: boolean) => void;
  onFlyToDeg: (lat: number, lon: number, altM: number) => void;
}) {
  const om = bundle?.ocean_marks;
  return (
    <div className="dw-subpanel">
      <p className="dw-note">
        Cyan Point Nemo is a geographic pole landmark only — never treated as a verified crash site or default landing target. Archived 2023 data stays separated from live 2026 layers.
      </p>
      <label className="dw-check">
        <input type="checkbox" checked={showPointNemo} onChange={(e) => setShowPointNemo(e.target.checked)} />
        Show Cyan Point Nemo (-48.88°, -123.39°)
      </label>
      <label className="dw-check">
        <input type="checkbox" checked={showArchive2023Rigs} onChange={(e) => setShowArchive2023Rigs(e.target.checked)} />
        Show Purple 2023 Offshore Reference Archive
      </label>
      <small>{om?.dated_2026_status}</small>
      <div className="dw-subhead">Camera Shortcuts</div>
      <div className="dw-btn-row">
        {(om?.region_shortcuts ?? []).map((s) => (
          <button key={s.id} onClick={() => onFlyToDeg(s.lat_deg, s.lon_deg, s.alt_m)}>
            {s.label} ↗
          </button>
        ))}
      </div>
      {om?.map_layer_dates && (
        <div className="dw-card">
          <strong>Map Layer Sources &amp; Dates</strong>
          {om.map_layer_dates.map((l) => (
            <small key={l.layer}>{l.layer}: {l.source} ({l.date})</small>
          ))}
        </div>
      )}
    </div>
  );
}

export function FlightLaunchPanel({
  bundle,
  onVisualizeCorridor,
  onFocusNorad,
}: {
  bundle: MasterDemoBundle | null;
  onVisualizeCorridor: (v: LaunchCorridorVisual | null, scrub?: number) => void;
  onFocusNorad: (norad: number) => void;
}) {
  const [offsetS, setOffsetS] = useState(0);
  const [screenRes, setScreenRes] = useState<AscentScreenSummary | null>(
    bundle?.fictional_launch_timing_comparison?.[0] ?? null
  );
  const [customCsv, setCustomCsv] = useState("");
  const [scrub, setScrub] = useState(0.65);

  async function runTimingOrFile(nextOffset: number, useRaw?: string) {
    setOffsetS(nextOffset);
    const res = await screenAscentOnlineOrOffline(
      {
        missionName: useRaw ? "Uploaded Authorised Trajectory" : `DEMO 4 — Liftoff ${nextOffset >= 0 ? "+" : ""}${nextOffset}s`,
        referenceEpochUtc: "2026-12-11T05:10:00Z",
        timingOffsetS: nextOffset,
        thresholdKm: 50,
        rawText: useRaw,
      },
      bundle?.fictional_launch_timing_comparison ?? []
    );
    setScreenRes(res);
    // Plot illustrative corridor over Sriharikota -> equatorial arc scaled visually by offset
    const pts = Array.from({ length: 10 }, (_, k) => ({
      t_offset_s: k * 60,
      lat_deg: 13.7 + k * 0.65 + (nextOffset * 0.015),
      lon_deg: 80.2 + k * 1.45 - nextOffset * 0.02,
      alt_km: 5 + k * 46,
    }));
    onVisualizeCorridor({ mission_name: res.mission_name, timing_offset_s: nextOffset, points: pts }, scrub);
  }

  return (
    <div className="dw-subpanel">
      <p className="dw-note">
        {bundle?.launch_manifest.policy_notice ?? "Scheduled launch times NEVER generate fake live telemetry."}
      </p>
      <div className="dw-subhead">Manifest (Scheduled / Published GP)</div>
      <div className="dw-scroll-list">
        {(bundle?.launch_manifest.upcoming_and_recent_launches ?? []).map((l) => (
          <div key={l.launch_id} className="dw-card">
            <strong>{l.mission_name}</strong>
            <small>{l.flight_state} · {l.scheduled_utc}</small>
            <small>{l.tracking_status}</small>
            {l.matched_norad_id && (
              <button onClick={() => onFocusNorad(l.matched_norad_id!)}>Inspect NORAD {l.matched_norad_id}</button>
            )}
          </div>
        ))}
      </div>

      <div className="dw-subhead">Fictional Timing Comparison &amp; CSV/JSON Upload</div>
      <div className="dw-btn-row">
        {[0, 35, 90].map((s) => (
          <button
            key={s}
            className={offsetS === s ? "action" : undefined}
            onClick={() => runTimingOrFile(s)}
          >
            +{s}s Timing
          </button>
        ))}
        <button onClick={() => onVisualizeCorridor(null)}>Clear Arc</button>
      </div>
      <input
        type="range"
        min={0}
        max={1}
        step={0.05}
        value={scrub}
        aria-label="Ascent corridor scrub"
        onChange={(e) => {
          const val = Number(e.target.value);
          setScrub(val);
          if (screenRes) runTimingOrFile(offsetS);
        }}
      />
      <textarea
        rows={3}
        value={customCsv}
        onChange={(e) => setCustomCsv(e.target.value)}
        placeholder="Optional local trajectory CSV: t_offset_s,lat_deg,lon_deg,alt_km"
      />
      {customCsv.trim() && (
        <button className="action" onClick={() => runTimingOrFile(0, customCsv)}>Screen Supplied Trajectory</button>
      )}
      {screenRes && (
        <div className="dw-card">
          <strong>{screenRes.mission_name}</strong>
          <small>
            Min miss: {screenRes.min_miss_distance_km != null ? `${screenRes.min_miss_distance_km.toFixed(3)} km` : "N/A"} vs {screenRes.closest_object_name ?? "catalogue"} · Checked {screenRes.catalog_objects_checked} objects
          </small>
          <small>{screenRes.clearance_notice}</small>
        </div>
      )}
    </div>
  );
}

export function HistoryEventsPanel({
  bundle,
  scrub,
  setScrub,
  activeMode,
  onSelectIridium,
  onSelectErs2,
  onClearAll,
}: {
  bundle: MasterDemoBundle | null;
  scrub: number;
  setScrub: (v: number) => void;
  activeMode: "iridium" | "ers2" | null;
  onSelectIridium: (rep: HistoricalIridiumReplay) => void;
  onSelectErs2: (rep: HistoricalErs2Replay) => void;
  onClearAll: () => void;
}) {
  return (
    <div className="dw-subpanel">
      <p className="dw-note">
        Independent historical illustrations separated from orbital conjunction forecasting and simulated re-entry scenarios.
      </p>
      <div className="dw-btn-row">
        <button
          className={activeMode === "iridium" ? "action" : undefined}
          onClick={() => bundle?.historical_iridium_cosmos && onSelectIridium(bundle.historical_iridium_cosmos)}
        >
          DEMO 5 · Iridium 33 × Cosmos 2251 (2009)
        </button>
        <button
          className={activeMode === "ers2" ? "action" : undefined}
          onClick={() => bundle?.historical_ers2_reentry && onSelectErs2(bundle.historical_ers2_reentry)}
        >
          DEMO 6 · ERS-2 Re-entry (2024)
        </button>
      </div>
      {activeMode && (
        <div className="dw-card">
          <label>
            Timeline Scrub ({Math.round(scrub * 100)}%)
            <input type="range" min={0} max={1} step={0.02} value={scrub} onChange={(e) => setScrub(Number(e.target.value))} />
          </label>
          <small>
            {activeMode === "iridium"
              ? bundle?.historical_iridium_cosmos.physical_honesty_note
              : bundle?.historical_ers2_reentry.honest_uncertainty_note}
          </small>
          <button onClick={onClearAll}>Exit Historical Replay</button>
        </div>
      )}
    </div>
  );
}

export function HackathonDemosPanel({
  bundle,
  onRunDemo,
}: {
  bundle: MasterDemoBundle | null;
  onRunDemo: (id: string) => void;
}) {
  const demos = bundle?.hackathon_demos ?? [];
  return (
    <div className="dw-subpanel">
      <p className="dw-note">
        All 9 Judge Demonstrations operate from locally bundled offline snapshots with clear fictional/historical labels.
      </p>
      <div className="dw-scroll-list">
        <button
          key="demo-9"
          className="dw-list-btn"
          style={{ borderColor: "rgba(0,229,255,0.5)", background: "rgba(0,229,255,0.1)" }}
          onClick={() => onRunDemo("demo-9")}
        >
          <span>
            <strong>DEMO 9 — AI-Powered Orbital Emergency Investigation</strong>
            <small>DebrisWatch AI identifies top risk, opens Windows A+B+C, simulates avoidance &amp; degraded tracking</small>
          </span>
          <i>Launch ▶</i>
        </button>
        {demos.map((d) => (
          <button key={d.id} className="dw-list-btn" onClick={() => onRunDemo(d.id)}>
            <span>
              <strong>{d.title}</strong>
              <small>{d.subtitle}</small>
            </span>
            <i>Launch ▶</i>
          </button>
        ))}
      </div>
    </div>
  );
}

export function ReportsHubPanel({
  masterBundle,
  screeningReport,
  uncertaintySummary,
  activeSatName,
}: {
  masterBundle: MasterDemoBundle | null;
  screeningReport: WorkerScreeningReport | null;
  uncertaintySummary: UncertaintySummary | null;
  activeSatName: string | null;
}) {
  const [lastExport, setLastExport] = useState<string | null>(null);

  function exportAny(kind: "screening" | "uncertainty" | "telemetry", fmt: ExportFormat) {
    const nowUtc = new Date().toISOString();
    if (kind === "screening") {
      const rep = screeningReport ?? masterBundle?.cached_global_screening;
      if (!rep) return;
      const out = downloadReportFile(
        `DebrisWatch_Global_Screening`,
        fmt,
        {
          kind: "global_screening",
          title: `Global Screening Report (${rep.valid_screened_objects} objects)`,
          summaryRows: [
            { label: "Window", value: `${rep.window_minutes} min` },
            { label: "Threshold", value: `${rep.threshold_km} km` },
            { label: "Covered Pairs", value: `${rep.covered_pairs} (${rep.screening_coverage_pct}%)` },
            { label: "Processing Time", value: `${rep.processing_ms} ms` },
          ],
          tableHeaders: ["Event", "Object A", "Object B", "Min Sep km", "Rel km/s", "Pc"],
          tableRows: rep.encounters.slice(0, 30).map((e) => [e.event_id, e.name_a, e.name_b, e.min_separation_km, e.relative_speed_km_s, e.pc_status]),
          rawObject: rep,
        },
        {
          generatedUtc: nowUtc,
          source: "CelesTrak Active GP Snapshot",
          modelVersion: "DebrisWatch-SGP4-Voxel-v1",
          classification: "PUBLIC CATALOGUE SCREENING",
          assumptions: [rep.method],
          limitations: ["Public TLEs lack validated covariance; Pc unavailable."],
        }
      );
      setLastExport(`Downloaded ${out.filename} (${(out.bytes / 1024).toFixed(1)} KB)`);
    } else if (kind === "uncertainty") {
      const unc = uncertaintySummary ?? masterBundle?.sample_uncertainty_6x6;
      if (!unc) return;
      const out = downloadReportFile(
        `DebrisWatch_Uncertainty_6x6`,
        fmt,
        {
          kind: "uncertainty",
          title: `6x6 Uncertainty Propagation — ${activeSatName ?? unc.object_name}`,
          summaryRows: [
            { label: "Label", value: unc.uncertainty_label },
            { label: "Data Quality", value: unc.data_quality },
            { label: "1-sigma Pos (m)", value: unc.position_sigma_rtn_m?.join(", ") ?? "Unavailable" },
            { label: "3-sigma Pos (m)", value: unc.sigma_levels_m?.["3sigma"]?.join(", ") ?? "Unavailable" },
            { label: "Cross-corr R-Vt", value: String(unc.cross_corr_r_vt ?? "-") },
          ],
          rawObject: unc,
        },
        {
          generatedUtc: nowUtc,
          source: unc.source,
          modelVersion: "DebrisWatch-CW-STM-6x6-v1",
          classification: unc.uncertainty_label,
          assumptions: ["Linearized Clohessy-Wiltshire STM + drag acceleration diffusion Q."],
          limitations: ["Never treats assumed or missing covariance as measured operator telemetry."],
        }
      );
      setLastExport(`Downloaded ${out.filename} (${(out.bytes / 1024).toFixed(1)} KB)`);
    } else {
      const xai = masterBundle?.sample_telemetry_xai;
      if (!xai) return;
      const out = downloadReportFile(
        `DebrisWatch_XAI_Incident`,
        fmt,
        {
          kind: "incident",
          title: `Explainable Emergency & Recovery Report — ${xai.satellite_name}`,
          summaryRows: [
            { label: "Severity", value: `${xai.severity} (${xai.severity_label})` },
            { label: "Isolation Forest Score", value: String(xai.isolation_forest_score ?? "-") },
            { label: "What Happened", value: xai.explanation.what_happened },
            { label: "Recommendation", value: xai.explanation.recommendation_rationale },
          ],
          rawObject: xai,
        },
        {
          generatedUtc: nowUtc,
          source: "DebrisWatch Simulated Telemetry Exercise",
          modelVersion: "DebrisWatch-IF-XAI-v1",
          classification: "FICTIONAL EDUCATIONAL TELEMETRY SIMULATION",
          assumptions: ["Seeded Isolation Forest + EWMA residual + supplied limits."],
          limitations: ["Educational analysis only; never commands real spacecraft."],
        }
      );
      setLastExport(`Downloaded ${out.filename} (${(out.bytes / 1024).toFixed(1)} KB)`);
    }
  }

  return (
    <div className="dw-subpanel">
      <p className="dw-note">
        Download self-contained PDF 1.4, CSV, JSON, and GeoJSON audit reports with model assumptions, source dates, and uncertainty limits.
      </p>
      <div className="dw-card">
        <strong>Global Collision Screening Report</strong>
        <div className="dw-btn-row">
          {(["pdf", "csv", "json", "geojson"] as ExportFormat[]).map((f) => (
            <button key={f} onClick={() => exportAny("screening", f)}>{f.toUpperCase()}</button>
          ))}
        </div>
      </div>
      <div className="dw-card">
        <strong>6×6 Uncertainty &amp; Covariance Report</strong>
        <div className="dw-btn-row">
          {(["pdf", "csv", "json"] as ExportFormat[]).map((f) => (
            <button key={f} onClick={() => exportAny("uncertainty", f)}>{f.toUpperCase()}</button>
          ))}
        </div>
      </div>
      <div className="dw-card">
        <strong>Emergency XAI &amp; Recovery Report</strong>
        <div className="dw-btn-row">
          {(["pdf", "csv", "json"] as ExportFormat[]).map((f) => (
            <button key={f} onClick={() => exportAny("telemetry", f)}>{f.toUpperCase()}</button>
          ))}
        </div>
      </div>
      {lastExport && <small className="dw-ok">{lastExport}</small>}
    </div>
  );
}

export function PerformancePresetControl({
  preset,
  setPreset,
  showHeatmap,
  setShowHeatmap,
}: {
  preset: PerformancePreset;
  setPreset: (p: PerformancePreset) => void;
  showHeatmap: boolean;
  setShowHeatmap: (v: boolean) => void;
}) {
  return (
    <div className="dw-card" style={{ marginTop: 10 }}>
      <strong>Graphics &amp; Performance Mode</strong>
      <div className="dw-btn-row">
        {(["Low", "Balanced", "High", "Ultra"] as PerformancePreset[]).map((p) => (
          <button
            key={p}
            className={preset === p ? "action" : undefined}
            aria-pressed={preset === p}
            onClick={() => setPreset(p)}
          >
            {p}
          </button>
        ))}
      </div>
      <label className="dw-check">
        <input type="checkbox" checked={showHeatmap} onChange={(e) => setShowHeatmap(e.target.checked)} />
        Show Re-entry Debris Exposure Heatmap Grid
      </label>
    </div>
  );
}
