import { useRef, useState } from "react";
import {
  buildExportGeoJson,
  buildExportJsonPayload,
  evaluateObservationsOnlineOrOffline,
  parseReentryFileOffThread,
  simulateReentryOnline,
} from "../engine/reentryClient";
import type {
  ContainmentRegion,
  GeoJSONFeatureCollection,
  GroundMode,
  ObservationUpdateReport,
  ReentryFullAnalysisResult,
  ReentryPracticeBundle,
  ReentrySimulationRequest,
} from "../types/reentry";
import "../styles/reentry.css";

interface ReentryMenuProps {
  bundle: ReentryPracticeBundle | null;
  bundleOrigin: "online-api" | "offline-snapshot" | null;
  bundleError: string | null;
  activeResult: ReentryFullAnalysisResult | null;
  obsUpdate: ObservationUpdateReport | null;
  mode: GroundMode;
  setMode: (m: GroundMode) => void;
  contourLevel: string;
  setContourLevel: (lvl: string) => void;
  showExerciseSamples: boolean;
  setShowExerciseSamples: (v: boolean) => void;
  timelineIndex: number;
  setTimelineIndex: (idx: number) => void;
  showResultsSheet: boolean;
  setShowResultsSheet: (v: boolean) => void;
  onSelectResult: (
    res: ReentryFullAnalysisResult,
    obs: ObservationUpdateReport | null,
    flyTo: boolean,
  ) => void;
  onObsUpdate: (rep: ObservationUpdateReport | null) => void;
  onClearOverlay: () => void;
  closeMenu: () => void;
}

function downloadBlob(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ReentryMenu(props: ReentryMenuProps) {
  const {
    bundle,
    bundleOrigin,
    bundleError,
    activeResult,
    obsUpdate,
    mode,
    setMode,
    contourLevel,
    setContourLevel,
    showExerciseSamples,
    setShowExerciseSamples,
    timelineIndex,
    setTimelineIndex,
    showResultsSheet,
    setShowResultsSheet,
    onSelectResult,
    onObsUpdate,
    onClearOverlay,
    closeMenu,
  } = props;

  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [includeFixturePolys, setIncludeFixturePolys] = useState(true);
  const [seedInput, setSeedInput] = useState("2027101");
  const [nTrialsInput, setNTrialsInput] = useState("84");
  const [breakupAltInput, setBreakupAltInput] = useState("78");
  const [manLat, setManLat] = useState("16.97");
  const [manLon, setManLon] = useState("82.23");
  const [manMajor, setManMajor] = useState("24");
  const [manMinor, setManMinor] = useState("11");
  const [manAz, setManAz] = useState("38");
  const [customGeo, setCustomGeo] = useState<GeoJSONFeatureCollection | null>(null);
  const [ersOpen, setErsOpen] = useState(false);

  const abortRef = useRef<AbortController | null>(null);

  function cancelRun() {
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(false);
    setStatusMsg("Cancelled.");
  }

  function loadPreset(key: string) {
    if (!bundle) return;
    setErsOpen(false);
    const preset = bundle.presets[key];
    if (!preset) return;
    if (preset.footprint.mode === "supplied_footprint") setMode("supplied_footprint");
    else if (mode === "supplied_footprint") setMode("simulation");

    const outer = preset.footprint.contours[preset.footprint.contours.length - 1];
    if (outer) setContourLevel(outer.level_label);
    setTimelineIndex(0);
    setStatusMsg(null);
    onSelectResult(preset, null, true);
    setShowResultsSheet(true);
  }

  async function runCustomSimulation() {
    setBusy(true);
    setStatusMsg(null);
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      const coastalBase = bundle?.presets["sim-coastal-kakinada"];
      const req: ReentrySimulationRequest = {
        event_id: "sim-coastal-kakinada",
        object_name: coastalBase?.object_name ?? "SIM-SAT-4 (Fictional Exercise)",
        is_fictional: true,
        mode: "simulation",
        seed: Math.max(1, Number(seedInput) || 2027101),
        n_trials: Math.min(200, Math.max(10, Number(nTrialsInput) || 84)),
        breakup_altitude_km: Math.min(115, Math.max(40, Number(breakupAltInput) || 78)),
        breakup_sigma_km: 2.8,
        wind_sigma_m_s: 18.0,
        atmospheric_model: "USSA1976_EXPONENTIAL",
        atmospheric_density_sigma_pct: 15.0,
        entry_state: {
          epoch_utc: "2026-12-14T10:00:00Z",
          lat_deg: 8.4,
          lon_deg: 73.4,
          altitude_km: 108.0,
          speed_km_s: 7.45,
          flight_path_angle_deg: -2.35,
          azimuth_deg: 44.0,
          pos_sigma_along_km: 16.0,
          pos_sigma_cross_km: 5.5,
          vel_sigma_m_s: 14.0,
        },
        components: [
          {
            component_id: "comp-ti-tank",
            name: "Propellant Pressurant Tank",
            shape: "sphere",
            material: "TI_6AL_4V",
            quantity: 1,
            mass_kg: 48.0,
            diameter_m: 0.62,
            mass_provenance: "supplied",
            material_provenance: "supplied",
            geometry_provenance: "supplied",
            thermal_provenance: "assumed",
          },
          {
            component_id: "comp-ss-wheel",
            name: "Reaction Wheel Rotor",
            shape: "cylinder",
            material: "SS_316",
            quantity: 1,
            mass_kg: 34.0,
            diameter_m: 0.38,
            length_m: 0.22,
            mass_provenance: "supplied",
            material_provenance: "supplied",
            geometry_provenance: "derived",
            thermal_provenance: "assumed",
          },
          {
            component_id: "comp-al-bus",
            name: "Avionics Housing Panel",
            shape: "flat_plate",
            material: "AL_6061",
            quantity: 1,
            mass_kg: 10.0,
            diameter_m: 1.1,
            length_m: 1.4,
            area_m2: 1.45,
            mass_provenance: "supplied",
            material_provenance: "supplied",
            geometry_provenance: "supplied",
            thermal_provenance: "assumed",
          },
          {
            component_id: "comp-al-solar",
            name: "Solar Array Wing",
            shape: "flat_plate",
            material: "AL_6061",
            quantity: 2,
            mass_kg: 8.0,
            diameter_m: 1.5,
            length_m: 2.2,
            area_m2: 3.2,
            mass_provenance: "assumed",
            material_provenance: "supplied",
            geometry_provenance: "supplied",
            thermal_provenance: "assumed",
          },
          {
            component_id: "comp-cfrp-baffle",
            name: "Optical Baffle Shell",
            shape: "cylinder",
            material: "AL_6061",
            quantity: 1,
            mass_kg: 4.5,
            diameter_m: 0.95,
            length_m: 1.5,
            area_m2: 1.4,
            mass_provenance: "supplied",
            material_provenance: "assumed",
            geometry_provenance: "supplied",
            thermal_provenance: "assumed",
          },
        ],
        include_fictional_exposure_fixture: includeFixturePolys,
        custom_geo_layers_geojson: customGeo,
        eval_utc: "2026-12-14T10:15:00Z",
      };
      const res = await simulateReentryOnline(req, ac.signal);
      onSelectResult(res, null, true);
      setShowResultsSheet(true);
      setStatusMsg(`Computed (${res.footprint.total_trials} trials, seed ${res.footprint.seed}).`);
    } catch (err) {
      if (!ac.signal.aborted) {
        setStatusMsg(err instanceof Error ? err.message : "Online simulation unavailable; use offline practice presets above.");
      }
    } finally {
      setBusy(false);
    }
  }

  async function runManualSuppliedEllipse() {
    setBusy(true);
    setStatusMsg(null);
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      const req: ReentrySimulationRequest = {
        event_id: "sim-supplied-kakinada",
        object_name: "Supplied Manual Ellipse (Exercise)",
        is_fictional: true,
        mode: "supplied_footprint",
        seed: 2027101,
        n_trials: 1,
        breakup_altitude_km: 78,
        breakup_sigma_km: 0,
        wind_sigma_m_s: 0,
        atmospheric_model: "USSA1976_EXPONENTIAL",
        atmospheric_density_sigma_pct: 0,
        components: [],
        supplied_footprint: {
          label: "Supplied footprint (manual envelope)",
          epoch_utc: "2026-12-14T10:09:00Z",
          center_lat_deg: Number(manLat) || 16.97,
          center_lon_deg: Number(manLon) || 82.23,
          semi_major_km: Math.max(1, Number(manMajor) || 24),
          semi_minor_km: Math.max(1, Number(manMinor) || 11),
          azimuth_deg: Number(manAz) || 38,
          source: "Manual User Entry (Not a Physics Prediction)",
          dataset_date_utc: "2026-12-14T00:00:00Z",
          is_simulation: true,
        },
        include_fictional_exposure_fixture: includeFixturePolys,
        custom_geo_layers_geojson: customGeo,
        eval_utc: "2026-12-14T10:15:00Z",
      };
      const res = await simulateReentryOnline(req, ac.signal);
      setContourLevel("Supplied footprint");
      onSelectResult(res, null, true);
      setShowResultsSheet(true);
      setStatusMsg("Supplied manual ellipse rendered cleanly.");
    } catch {
      loadPreset("sim-supplied-kakinada");
      setStatusMsg("Loaded offline supplied footprint preset (connect FastAPI for custom ellipse edits).");
    } finally {
      setBusy(false);
    }
  }

  async function runObservationPack(kind: "compatible" | "conflicting" | "insufficient", customItems?: Record<string, unknown>[]) {
    const base = activeResult ?? bundle?.presets["sim-coastal-kakinada"];
    if (!base) return;
    setBusy(true);
    setStatusMsg(null);
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      const items = customItems ?? bundle?.observation_packs[kind] ?? [];
      const { report, origin } = await evaluateObservationsOnlineOrOffline(
        base.event_id,
        base,
        items,
        bundle?.precomputed_observation_updates,
        ac.signal,
      );
      if (!activeResult) {
        onSelectResult(base, report, true);
      } else {
        onObsUpdate(report);
      }
      setShowResultsSheet(true);
      setStatusMsg(`${report.headline} (${origin}).`);
    } catch (err) {
      if (!ac.signal.aborted) {
        setStatusMsg(err instanceof Error ? err.message : "Failed to evaluate observations.");
      }
    } finally {
      setBusy(false);
    }
  }

  const dPath = activeResult?.footprint.descent_path ?? [];
  const contours = activeResult?.footprint.contours ?? [];
  const ers = bundle?.historical_ers2_reference;

  return (
    <section className="reentry-menu" aria-label="Ground exposure and re-entry analysis">
      <div className="reentry-banner">
        <strong>Ground Re-entry Analysis</strong> · Simulation &amp; reference tool only. Not validated by NASA ORSAT or ESA DRAMA. Never triggers live alerts or commands.
      </div>

      {bundleError && <p role="alert">{bundleError}</p>}

      <div className="reentry-tabs" role="group" aria-label="Ground mode">
        <button
          aria-pressed={mode === "supplied_footprint"}
          onClick={() => {
            setMode("supplied_footprint");
            setErsOpen(false);
          }}
        >
          Supplied
        </button>
        <button
          aria-pressed={mode === "simulation"}
          onClick={() => {
            setMode("simulation");
            setErsOpen(false);
          }}
        >
          Simulation
        </button>
        <button
          aria-pressed={mode === "observations"}
          onClick={() => {
            setMode("observations");
            setErsOpen(false);
          }}
        >
          Observations
        </button>
      </div>

      <div className="reentry-sub">One-click practice &amp; reference</div>
      <button
        className="reentry-preset-btn"
        aria-current={activeResult?.event_id === "sim-coastal-kakinada"}
        onClick={() => loadPreset("sim-coastal-kakinada")}
      >
        <span>
          Coastal exercise (SIM-SAT-4 · Kakinada)
          <small>Breakup survival + 50/90/95% footprint + exposure fixture</small>
        </span>
        <i aria-hidden>↗</i>
      </button>

      <button
        className="reentry-preset-btn"
        aria-current={activeResult?.event_id === "sim-insufficient-data"}
        onClick={() => loadPreset("sim-insufficient-data")}
      >
        <span>
          Insufficient data (Refusal case)
          <small>Shows &ldquo;Survival estimate unavailable&rdquo; &amp; missing fields</small>
        </span>
        <i aria-hidden>↗</i>
      </button>

      <button
        className="reentry-preset-btn"
        aria-current={activeResult?.event_id === "sim-ocean-dateline"}
        onClick={() => loadPreset("sim-ocean-dateline")}
      >
        <span>
          Antimeridian Pacific (±180° · Ocean)
          <small>Split ±180° corridor + Point Nemo geographic reference</small>
        </span>
        <i aria-hidden>↗</i>
      </button>

      <button
        className="reentry-preset-btn"
        aria-current={ersOpen}
        onClick={() => {
          onClearOverlay();
          setErsOpen(true);
        }}
      >
        <span>
          ERS-2 (21 Feb 2024 Historical)
          <small>Free of fabricated ground recovery coordinates</small>
        </span>
        <i aria-hidden>ℹ</i>
      </button>

      {ersOpen && ers && (
        <div className="reentry-card" role="region" aria-label="ERS-2 Historical Reference">
          <h3>{ers.object_name}</h3>
          <p>{ers.reentry_window_utc}</p>
          <p>
            <strong>Recovery status:</strong> {ers.recovery_coordinates_status}
          </p>
          <small>{ers.disclaimer}</small>
        </div>
      )}

      {mode === "supplied_footprint" && (
        <div className="reentry-card">
          <h3>Supplied Footprint (Manual Ellipse)</h3>
          <small>Manual geometric envelope only — never a calculated re-entry prediction.</small>
          <div className="reentry-grid-2">
            <label>
              Center Lat (°)
              <input value={manLat} onChange={(e) => setManLat(e.target.value)} type="number" step="0.01" />
            </label>
            <label>
              Center Lon (°)
              <input value={manLon} onChange={(e) => setManLon(e.target.value)} type="number" step="0.01" />
            </label>
            <label>
              Semi-major (km)
              <input value={manMajor} onChange={(e) => setManMajor(e.target.value)} type="number" min="1" />
            </label>
            <label>
              Semi-minor (km)
              <input value={manMinor} onChange={(e) => setManMinor(e.target.value)} type="number" min="1" />
            </label>
          </div>
          <label>
            Azimuth (deg)
            <input value={manAz} onChange={(e) => setManAz(e.target.value)} type="number" />
          </label>
          <button className="reentry-action-btn" disabled={busy} onClick={() => void runManualSuppliedEllipse()}>
            Render Supplied footprint <span>↗</span>
          </button>
        </div>
      )}

      {mode === "simulation" && (
        <div className="reentry-card">
          <h3>Simulation Parameters</h3>
          <div className="reentry-grid-2">
            <label>
              Seed
              <input value={seedInput} onChange={(e) => setSeedInput(e.target.value)} type="number" />
            </label>
            <label>
              Trials
              <input value={nTrialsInput} onChange={(e) => setNTrialsInput(e.target.value)} type="number" min="10" max="200" />
            </label>
            <label>
              Breakup (km)
              <input value={breakupAltInput} onChange={(e) => setBreakupAltInput(e.target.value)} type="number" min="40" max="115" />
            </label>
            <label>
              Fixture Polygons
              <input
                type="checkbox"
                checked={includeFixturePolys}
                onChange={(e) => setIncludeFixturePolys(e.target.checked)}
              />
            </label>
          </div>
          <label>
            Optional GeoJSON polygons (.geojson/.json)
            <input
              type="file"
              accept=".json,.geojson,application/geo+json,application/json"
              onChange={async (e) => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = "";
                if (!file) return;
                try {
                  const res = await parseReentryFileOffThread("geojson_layers", await file.text());
                  if (res.featureCollection) {
                    setCustomGeo(res.featureCollection);
                    setStatusMsg(`Loaded ${res.featureCollection.features.length} GeoJSON polygon feature(s) cleanly.`);
                  }
                } catch (err) {
                  setStatusMsg(err instanceof Error ? err.message : "Invalid GeoJSON polygon file.");
                }
              }}
            />
          </label>
          <div className="reentry-chip-row">
            <button disabled={busy} onClick={() => void runCustomSimulation()}>
              {busy ? "Computing…" : "Run Simulation"}
            </button>
            {busy && <button onClick={cancelRun}>Cancel</button>}
          </div>
        </div>
      )}

      {mode === "observations" && (
        <div className="reentry-card">
          <h3>Recovery Search Area (Observations)</h3>
          <small>Validates local UTC JSON/GeoJSON reports without sharing with third parties.</small>
          <div className="reentry-chip-row">
            <button disabled={busy} onClick={() => void runObservationPack("compatible")}>
              Practice: Compatible
            </button>
            <button disabled={busy} onClick={() => void runObservationPack("conflicting")}>
              Practice: Conflict
            </button>
            <button disabled={busy} onClick={() => void runObservationPack("insufficient")}>
              Practice: Bad/Empty
            </button>
          </div>
          <label>
            Import Observations (.json / .geojson)
            <input
              type="file"
              accept=".json,.geojson,application/json,application/geo+json"
              onChange={async (e) => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = "";
                if (!file) return;
                try {
                  const parsed = await parseReentryFileOffThread("observations", await file.text());
                  if (parsed.items) {
                    await runObservationPack("compatible", parsed.items);
                  }
                } catch (err) {
                  setStatusMsg(err instanceof Error ? err.message : "Failed to parse observation file.");
                }
              }}
            />
          </label>
        </div>
      )}

      {activeResult && (
        <div className="reentry-card">
          <h3>Active Overlay Controls</h3>
          {contours.length > 0 && (
            <div className="reentry-chip-row" role="group" aria-label="Containment contour level">
              {contours.map((c) => (
                <button
                  key={c.level_label}
                  aria-pressed={contourLevel === c.level_label}
                  onClick={() => setContourLevel(c.level_label)}
                >
                  {c.level_label}
                </button>
              ))}
            </div>
          )}
          {dPath.length > 1 && (
            <label>
              Descent UTC ({dPath[Math.min(timelineIndex, dPath.length - 1)]?.utc.slice(11, 19)}Z)
              <input
                type="range"
                min={0}
                max={dPath.length - 1}
                value={Math.min(timelineIndex, dPath.length - 1)}
                onChange={(e) => setTimelineIndex(Number(e.target.value))}
              />
            </label>
          )}
          {activeResult.is_simulation && activeResult.footprint.exercise_samples.length > 0 && (
            <label>
              <input
                type="checkbox"
                checked={showExerciseSamples}
                onChange={(e) => setShowExerciseSamples(e.target.checked)}
              />
              Inspect simulated exercise sample points (synthetic)
            </label>
          )}
          {obsUpdate && (
            <small>
              <strong>Active Observation Update:</strong> {obsUpdate.original_area_km2} →{" "}
              {obsUpdate.revised_area_km2} km² ({obsUpdate.observations_used_count} used)
            </small>
          )}
          <div className="reentry-chip-row">
            <button onClick={() => setShowResultsSheet(!showResultsSheet)}>
              {showResultsSheet ? "Hide Exposure Sheet" : "Open Exposure Sheet"}
            </button>
            <button
              onClick={() => {
                onClearOverlay();
                setShowResultsSheet(false);
                closeMenu();
              }}
            >
              Exit Overlay
            </button>
          </div>
        </div>
      )}

      {statusMsg && <small role="status">{statusMsg}</small>}
      <small>
        Practice snapshot source: {bundleOrigin === "online-api" ? "FastAPI Live Engine" : "Offline Practice Bundle"}
      </small>
    </section>
  );
}

interface ReentryResultsSheetProps {
  result: ReentryFullAnalysisResult;
  activeContour: ContainmentRegion | null;
  obsUpdate: ObservationUpdateReport | null;
  showExerciseSamples: boolean;
  onClose: () => void;
  onExitAll: () => void;
}

export function ReentryResultsSheet({
  result,
  activeContour,
  obsUpdate,
  showExerciseSamples,
  onClose,
  onExitAll,
}: ReentryResultsSheetProps) {
  const { survival, footprint, exposure } = result;
  const effectiveObs = obsUpdate ?? result.observations_update ?? null;

  return (
    <section className="reentry-sheet glass" role="region" aria-label="Re-entry and Ground Exposure Results">
      <header>
        <div>
          <small>
            {result.is_simulation ? "SIMULATION EXERCISE" : "HISTORICAL / REFERENCE"} · {result.model_version}
          </small>
          <h2>{result.object_name}</h2>
        </div>
        <button aria-label="Close exposure results sheet" onClick={onClose}>
          ×
        </button>
      </header>

      <div className="reentry-sheet-body">
        <div className="reentry-banner">{result.certification_notice}</div>

        {/* 1. Survival Summary */}
        <div className="reentry-card">
          <h3>1. Component Survival Screening</h3>
          <div>
            <span className={`reentry-badge ${survival.status === "ESTIMATED" ? "good" : "warn"}`}>
              {survival.headline}
            </span>
          </div>
          <p>{survival.note}</p>
          {survival.missing_inputs.length > 0 && (
            <small>
              <strong>Missing inputs:</strong> {survival.missing_inputs.join("; ")}
            </small>
          )}
          {survival.status === "ESTIMATED" && (
            <>
              <small>
                Manifest: {survival.total_manifest_mass_kg} kg · Surviving: {survival.surviving_component_count} ({survival.surviving_mass_min_kg}–{survival.surviving_mass_max_kg} kg) · Demised: {survival.demised_component_count} · Failed trials: {survival.failed_trials} · Conservation Δm: {survival.mass_conservation_error_kg} kg
              </small>
              <ul className="reentry-list">
                {survival.components.map((c) => (
                  <li key={c.component_id}>
                    <span>
                      <strong>{c.name}</strong> ×{c.quantity} ({c.material})
                      <small>{c.provenance_summary}</small>
                    </span>
                    <span className={`reentry-badge ${c.status === "PREDICTED_DEMISE" ? "good" : "warn"}`}>
                      {c.status}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>

        {/* 2. Footprint Envelope Summary */}
        <div className="reentry-card">
          <h3>2. Ground Footprint Envelope</h3>
          <p>{footprint.headline}</p>
          {footprint.unsupported_reason && (
            <small className="reentry-badge warn">{footprint.unsupported_reason}</small>
          )}
          {activeContour && (
            <>
              <small>
                <strong>Level:</strong> {activeContour.level_label} · <strong>Area:</strong> {activeContour.area_km2.toLocaleString()} km² · <strong>Span:</strong> {activeContour.along_track_km} × {activeContour.cross_track_km} km · <strong>Corridors:</strong> {activeContour.corridor_count} {footprint.crosses_antimeridian ? "· Crosses ±180°" : ""}
              </small>
              {activeContour.measured_sample_fraction !== null && (
                <small>
                  Measured sample inclusion: {activeContour.sample_count_inside}/{activeContour.total_surviving_samples} ({(activeContour.measured_sample_fraction * 100).toFixed(1)}%) — {activeContour.reference_definition}
                </small>
              )}
            </>
          )}
          {footprint.plausible_lat_range_deg && footprint.plausible_lon_range_deg && (
            <small>
              Plausible coordinates (never exact impact promise): Lat {footprint.plausible_lat_range_deg[0]}°..{footprint.plausible_lat_range_deg[1]}°, Lon {footprint.plausible_lon_range_deg[0]}°..{footprint.plausible_lon_range_deg[1]}° · UTC {footprint.time_window_start_utc?.slice(11, 19)}–{footprint.time_window_end_utc?.slice(11, 19)}
            </small>
          )}
        </div>

        {/* 3. Geography & Asset Exposure */}
        <div className="reentry-card">
          <h3>3. Ground &amp; Maritime Exposure</h3>
          <div>
            <span className={`reentry-badge ${exposure.overall_status === "MAPPED_OVERLAP" ? "warn" : "good"}`}>
              {exposure.overall_status}
            </span>{" "}
            <small style={{ display: "inline" }}>Projection: {exposure.projection}</small>
          </div>
          <p>{exposure.status_explanation}</p>
          <small>
            <strong>Residential polygons ({exposure.residential_status}):</strong>{" "}
            {exposure.residential_overlap_km2 !== null ? `${exposure.residential_overlap_km2} km² (deduplicated union)` : "Coverage unavailable"} ·{" "}
            <strong>Water:</strong> {exposure.water_overlap_km2 !== null ? `${exposure.water_overlap_km2} km²` : "Coverage unavailable"}
          </small>
          {exposure.countries.length > 0 && (
            <ul className="reentry-list">
              {[...exposure.countries, ...exposure.subdivisions_and_cities].map((r) => (
                <li key={r.feature_id}>
                  <span>
                    <strong>{r.name}</strong> ({r.layer_kind})
                    <small>{r.dataset_source} · {r.dataset_date_utc.slice(0, 10)}</small>
                  </span>
                  <span>{r.geodesic_area_km2} km²</span>
                </li>
              ))}
            </ul>
          )}
          {exposure.offshore_assets.length > 0 && (
            <>
              <strong>Mapped Offshore Assets (Non-Archived):</strong>
              <ul className="reentry-list">
                {exposure.offshore_assets.map((a) => (
                  <li key={a.feature_id}>
                    <span>
                      <strong>{a.name}</strong> (obs {a.observation_utc?.slice(0, 10) ?? "unknown"})
                      {a.staleness_note && <small>{a.staleness_note}</small>}
                    </span>
                    <span className={`reentry-badge ${a.is_stale ? "stale" : "warn"}`}>
                      {a.is_stale ? "STALE RIG" : "DATED"}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
          {exposure.archive_2023_markers.length > 0 && (
            <small>
              <strong>Separated 2023 Archive ({exposure.archive_2023_markers.length}):</strong>{" "}
              {exposure.archive_2023_markers.map((m) => m.name).join(", ")}
            </small>
          )}
          {exposure.nearby_places.length > 0 && (
            <small>
              <strong>Nearby places (point gazetteer only — not boundary overlap):</strong>{" "}
              {exposure.nearby_places.slice(0, 6).map((p) => `${p.name} (${p.distance_to_center_km} km)`).join(", ")}
            </small>
          )}
          {exposure.point_nemo_reference_km !== null && (
            <small>
              Point Nemo distance: {exposure.point_nemo_reference_km.toLocaleString()} km ({exposure.point_nemo_note})
            </small>
          )}
        </div>

        {/* 4 & 5. Observation Search Area Update */}
        {effectiveObs && (
          <div className="reentry-card">
            <h3>4 &amp; 5. Observation Review Area Update</h3>
            <div>
              <span className={`reentry-badge ${effectiveObs.conflict_detected ? "stale" : "good"}`}>
                {effectiveObs.status}
              </span>
            </div>
            <p>{effectiveObs.headline}</p>
            <small>
              Original area: {effectiveObs.original_area_km2.toLocaleString()} km² → Revised area: {effectiveObs.revised_area_km2.toLocaleString()} km² ({effectiveObs.area_change_pct >= 0 ? "+" : ""}{effectiveObs.area_change_pct}%) · Used: {effectiveObs.observations_used_count} · Excluded: {effectiveObs.excluded_count}
            </small>
            {effectiveObs.conflict_explanation && (
              <small className="reentry-badge stale">{effectiveObs.conflict_explanation}</small>
            )}
            {effectiveObs.excluded_reports.length > 0 && (
              <small>
                <strong>Audit exclusions:</strong>{" "}
                {effectiveObs.excluded_reports.map((e) => `${e.obs_id} [${e.code}]`).join(", ")}
              </small>
            )}
            <small>{effectiveObs.safety_notice}</small>
          </div>
        )}
      </div>

      <footer>
        <button
          className="primary"
          onClick={() =>
            downloadBlob(
              `${result.event_id}-reentry-simulation.json`,
              JSON.stringify(buildExportJsonPayload(result, effectiveObs, activeContour), null, 2),
              "application/json",
            )
          }
        >
          Export JSON
        </button>
        <button
          onClick={() =>
            downloadBlob(
              `${result.event_id}-reentry-footprint.geojson`,
              JSON.stringify(
                buildExportGeoJson(result, effectiveObs, activeContour, showExerciseSamples),
                null,
                2,
              ),
              "application/geo+json",
            )
          }
        >
          Export GeoJSON
        </button>
        <button onClick={onExitAll}>Clear &amp; Return</button>
      </footer>
    </section>
  );
}
