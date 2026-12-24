import { FilesetResolver, HandLandmarker } from "@mediapipe/tasks-vision";

export async function loadHandModel(inWorker: boolean) {
  const fileset = await FilesetResolver.forVisionTasks("/bruno/wasm", inWorker);
  // Leave the GPU available for Cesium. CPU inference runs off the UI thread.
  return HandLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: "/bruno/hand_landmarker.task", delegate: "CPU" },
    runningMode: "VIDEO",
    numHands: 2,
    minHandDetectionConfidence: 0.6,
    minHandPresenceConfidence: 0.6,
    minTrackingConfidence: 0.6,
    ...(inWorker ? { canvas: new OffscreenCanvas(1, 1) } : {}),
  });
}
