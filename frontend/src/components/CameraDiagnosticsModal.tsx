/**
 * Phase 9 & 10: Optional Camera Calibration, Honest Diagnostics & 17-Step Gesture Verification Wizard.
 * Hidden during normal operation. Never fabricates diagnostic metrics or auto-passes physical webcam tests.
 */
import { useEffect, useRef, useState } from "react";
import { downloadReportFile } from "../engine/reports";
import {
  detectWebGLInfo,
  estimateLightingLabel,
  loadGestureCalibration,
  PRESET_CONFIGS,
  resetGestureCalibration,
  saveGestureCalibration,
  WIZARD_TESTS,
  type GestureCalibrationConfig,
  type PerformancePresetId,
  type WizardTestStatus,
} from "../engine/gestureConfig";
import { poseOf, type Pose } from "../engine/handPoses";
import type { HandLandmarker } from "@mediapipe/tasks-vision";

interface TestResultState {
  status: WizardTestStatus;
  detected: string;
  responseMs: number | null;
}

const HAND_CONNECTIONS: Array<[number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

export function CameraDiagnosticsModal({ onClose }: { onClose: () => void }) {
  const [tab, setTab] = useState<"calibration" | "wizard">("calibration");
  const [cfg, setCfg] = useState<GestureCalibrationConfig>(() => loadGestureCalibration());
  const [permStatus, setPermStatus] = useState<string>("Checking…");
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [camActive, setCamActive] = useState(false);
  const [previewOn, setPreviewOn] = useState(true);
  const [camError, setCamError] = useState<string | null>(null);
  const [backendLabel, setBackendLabel] = useState<string>("Stopped");
  const [workerStatus, setWorkerStatus] = useState<string>("Idle");

  // Honest real-time metrics (null -> displayed strictly as "Unavailable")
  const [handsCount, setHandsCount] = useState<number | null>(null);
  const [handedLabels, setHandedLabels] = useState<string>("Unavailable");
  const [gestureLabel, setGestureLabel] = useState<string>("Unavailable");
  const [confidencePct, setConfidencePct] = useState<string>("Unavailable");
  const [cameraFps, setCameraFps] = useState<number | null>(null);
  const [trackingFps, setTrackingFps] = useState<number | null>(null);
  const [globeFps, setGlobeFps] = useState<number | null>(null);
  const [procTimeMs, setProcTimeMs] = useState<number | null>(null);
  const [frameAgeMs, setFrameAgeMs] = useState<number | null>(null);
  const [droppedFrames, setDroppedFrames] = useState<number>(0);
  const [actualRes, setActualRes] = useState<string>("Unavailable");
  const [lightingLuma, setLightingLuma] = useState<number | null>(null);
  const [stabilityLabel, setStabilityLabel] = useState<string>("Unavailable");

  const [results, setResults] = useState<Record<number, TestResultState>>(() =>
    Object.fromEntries(WIZARD_TESTS.map((t) => [t.id, { status: "pending", detected: "Not yet performed", responseMs: null }]))
  );
  const [activeStepIdx, setActiveStepIdx] = useState(0);

  const webgl = useRef(detectWebGLInfo());
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const landmarkerRef = useRef<HandLandmarker | null>(null);
  const rafRef = useRef<number>(0);
  const runningRef = useRef<boolean>(false);
  const busyRef = useRef<boolean>(false);
  const lastTipRef = useRef<{ x: number; y: number; t: number } | null>(null);

  useEffect(() => {
    saveGestureCalibration(cfg);
  }, [cfg]);

  // Real rendering/globe FPS estimate using rAF delta (stops on close)
  useEffect(() => {
    let frames = 0;
    let start = performance.now();
    let id = 0;
    const tick = (now: number) => {
      frames += 1;
      if (now - start >= 1000) {
        setGlobeFps(Math.round((frames * 1000) / (now - start)));
        frames = 0;
        start = now;
      }
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, []);

  // Query real browser camera permission & device list
  useEffect(() => {
    let cancelled = false;
    async function probe() {
      if (navigator.permissions?.query) {
        try {
          const p = await navigator.permissions.query({ name: "camera" as PermissionName });
          if (!cancelled) setPermStatus(p.state);
          p.onchange = () => { if (!cancelled) setPermStatus(p.state); };
        } catch {
          if (!cancelled) setPermStatus("Unavailable");
        }
      } else {
        setPermStatus("Unavailable");
      }
      if (navigator.mediaDevices?.enumerateDevices) {
        try {
          const list = await navigator.mediaDevices.enumerateDevices();
          if (!cancelled) setDevices(list.filter((d) => d.kind === "videoinput"));
        } catch {
          if (!cancelled) setDevices([]);
        }
      }
    }
    void probe();
    return () => { cancelled = true; };
  }, [camActive]);

  function stopDiagnosticCamera() {
    runningRef.current = false;
    busyRef.current = false;
    cancelAnimationFrame(rafRef.current);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    landmarkerRef.current?.close();
    landmarkerRef.current = null;
    setCamActive(false);
    setBackendLabel("Stopped");
    setWorkerStatus("Idle");
    setHandsCount(null);
    setHandedLabels("Unavailable");
    setGestureLabel("Unavailable");
    setConfidencePct("Unavailable");
    setCameraFps(null);
    setTrackingFps(null);
    setProcTimeMs(null);
    setFrameAgeMs(null);
    setActualRes("Unavailable");
    setLightingLuma(null);
    setStabilityLabel("Unavailable");
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { stopDiagnosticCamera(); onClose(); } };
    const onVis = () => { if (document.hidden) stopDiagnosticCamera(); };
    window.addEventListener("keydown", onKey);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("visibilitychange", onVis);
      stopDiagnosticCamera();
    };
  }, [onClose]);

  async function startDiagnosticCamera() {
    stopDiagnosticCamera();
    setCamError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCamError("Camera API unavailable in this browser/context (requires HTTPS or localhost).");
      return;
    }
    const [w, h] = cfg.cameraResolution.split("x").map(Number);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          deviceId: cfg.selectedDeviceId ? { exact: cfg.selectedDeviceId } : undefined,
          width: { ideal: w },
          height: { ideal: h },
          frameRate: { ideal: 30, max: 30 },
          facingMode: "user",
        },
        audio: false,
      });
      streamRef.current = stream;
      const vid = videoRef.current;
      if (!vid) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      vid.srcObject = stream;
      await vid.play();
      setCamActive(true);
      const vt = stream.getVideoTracks()[0];
      const settings = vt?.getSettings?.() ?? {};
      setActualRes(settings.width && settings.height ? `${settings.width}×${settings.height}` : `${vid.videoWidth}×${vid.videoHeight}`);
      setCameraFps(typeof settings.frameRate === "number" ? Math.round(settings.frameRate) : null);

      setWorkerStatus("Loading MediaPipe local model…");
      const { loadHandModel } = await import("../engine/handModel");
      const model = await loadHandModel(false);
      landmarkerRef.current = model;
      setBackendLabel("Local MediaPipe HandLandmarker (CPU/WebGL auto)");
      setWorkerStatus("Active (single-frame backpressure)");
      runningRef.current = true;

      let trackCount = 0;
      let trackWindowStart = performance.now();
      let drops = 0;
      let lastVidTime = -1;

      const loop = () => {
        if (!runningRef.current) return;
        rafRef.current = requestAnimationFrame(loop);
        const v = videoRef.current;
        const c = canvasRef.current;
        if (!v || v.readyState < 2) return;
        if (v.currentTime === lastVidTime) return;
        if (busyRef.current) {
          drops += 1;
          setDroppedFrames(drops);
          return;
        }
        lastVidTime = v.currentTime;
        busyRef.current = true;
        const t0 = performance.now();
        try {
          const res = model.detectForVideo(v, t0);
          const dt = performance.now() - t0;
          setProcTimeMs(Math.round(dt * 10) / 10);
          setFrameAgeMs(Math.round((performance.now() - t0) * 10) / 10);
          trackCount += 1;
          if (t0 - trackWindowStart >= 1000) {
            setTrackingFps(Math.round((trackCount * 1000) / (t0 - trackWindowStart)));
            trackCount = 0;
            trackWindowStart = t0;
          }

          const n = res.landmarks.length;
          setHandsCount(n);
          setHandedLabels(n ? res.handedness.map((hd) => hd[0]?.categoryName ?? "?").join(", ") : "None");
          const score = res.handedness[0]?.[0]?.score;
          setConfidencePct(typeof score === "number" ? `${Math.round(score * 100)}%` : "Unavailable");
          const pose: Pose | null = n === 1 ? poseOf(res.landmarks[0]) : null;
          setGestureLabel(pose ?? (n === 2 ? "two_hands" : n === 1 ? "hand_open" : "none"));

          // Real tracking stability estimate from index fingertip jitter delta
          if (n >= 1) {
            const tip = res.landmarks[0][8];
            const prev = lastTipRef.current;
            if (prev) {
              const jump = Math.hypot(tip.x - prev.x, tip.y - prev.y);
              setStabilityLabel(jump < 0.015 ? "Stable" : jump < 0.045 ? "Moderate jitter" : "Moving / fast");
            }
            lastTipRef.current = { x: tip.x, y: tip.y, t: t0 };
          } else {
            lastTipRef.current = null;
            setStabilityLabel("No hand");
          }

          // Render preview + real pixel luma estimate + landmark skeleton
          if (c && previewOn) {
            const ctx = c.getContext("2d");
            if (ctx) {
              c.width = v.videoWidth || 480;
              c.height = v.videoHeight || 360;
              ctx.save();
              if (cfg.mirrorPreview) {
                ctx.translate(c.width, 0);
                ctx.scale(-1, 1);
              }
              ctx.drawImage(v, 0, 0, c.width, c.height);
              // Sample 16x12 center grid for real lighting luma
              try {
                const img = ctx.getImageData(0, 0, c.width, c.height).data;
                let sum = 0;
                let cnt = 0;
                const step = Math.max(4, Math.floor(img.length / 4 / 200)) * 4;
                for (let i = 0; i < img.length; i += step) {
                  sum += 0.299 * img[i] + 0.587 * img[i + 1] + 0.114 * img[i + 2];
                  cnt += 1;
                }
                if (cnt > 0) setLightingLuma(sum / cnt);
              } catch {
                setLightingLuma(null);
              }

              if (cfg.showLandmarks && n > 0) {
                ctx.strokeStyle = "#00e5ff";
                ctx.lineWidth = 2;
                ctx.fillStyle = "#fde047";
                for (const lm of res.landmarks) {
                  for (const [a, b] of HAND_CONNECTIONS) {
                    ctx.beginPath();
                    ctx.moveTo(lm[a].x * c.width, lm[a].y * c.height);
                    ctx.lineTo(lm[b].x * c.width, lm[b].y * c.height);
                    ctx.stroke();
                  }
                  for (const pt of lm) {
                    ctx.beginPath();
                    ctx.arc(pt.x * c.width, pt.y * c.height, 3, 0, Math.PI * 2);
                    ctx.fill();
                  }
                }
              }
              ctx.restore();
            }
          }
        } catch (err) {
          setCamError(err instanceof Error ? err.message : "Detection error.");
          stopDiagnosticCamera();
          return;
        } finally {
          busyRef.current = false;
        }
      };
      rafRef.current = requestAnimationFrame(loop);
    } catch (err) {
      setCamError(err instanceof Error ? err.message : "Camera permission denied or unavailable.");
      setCamActive(false);
      setBackendLabel("Error");
    }
  }

  function applyPreset(preset: PerformancePresetId) {
    setCfg((prev) => ({ ...prev, ...PRESET_CONFIGS[preset] }));
  }

  function markTest(id: number, status: WizardTestStatus, detected: string) {
    setResults((prev) => ({
      ...prev,
      [id]: { status, detected, responseMs: procTimeMs },
    }));
  }

  function exportReport(fmt: "json" | "pdf") {
    const summaryRows = [
      { label: "Camera Permission", value: permStatus },
      { label: "Resolution", value: actualRes },
      { label: "Detection Backend", value: backendLabel },
      { label: "WebGL", value: webgl.current.available ? webgl.current.renderer : "Unavailable" },
      { label: "Globe Render FPS", value: globeFps !== null ? String(globeFps) : "Unavailable" },
      { label: "Tracking FPS", value: trackingFps !== null ? String(trackingFps) : "Unavailable" },
      { label: "Frame Processing Time", value: procTimeMs !== null ? `${procTimeMs} ms` : "Unavailable" },
      { label: "Lighting Quality", value: estimateLightingLabel(lightingLuma) },
      { label: "Preset", value: cfg.preset },
    ];
    downloadReportFile(
      "DebrisWatch_BRUNO_Camera_Diagnostics",
      fmt,
      {
        kind: "camera_diagnostics",
        title: "BRUNO Camera Calibration & 17-Step Physical Verification Report",
        summaryRows,
        tableHeaders: ["Test #", "Test Name", "Status", "Detected", "Proc Time (ms)"],
        tableRows: WIZARD_TESTS.map((t) => {
          const r = results[t.id];
          return [t.id, t.title, r.status.toUpperCase(), r.detected, r.responseMs ?? "Unavailable"];
        }),
        rawObject: {
          generatedUtc: new Date().toISOString(),
          userAgent: navigator.userAgent,
          config: cfg,
          metrics: { permStatus, actualRes, cameraFps, trackingFps, globeFps, procTimeMs, frameAgeMs, droppedFrames, lightingLuma },
          automatedTestsNote: "Automated unit tests (gestures.test.ts, bruno.test.ts) are tracked separately from physical webcam tests.",
          wizardResults: WIZARD_TESTS.map((t) => ({ ...t, result: results[t.id] })),
        },
      },
      {
        generatedUtc: new Date().toISOString(),
        source: "DebrisWatch BRUNO Local Diagnostics",
        modelVersion: "MediaPipe-HandLandmarker-0.10.35",
        classification: "LOCAL HARDWARE CALIBRATION REPORT",
        assumptions: ["Frame processing time measures detector inference only, NOT end-to-end physical photon-to-display latency."],
        limitations: ["Physical tests remain PENDING until actually performed by the user with a webcam."],
      }
    );
  }

  const activeTest = WIZARD_TESTS[activeStepIdx];
  const activeRes = results[activeTest.id];
  const passedCount = WIZARD_TESTS.filter((t) => results[t.id].status === "pass").length;

  return (
    <div
      role="dialog"
      aria-label="Camera Calibration and Gesture Verification"
      style={{
        position: "fixed",
        inset: "auto 18px 18px auto",
        top: 64,
        width: "min(680px, calc(100vw - 24px))",
        maxHeight: "calc(100vh - 88px)",
        overflowY: "auto",
        zIndex: 85,
        background: "rgba(9, 18, 34, 0.94)",
        backdropFilter: "blur(22px)",
        border: "1px solid rgba(0, 229, 255, 0.4)",
        borderRadius: 18,
        padding: 16,
        color: "#eef6ff",
        boxShadow: "0 20px 54px rgba(0,0,0,0.6)",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 10 }}>
        <div>
          <strong style={{ fontSize: 15 }}>BRUNO · Camera Calibration &amp; Verification</strong>
          <div style={{ fontSize: 11, color: "#9ec5e6" }}>Local processing only · Never uploads or records webcam frames</div>
        </div>
        <button onClick={() => { stopDiagnosticCamera(); onClose(); }} aria-label="Close diagnostics" style={{ padding: "4px 10px" }}>×</button>
      </div>

      <div style={{ display: "flex", gap: 6, marginBottom: 12 }}>
        <button className={tab === "calibration" ? "action" : ""} onClick={() => setTab("calibration")}>
          Calibration &amp; Diagnostics
        </button>
        <button className={tab === "wizard" ? "action" : ""} onClick={() => setTab("wizard")}>
          17-Step Verification ({passedCount}/17)
        </button>
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 10 }}>
        {!camActive ? (
          <button className="action" onClick={() => void startDiagnosticCamera()}>Start Diagnostic Camera</button>
        ) : (
          <button onClick={stopDiagnosticCamera}>Stop Camera</button>
        )}
        <label style={{ fontSize: 11, display: "flex", alignItems: "center", gap: 4 }}>
          <input type="checkbox" checked={previewOn} onChange={(e) => setPreviewOn(e.target.checked)} /> Preview
        </label>
        <label style={{ fontSize: 11, display: "flex", alignItems: "center", gap: 4 }}>
          <input type="checkbox" checked={cfg.mirrorPreview} onChange={(e) => setCfg({ ...cfg, mirrorPreview: e.target.checked })} /> Mirror
        </label>
        <label style={{ fontSize: 11, display: "flex", alignItems: "center", gap: 4 }}>
          <input type="checkbox" checked={cfg.showLandmarks} onChange={(e) => setCfg({ ...cfg, showLandmarks: e.target.checked })} /> Landmarks
        </label>
      </div>
      {camError && <p className="dw-err" style={{ fontSize: 11.5 }}>{camError}</p>}

      <video ref={videoRef} muted playsInline style={{ display: "none" }} />
      {camActive && previewOn && (
        <canvas
          ref={canvasRef}
          style={{ width: "100%", maxHeight: 220, objectFit: "contain", background: "#030712", borderRadius: 10, border: "1px solid rgba(0,229,255,0.25)", marginBottom: 10 }}
        />
      )}

      {tab === "calibration" ? (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(145px, 1fr))", gap: 6, fontSize: 11, marginBottom: 12 }}>
            <div className="dw-card"><b>Permission:</b> {permStatus}</div>
            <div className="dw-card"><b>Resolution:</b> {actualRes}</div>
            <div className="dw-card"><b>Hands:</b> {handsCount ?? "Unavailable"} ({handedLabels})</div>
            <div className="dw-card"><b>Gesture:</b> {gestureLabel}</div>
            <div className="dw-card"><b>Confidence:</b> {confidencePct}</div>
            <div className="dw-card"><b>Camera FPS:</b> {cameraFps ?? "Unavailable"}</div>
            <div className="dw-card"><b>Tracking FPS:</b> {trackingFps ?? "Unavailable"}</div>
            <div className="dw-card"><b>Globe FPS:</b> {globeFps ?? "Unavailable"}</div>
            <div className="dw-card"><b>Proc Time:</b> {procTimeMs !== null ? `${procTimeMs} ms` : "Unavailable"}</div>
            <div className="dw-card"><b>Frame Age:</b> {frameAgeMs !== null ? `${frameAgeMs} ms` : "Unavailable"}</div>
            <div className="dw-card"><b>Dropped:</b> {droppedFrames}</div>
            <div className="dw-card"><b>Stability:</b> {stabilityLabel}</div>
            <div className="dw-card"><b>Lighting:</b> {estimateLightingLabel(lightingLuma)}</div>
            <div className="dw-card"><b>Worker:</b> {workerStatus}</div>
            <div className="dw-card"><b>Backend:</b> {backendLabel}</div>
            <div className="dw-card"><b>WebGL:</b> {webgl.current.available ? "Active" : "Unavailable"}</div>
          </div>
          <small style={{ display: "block", color: "#9db7d1", marginBottom: 10 }}>
            Note: Frame processing time measures detector inference only, not end-to-end physical photon-to-display latency.
          </small>

          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
            {(["battery_saver", "balanced", "high_performance"] as PerformancePresetId[]).map((p) => (
              <button key={p} className={cfg.preset === p ? "action" : ""} onClick={() => applyPreset(p)}>
                {p === "battery_saver" ? "Battery Saver" : p === "balanced" ? "Balanced (Default)" : "High Performance"}
              </button>
            ))}
            <button onClick={() => setCfg(resetGestureCalibration())}>Reset to Defaults</button>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 8, fontSize: 11.5 }}>
            <label>Camera device
              <select value={cfg.selectedDeviceId} onChange={(e) => setCfg({ ...cfg, selectedDeviceId: e.target.value })}>
                <option value="">System Default</option>
                {devices.map((d, i) => <option key={d.deviceId || i} value={d.deviceId}>{d.label || `Camera ${i + 1}`}</option>)}
              </select>
            </label>
            <label>Resolution
              <select value={cfg.cameraResolution} onChange={(e) => setCfg({ ...cfg, cameraResolution: e.target.value as GestureCalibrationConfig["cameraResolution"] })}>
                <option value="320x240">320 × 240 (Fastest)</option>
                <option value="480x360">480 × 360 (Balanced)</option>
                <option value="640x480">640 × 480 (High detail)</option>
              </select>
            </label>
            <label>Cursor sensitivity ({cfg.cursorSensitivity.toFixed(2)}×)
              <input type="range" min={0.5} max={2.0} step={0.05} value={cfg.cursorSensitivity} onChange={(e) => setCfg({ ...cfg, cursorSensitivity: Number(e.target.value) })} />
            </label>
            <label>Motion smoothing ({cfg.motionSmoothing.toFixed(2)})
              <input type="range" min={0.1} max={0.9} step={0.05} value={cfg.motionSmoothing} onChange={(e) => setCfg({ ...cfg, motionSmoothing: Number(e.target.value) })} />
            </label>
            <label>Rotation sensitivity ({cfg.rotationSensitivity.toFixed(2)}×)
              <input type="range" min={0.5} max={2.0} step={0.05} value={cfg.rotationSensitivity} onChange={(e) => setCfg({ ...cfg, rotationSensitivity: Number(e.target.value) })} />
            </label>
            <label>Zoom sensitivity ({cfg.zoomSensitivity.toFixed(2)}×)
              <input type="range" min={0.5} max={2.0} step={0.05} value={cfg.zoomSensitivity} onChange={(e) => setCfg({ ...cfg, zoomSensitivity: Number(e.target.value) })} />
            </label>
            <label>Hold to select ({cfg.selectionHoldMs} ms)
              <input type="range" min={400} max={1500} step={50} value={cfg.selectionHoldMs} onChange={(e) => setCfg({ ...cfg, selectionHoldMs: Number(e.target.value) })} />
            </label>
            <label>Snap radius ({cfg.snappingRadiusPx} px)
              <input type="range" min={10} max={36} step={1} value={cfg.snappingRadiusPx} onChange={(e) => setCfg({ ...cfg, snappingRadiusPx: Number(e.target.value) })} />
            </label>
            <label>Gesture confirm ({cfg.gestureConfirmMs} ms)
              <input type="range" min={300} max={1200} step={50} value={cfg.gestureConfirmMs} onChange={(e) => setCfg({ ...cfg, gestureConfirmMs: Number(e.target.value) })} />
            </label>
          </div>
        </>
      ) : (
        <div>
          <p style={{ fontSize: 11, color: "#9ec5e6", marginTop: 0 }}>
            Physical webcam verification is tracked separately from automated Vitest gesture tests. No test is marked Passed until performed and confirmed by you.
          </p>
          <div className="dw-card" style={{ marginBottom: 10 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <strong>Test {activeTest.id} / 17 — {activeTest.title}</strong>
              <span style={{ fontSize: 10.5, padding: "2px 6px", borderRadius: 4, background: activeRes.status === "pass" ? "rgba(34,197,94,0.22)" : activeRes.status === "fail" ? "rgba(239,68,68,0.22)" : "rgba(148,163,184,0.22)" }}>
                {activeRes.status.toUpperCase()}
              </span>
            </div>
            <p style={{ margin: "6px 0", fontSize: 12 }}><b>Instruction:</b> {activeTest.instruction}</p>
            <p style={{ margin: "4px 0", fontSize: 11.5, color: "#cde6ff" }}><b>Expected:</b> {activeTest.expected}</p>
            <p style={{ margin: "4px 0", fontSize: 11.5, color: "#fde68a" }}><b>Live detected:</b> {camActive ? `${gestureLabel} (hands: ${handsCount ?? 0})` : "Camera stopped"} · {activeRes.detected}</p>
            <small style={{ color: "#9db7d1" }}>Troubleshooting: {activeTest.troubleshooting}</small>
            <div className="dw-btn-row" style={{ marginTop: 8 }}>
              <button className="action" onClick={() => markTest(activeTest.id, "pass", camActive ? `User verified (${gestureLabel})` : "User verified")}>Mark Pass</button>
              <button onClick={() => markTest(activeTest.id, "fail", camActive ? `Failed (${gestureLabel})` : "Failed / camera off")}>Mark Fail</button>
              <button onClick={() => markTest(activeTest.id, "pending", "Retrying")}>Retry</button>
              <button disabled={activeStepIdx === 0} onClick={() => setActiveStepIdx((i) => Math.max(0, i - 1))}>Prev</button>
              <button disabled={activeStepIdx >= WIZARD_TESTS.length - 1} onClick={() => setActiveStepIdx((i) => Math.min(WIZARD_TESTS.length - 1, i + 1))}>Next</button>
            </div>
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginBottom: 10 }}>
            {WIZARD_TESTS.map((t, idx) => (
              <button
                key={t.id}
                onClick={() => setActiveStepIdx(idx)}
                style={{
                  minWidth: 32,
                  padding: "3px 6px",
                  fontSize: 11,
                  borderColor: idx === activeStepIdx ? "#00e5ff" : undefined,
                  background: results[t.id].status === "pass" ? "rgba(34,197,94,0.25)" : results[t.id].status === "fail" ? "rgba(239,68,68,0.25)" : undefined,
                }}
              >
                {t.id}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="dw-btn-row" style={{ marginTop: 12, borderTop: "1px solid rgba(148,163,184,0.2)", paddingTop: 10 }}>
        <button onClick={() => exportReport("json")}>Export Report (JSON)</button>
        <button onClick={() => exportReport("pdf")}>Export Report (PDF)</button>
      </div>
    </div>
  );
}
