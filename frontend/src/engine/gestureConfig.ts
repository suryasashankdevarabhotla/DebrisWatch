/**
 * Calibration presets, persisted preferences, honest lighting/WebGL helpers,
 * and 17-step guided webcam gesture verification definitions for BRUNO.
 */

export type PerformancePresetId = "battery_saver" | "balanced" | "high_performance";

export interface GestureCalibrationConfig {
  preset: PerformancePresetId;
  cursorSensitivity: number; // 0.5 - 2.0
  motionSmoothing: number; // 0.1 - 0.9
  rotationSensitivity: number; // 0.5 - 2.0
  zoomSensitivity: number; // 0.5 - 2.0
  selectionHoldMs: number; // 400 - 1500
  snappingRadiusPx: number; // 10 - 36
  gestureConfirmMs: number; // 300 - 1200
  cameraResolution: "320x240" | "480x360" | "640x480";
  mirrorPreview: boolean;
  showLandmarks: boolean;
  selectedDeviceId: string;
}

export const PRESET_CONFIGS: Record<PerformancePresetId, Omit<GestureCalibrationConfig, "mirrorPreview" | "showLandmarks" | "selectedDeviceId">> = {
  battery_saver: {
    preset: "battery_saver",
    cursorSensitivity: 1.0,
    motionSmoothing: 0.45,
    rotationSensitivity: 0.9,
    zoomSensitivity: 0.9,
    selectionHoldMs: 850,
    snappingRadiusPx: 20,
    gestureConfirmMs: 650,
    cameraResolution: "320x240",
  },
  balanced: {
    preset: "balanced",
    cursorSensitivity: 1.0,
    motionSmoothing: 0.35,
    rotationSensitivity: 1.0,
    zoomSensitivity: 1.0,
    selectionHoldMs: 700,
    snappingRadiusPx: 16,
    gestureConfirmMs: 550,
    cameraResolution: "480x360",
  },
  high_performance: {
    preset: "high_performance",
    cursorSensitivity: 1.1,
    motionSmoothing: 0.25,
    rotationSensitivity: 1.15,
    zoomSensitivity: 1.15,
    selectionHoldMs: 600,
    snappingRadiusPx: 16,
    gestureConfirmMs: 450,
    cameraResolution: "640x480",
  },
};

export const DEFAULT_CALIBRATION: GestureCalibrationConfig = {
  ...PRESET_CONFIGS.balanced,
  mirrorPreview: true,
  showLandmarks: true,
  selectedDeviceId: "",
};

const STORAGE_KEY = "dw_gesture_calibration_v1";

export function loadGestureCalibration(): GestureCalibrationConfig {
  if (typeof window === "undefined" || !window.localStorage) return { ...DEFAULT_CALIBRATION };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CALIBRATION };
    const parsed = JSON.parse(raw) as Partial<GestureCalibrationConfig>;
    return {
      ...DEFAULT_CALIBRATION,
      ...parsed,
    };
  } catch {
    return { ...DEFAULT_CALIBRATION };
  }
}

export function saveGestureCalibration(cfg: GestureCalibrationConfig): void {
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore quota errors
  }
}

export function resetGestureCalibration(): GestureCalibrationConfig {
  const fresh = { ...DEFAULT_CALIBRATION };
  saveGestureCalibration(fresh);
  return fresh;
}

export function detectWebGLInfo(): { available: boolean; renderer: string } {
  if (typeof document === "undefined") return { available: false, renderer: "Unavailable" };
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
    if (!gl) return { available: false, renderer: "Unavailable" };
    const dbg = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : "WebGL Active";
    return { available: true, renderer };
  } catch {
    return { available: false, renderer: "Unavailable" };
  }
}

export function estimateLightingLabel(meanLuma0to255: number | null): string {
  if (meanLuma0to255 === null || !Number.isFinite(meanLuma0to255)) return "Unavailable";
  if (meanLuma0to255 < 45) return `Low (${Math.round(meanLuma0to255)}/255 — add front light)`;
  if (meanLuma0to255 > 215) return `Overexposed (${Math.round(meanLuma0to255)}/255 — reduce backlight)`;
  return `Good (${Math.round(meanLuma0to255)}/255)`;
}

export type WizardTestStatus = "pending" | "pass" | "fail";

export interface WizardTestDefinition {
  id: number;
  title: string;
  instruction: string;
  expected: string;
  troubleshooting: string;
  autoMatchHint: "camera" | "one_hand" | "two_hands" | "point" | "pinch" | "rotate" | "zoom_in" | "zoom_out" | "highlight" | "select" | "cycle" | "path" | "open" | "hide" | "clear" | "reset" | "voice";
}

export const WIZARD_TESTS: WizardTestDefinition[] = [
  { id: 1, title: "Camera connection", instruction: "Click Start Diagnostic Camera and grant browser permission.", expected: "Live video stream active at selected resolution.", troubleshooting: "Check Windows Camera Privacy settings, localhost/HTTPS URL, and close other apps using the webcam.", autoMatchHint: "camera" },
  { id: 2, title: "Single-hand detection", instruction: "Raise one hand clearly in front of the camera.", expected: "Detected hands reports 1 with Left/Right label.", troubleshooting: "Improve front lighting and keep the full palm inside the frame.", autoMatchHint: "one_hand" },
  { id: 3, title: "Two-hand detection", instruction: "Raise both hands into view simultaneously.", expected: "Detected hands reports 2.", troubleshooting: "Step slightly back so both wrists and palms fit inside the 480×360 view.", autoMatchHint: "two_hands" },
  { id: 4, title: "Index finger tracking", instruction: "Extend only your index finger with other fingers curled.", expected: "Gesture reads 'point' and cyan cursor follows fingertip.", troubleshooting: "Curl middle, ring, and pinky fingers fully and face palm gently toward the camera.", autoMatchHint: "point" },
  { id: 5, title: "Pinch recognition", instruction: "Pinch thumb tip and index fingertip together.", expected: "Gesture switches cleanly to pinch/spin mode.", troubleshooting: "Ensure thumb and index tips clearly touch without hiding behind the palm.", autoMatchHint: "pinch" },
  { id: 6, title: "Globe rotation", instruction: "Pinch one hand and drag smoothly left/right/up/down.", expected: "3D Earth rotates proportionally and stops immediately on release.", troubleshooting: "Use Hand Control on the main globe and keep movement steady.", autoMatchHint: "rotate" },
  { id: 7, title: "Zoom in", instruction: "Pinch with both hands and spread them apart.", expected: "Camera zooms smoothly toward Earth.", troubleshooting: "Keep both pinches visible and move slowly apart.", autoMatchHint: "zoom_in" },
  { id: 8, title: "Zoom out", instruction: "Pinch with both hands and bring them closer together.", expected: "Camera zooms away respecting globe limits.", troubleshooting: "Hold steady pinches before moving hands together.", autoMatchHint: "zoom_out" },
  { id: 9, title: "Satellite highlighting", instruction: "Point index finger near a visible satellite marker.", expected: "Cursor snaps within snapping radius and 3× magnifier appears.", troubleshooting: "Ensure satellites are on the visible side of Earth and not behind open panels.", autoMatchHint: "highlight" },
  { id: 10, title: "Satellite selection", instruction: "Hold steady on a highlighted satellite for 0.7 seconds.", expected: "Ring fills and Satellite Information card opens matching preview NORAD ID.", troubleshooting: "Increase Selection Hold Duration or Motion Smoothing if cursor trembles.", autoMatchHint: "select" },
  { id: 11, title: "Satellite cycling", instruction: "In a cluster, pause then slide fingertip gently left/right.", expected: "Preview cycles candidates and restarts hold timer.", troubleshooting: "Zoom slightly toward a dense orbital shell to find clustered markers.", autoMatchHint: "cycle" },
  { id: 12, title: "Trajectory activation", instruction: "Hold up index + middle fingers (V gesture) for ~0.55 s.", expected: "Yellow 30-minute predicted trajectory turns on for selected satellite.", troubleshooting: "Keep ring and pinky curled cleanly; ensure a satellite is selected first.", autoMatchHint: "path" },
  { id: 13, title: "Thumbs-up recognition", instruction: "Hold thumbs-up with other fingers curled for ~0.55 s.", expected: "Gesture reads 'open' and reopens the selected satellite card.", troubleshooting: "Point thumb straight upward clearly separated from curled fingers.", autoMatchHint: "open" },
  { id: 14, title: "Closed-fist recognition", instruction: "Hold a closed fist for ~0.55 s.", expected: "Gesture reads 'hide', closes card, retains selected satellite context.", troubleshooting: "Tuck thumb across fingers gently without pointing vertically.", autoMatchHint: "hide" },
  { id: 15, title: "Thumbs-down recognition", instruction: "Hold thumbs-down for ~0.85 s.", expected: "Gesture reads 'clear' and deselects the active satellite.", troubleshooting: "Point thumb clearly downward and hold steady past 0.85 s.", autoMatchHint: "clear" },
  { id: 16, title: "Whole Earth reset", instruction: "Hold an open palm with thumb spread for ~0.85 s.", expected: "Gesture reads 'reset', returns to whole Earth and clears selection.", troubleshooting: "Spread all five fingers flat facing the camera.", autoMatchHint: "reset" },
  { id: 17, title: "Gesture and voice interaction", instruction: "Select a satellite, hide card with fist, then say 'Hey Bruno, explain this satellite'.", expected: "BRUNO references the retained NORAD ID accurately.", troubleshooting: "Enable Hey Bruno before starting camera; check browser microphone permissions.", autoMatchHint: "voice" },
];
