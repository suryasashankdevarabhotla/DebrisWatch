import { loadHandModel } from "../engine/handModel";
import type { NormalizedLandmark } from "@mediapipe/tasks-vision";

export type Sample = { frame: ImageBitmap | VideoFrame; timestamp: number };
export type Reply =
  | { kind: "ready" }
  | { kind: "error"; message: string }
  | { kind: "result"; landmarks: NormalizedLandmark[][]; labels: string[] };

function send(message: Reply) {
  self.postMessage(message);
}
function fail(error: unknown) {
  send({ kind: "error", message: String(error) });
}

loadHandModel(true).then(model => {
  self.onmessage = ({ data }: MessageEvent<Sample>) => {
    try {
      const result = model.detectForVideo(data.frame, data.timestamp);
      send({
        kind: "result",
        landmarks: result.landmarks,
        labels: result.handedness.map((h, i) => h[0]?.categoryName ?? String(i)),
      });
    } catch (error) {
      fail(error);
    } finally {
      data.frame.close();
    }
  };
  send({ kind: "ready" });
}).catch(fail);
