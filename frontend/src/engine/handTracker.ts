// Adapted from SAGAR-TAMANG/ultron-by-sagar-builds lib/handTracker.ts.
// Copyright (c) 2026 Sagar Tamang, MIT. See docs/ULTRON-LICENSE.txt.
import type { HandLandmarker, NormalizedLandmark } from "@mediapipe/tasks-vision";
import { poseOf, PoseHold, type HandAction, type Pose } from "./handPoses";
import type { Reply, Sample } from "../workers/handDetection.worker";

// Landmark indices (MediaPipe hand model)
const WRIST = 0;
const THUMB_TIP = 4;
const INDEX_TIP = 8;
const MIDDLE_MCP = 9;

// Pinch hysteresis: thumb–index distance relative to hand size
const PINCH_ON = 0.32;
const PINCH_OFF = 0.45;

// How strongly hand movement rotates the orb (radians per normalized unit)
const ROTATE_SPEED = 5.0;
// Smoothing factor for grab-point tracking (0..1, higher = snappier)
const SMOOTHING = 0.35;

export type GestureMode = "idle" | "spin" | "zoom";

export interface TrackerStatus {
  hands: number;
  mode: GestureMode;
  pose?: Pose | null;
}

export interface HandTrackerCallbacks {
  /** Called when a single pinched hand drags: deltas in mirrored normalized coords. */
  onRotate(deltaTheta: number, deltaPhi: number): void;
  /** Called when both hands pinch and spread/close: multiply camera distance by factor. */
  onZoom(factor: number): void;
  onPoint(point: Point | null): void;
  onAction?(action: HandAction): void;
  onFailure(): void;
  onStatus(status: TrackerStatus): void;
}

interface Point {
  x: number;
  y: number;
}

interface HandState {
  pinching: boolean;
  grab: Point; // smoothed pinch midpoint, mirrored
}

export class HandTracker {
  private video: HTMLVideoElement;
  private stopped = false;
  private lastFrame = -100;
  private callbacks: HandTrackerCallbacks;
  private landmarker: HandLandmarker | null = null;
  private stream: MediaStream | null = null;
  private worker: Worker | null = null;
  private busy = false;
  private warmedUp = false;
  private timeout = 0;
  private cancelInit: (() => void) | null = null;
  private videoId: number | null = null;
  private rafId = 0;
  private running = false;
  private lastVideoTime = -1;

  // keyed by handedness label so state survives re-ordering between frames
  private handStates = new Map<string, HandState>();
  private prevMode: GestureMode = "idle";
  private prevSpinLabel: string | null = null;
  private prevSpinGrab: Point | null = null;
  private prevZoomDist: number | null = null;
  private action = new PoseHold();
  private lastStatus: TrackerStatus = { hands: 0, mode: "idle" };

  constructor(video: HTMLVideoElement, callbacks: HandTrackerCallbacks) {
    this.video = video;
    this.callbacks = callbacks;
  }

  async start(): Promise<void> {
    const source = await navigator.mediaDevices.getUserMedia({
      video: {
        width: { ideal: 480 },
        height: { ideal: 360 },
        frameRate: { ideal: 30, max: 30 },
        facingMode: "user",
      },
      audio: false,
    });
    if (this.stopped) {
      source.getTracks().forEach((t) => t.stop());
      return;
    }
    this.stream = source;
    source.getVideoTracks()[0]?.addEventListener("ended", () => {
      if (!this.stopped) this.callbacks.onFailure();
    });
    this.video.srcObject = source;
    await this.video.play();

    if (this.stopped) return;
    await this.initDetector();
    if (this.stopped) return;
    this.running = true;
    this.schedule();
  }

  private async initDetector() {
    if (typeof Worker !== "undefined" && typeof OffscreenCanvas !== "undefined" &&
        (typeof VideoFrame !== "undefined" || typeof createImageBitmap !== "undefined")) {
      try {
        const worker = new Worker(
          new URL("../workers/handDetection.worker.ts", import.meta.url),
          { type: "module", name: "bruno-hands" },
        );
        this.worker = worker;
        const ready = await new Promise<boolean>((resolve) => {
          this.cancelInit = () => resolve(false);
          this.timeout = window.setTimeout(this.cancelInit, 20000);
          worker.onerror = () => resolve(false);
          worker.onmessageerror = () => resolve(false);
          worker.onmessage = ({data}: MessageEvent<Reply>) => resolve(data.kind === "ready");
        });
        this.cancelInit = null;
        window.clearTimeout(this.timeout);
        if (this.stopped) return;
        if (ready) {
          worker.onmessage = ({data}: MessageEvent<Reply>) => {
            if (this.stopped || worker !== this.worker) return;
            if (data.kind !== "result") return this.switchToLocal();
            window.clearTimeout(this.timeout);
            this.busy = false;
            this.warmedUp = true;
            if (performance.now() - this.lastFrame > 350) {
              // A stalled camera must not apply an old drag or complete a selection.
              this.processHands([], []);
              return;
            }
            this.processHands(data.landmarks, data.labels);
          };
          worker.onerror = this.switchToLocal;
          worker.onmessageerror = this.switchToLocal;
          return;
        }
      } catch {
        // Browsers can restrict workers and camera frame transfer independently.
      }
      this.worker?.terminate();
      this.worker = null;
    }
    await this.initLocal();
  }

  private async initLocal() {
    const { loadHandModel } = await import("./handModel");
    if (this.stopped) return;
    const model = await loadHandModel(false);
    if (this.stopped) model.close();
    else this.landmarker = model;
  }

  private switchToLocal = () => {
    if (!this.worker || this.stopped) return;
    window.clearTimeout(this.timeout);
    this.worker.terminate();
    this.worker = null;
    this.busy = false;
    this.processHands([], []);
    void this.initLocal().catch(this.fail);
  };

  private fail = () => {
    if (this.stopped) return;
    this.stop();
    this.callbacks.onFailure();
  };

  stop(): void {
    this.stopped = true;
    this.running = false;
    this.cancelInit?.();
    window.clearTimeout(this.timeout);
    if (this.videoId !== null) this.video.cancelVideoFrameCallback(this.videoId);
    cancelAnimationFrame(this.rafId);
    this.worker?.terminate();
    this.worker = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video.srcObject = null;
    this.handStates.clear();
    this.landmarker?.close();
    this.landmarker = null;
  }

  private schedule() {
    if (typeof this.video.requestVideoFrameCallback === "function") {
      this.videoId = this.video.requestVideoFrameCallback(this.loop);
    } else {
      this.rafId = requestAnimationFrame(this.loop);
    }
  }

  private async transferFrame(worker: Worker, timestamp: number) {
    let frame: Sample["frame"] | undefined;
    try {
      frame = typeof VideoFrame !== "undefined"
        ? new VideoFrame(this.video, {timestamp: Math.round(timestamp * 1000)})
        : await createImageBitmap(this.video);
      if (this.stopped || this.worker !== worker) {
        frame.close();
        return;
      }
      worker.postMessage({frame, timestamp} satisfies Sample, [frame]);
    } catch {
      frame?.close();
      this.switchToLocal();
    }
  }

  private loop = () => {
    if (!this.running) return;
    this.schedule();
    // Keep at most one sample in flight. Never replay an old queue of gestures.
    if (this.busy || this.video.readyState < 2) return;
    if (this.video.currentTime === this.lastVideoTime) return;
    const now = performance.now();
    if (!this.worker && (!this.landmarker || now - this.lastFrame < 62)) return;
    this.lastVideoTime = this.video.currentTime;
    this.lastFrame = now;
    if (this.worker) {
      this.busy = true;
      // WebGL setup and the first inference can be slow on software renderers.
      this.timeout = window.setTimeout(this.switchToLocal, this.warmedUp ? 4000 : 18000);
      void this.transferFrame(this.worker, now);
      return;
    }
    try {
      const result = this.landmarker!.detectForVideo(this.video, now);
      this.processHands(
        result.landmarks,
        result.handedness.map((h, i) => h[0]?.categoryName ?? String(i)),
      );
    } catch {
      this.fail();
    }
  };

  private processHands(
    landmarks: NormalizedLandmark[][],
    labels: string[],
  ): void {
    const candidate = landmarks.length === 1 ? poseOf(landmarks[0]) : null;
    const pinchedGrabs: Point[] = [];
    const seen = new Set<string>();
    let spinLabel: string | null = null;

    landmarks.forEach((lm, i) => {
      const label = labels[i];
      seen.add(label);

      const handScale = dist2d(lm[WRIST], lm[MIDDLE_MCP]);
      if (handScale < 1e-6) return;
      const pinchRatio = dist2d(lm[THUMB_TIP], lm[INDEX_TIP]) / handScale;

      // Mirrored so hand-right = screen-right from the user's perspective
      const raw: Point = {
        x: 1 - (lm[THUMB_TIP].x + lm[INDEX_TIP].x) / 2,
        y: (lm[THUMB_TIP].y + lm[INDEX_TIP].y) / 2,
      };

      let state = this.handStates.get(label);
      if (!state) {
        state = { pinching: false, grab: raw };
        this.handStates.set(label, state);
      }

      // Hysteresis so the pinch doesn't flicker on/off at the threshold
      if (state.pinching && pinchRatio > PINCH_OFF) state.pinching = false;
      else if (!state.pinching && pinchRatio < PINCH_ON) state.pinching = true;

      // Damp small tremors while responding quickly to intentional motion.
      const distance = Math.hypot(raw.x - state.grab.x, raw.y - state.grab.y);
      const blend = Math.min(0.83, SMOOTHING + 14 * distance);
      state.grab = {
        x: state.grab.x + (raw.x - state.grab.x) * blend,
        y: state.grab.y + (raw.y - state.grab.y) * blend,
      };

      // Folded fingertips in a fist can touch the thumb without a drag.
      if (candidate === "hide" || candidate === "open" || candidate === "clear")
        state.pinching = false;
      if (state.pinching) {
        spinLabel = label;
        pinchedGrabs.push(state.grab);
      }
    });

    // Drop state for hands that left the frame
    for (const key of this.handStates.keys()) {
      if (!seen.has(key)) this.handStates.delete(key);
    }

    const mode: GestureMode =
      pinchedGrabs.length >= 2
        ? "zoom"
        : pinchedGrabs.length === 1
          ? "spin"
          : "idle";

    // Reset reference points on any mode change to avoid jumps
    if (mode !== this.prevMode) {
      this.prevSpinGrab = null;
      this.prevZoomDist = null;
      this.prevMode = mode;
    }

    if (mode === "spin") {
      const grab = pinchedGrabs[0];
      if (this.prevSpinGrab && this.prevSpinLabel === spinLabel) {
        const dx = grab.x - this.prevSpinGrab.x;
        const dy = grab.y - this.prevSpinGrab.y;
        if (Math.abs(dx) > 1e-4 || Math.abs(dy) > 1e-4) {
          this.callbacks.onRotate(dx * ROTATE_SPEED, dy * ROTATE_SPEED);
        }
      }
      this.prevSpinGrab = grab;
      this.prevSpinLabel = spinLabel;
    } else if (mode === "zoom") {
      const d = Math.hypot(
        pinchedGrabs[0].x - pinchedGrabs[1].x,
        pinchedGrabs[0].y - pinchedGrabs[1].y,
      );
      if (this.prevZoomDist && d > 1e-4) {
        // Spread hands apart -> factor < 1 -> camera moves closer
        const factor = Math.min(1.18, Math.max(0.85, this.prevZoomDist / d));
        this.callbacks.onZoom(factor);
      }
      this.prevZoomDist = d;
    }

    const lm = landmarks[0];
    const pose = mode === "idle" ? candidate : null;
    this.emitStatus({ hands: landmarks.length, mode, pose });
    this.callbacks.onPoint(pose === "point" ? { x: 1 - lm[8].x, y: lm[8].y } : null);
    const action = this.action.sample(pose === "point" ? null : pose, performance.now());
    if (action) this.callbacks.onAction?.(action);
  }

  private emitStatus(status: TrackerStatus): void {
    if (
      status.hands !== this.lastStatus.hands ||
      status.pose !== this.lastStatus.pose ||
      status.mode !== this.lastStatus.mode
    ) {
      this.lastStatus = status;
      this.callbacks.onStatus(status);
    }
  }
}

function dist2d(a: NormalizedLandmark, b: NormalizedLandmark): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
