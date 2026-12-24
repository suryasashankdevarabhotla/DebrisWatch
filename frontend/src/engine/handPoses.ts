import type { NormalizedLandmark } from "@mediapipe/tasks-vision";
export type Pose = "point" | "path" | "open" | "hide" | "reset" | "clear";
export type HandAction = Exclude<Pose,"point">;
export const actions: Record<HandAction,string> = {
  path: "Two fingers · trajectory", open: "Thumb up · show card",
  hide: "Fist · hide card", reset: "Palm · whole Earth", clear: "Thumb down · deselect",
};

export function poseOf(lm: NormalizedLandmark[]): Pose | null {
  const d = (i: number, j: number) => Math.hypot(lm[i].x - lm[j].x, lm[i].y - lm[j].y);
  const scale = d(0, 9);
  if (!(scale > 0.001)) return null;
  const fingers = [8,12,16,20];
  const ratios = fingers.map(i => d(i,0) / Math.max(d(i-2,0),0.0001));
  const extended = ratios.map(r => r > 1.17);
  const folded = ratios.map(r => r < 1.12);
  if (extended[0] && folded[2] && folded[3]) {
    if (extended[1]) return "path";
    if (folded[1]) return "point";
  }
  if (extended.every(Boolean) && d(4,5) > 0.48 * scale) return "reset";
  if (folded.every(Boolean)) {
    const dy = lm[4].y - lm[2].y;
    if (Math.abs(dy) > 0.48 * scale && Math.abs(dy) > Math.abs(lm[4].x - lm[2].x) &&
        d(4,9) > 0.72 * scale) return dy < 0 ? "open" : "clear";
    if (d(4,9) < 0.85 * scale && fingers.every(i => d(i,9) < 0.94 * scale)) return "hide";
  }
  return null;
}

// Fire once per intentional hold. Require a fresh hold after an interrupted stream.
export class PoseHold {
  private start = 0;
  private last = -Infinity;
  private pose: HandAction | null = null;
  private sent = false;
  sample(pose: HandAction | null, now: number) {
    if (pose !== this.pose || now - this.last > 300) {
      this.start = now;
      this.pose = pose;
      this.sent = false;
    }
    this.last = now;
    if (!pose || this.sent || now - this.start < (pose === "reset" || pose === "clear" ? 850 : 550))
      return null;
    this.sent = true;
    return pose;
  }
}
