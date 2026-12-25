import { describe, expect, it, vi } from "vitest";
import {
  command,
  wakeCommand,
  localAction,
  type GlobeControl,
} from "../src/engine/bruno";
import { HandTracker } from "../src/engine/handTracker";
import type { Satellite } from "../src/engine/world";

describe("BRUNO local commands", () => {
  it("requires a distinct wake word and retains the follow-up", () => {
    expect(wakeCommand("Background speech")).toBeNull();
    expect(wakeCommand("Brunometer")).toBeNull();
    expect(wakeCommand("Hey Bruno, track the ISS.")).toBe("track the ISS.");
    expect(wakeCommand("Hey Bruno")).toBe("");
    expect(wakeCommand("హే బ్రూనో, కక్ష్య చూపించు")).toBe("కక్ష్య చూపించు");
    expect(wakeCommand("हे ब्रूनो, अलर्ट दिखाओ")).toBe("अलर्ट दिखाओ");
  });
  it("keeps general questions separate from fictional commands", () => {
    expect(command("Are there any emergencies?")).toBeNull();
    expect(command("What is the current collision risk?")).toBeNull();
    expect(command("Run an avoidance simulation")).toBe("demo9");
    expect(command("Run demo eight")).toBe("demo8");
    expect(command("Track the ISS")).toBe("iss");
    expect(command("Show its trajectory")).toBe("path");
    expect(command("పాయింట్ నీమో చూపించు")).toBe("nemo");
    expect(command("पूरी पृथ्वी दिखाओ")).toBe("earth");
    expect(command("export pdf report")).toBe("report");
  });
  it("focuses only existing records and does not guess a missing track", () => {
    const focus = vi.fn(),
      trajectory = vi.fn();
    const ctrl = { focus, trajectory } as unknown as GlobeControl;
    localAction("iss", ctrl, [], false, "en", vi.fn(), vi.fn());
    expect(focus).not.toHaveBeenCalled();
    localAction(
      "iss",
      ctrl,
      [{ NORAD_CAT_ID: 25544, OBJECT_NAME: "ISS" } as Satellite],
      false,
      "en",
      vi.fn(),
      vi.fn(),
    );
    expect(focus).toHaveBeenCalledWith(25544);
    localAction("path", ctrl, [], false, "en", vi.fn(), vi.fn());
    expect(trajectory).not.toHaveBeenCalled();
  });
});
describe("BRUNO hand controls with synthetic landmarks", () => {
  it("separates drag, zoom, pointing and neutral poses", () => {
    const callbacks = {
      onRotate: vi.fn(),
      onZoom: vi.fn(),
      onStatus: vi.fn(),
      onPoint: vi.fn(),
      onFailure: vi.fn(),
    };
    const tracker = new HandTracker({} as HTMLVideoElement, callbacks);
    const pose = (x: number, point = false) => {
      const p = Array.from({ length: 21 }, () => ({
        x,
        y: 0.5,
        z: 0,
        visibility: 1,
      }));
      p[0].y = 0.8;
      p[8].y = 0.28;
      p[4].y = point ? 0.62 : 0.29;
      return p;
    };
    const feed = (...hands: ReturnType<typeof pose>[]) =>
      tracker["processHands"](hands, ["Left", "Right"]);
    feed(pose(0.3));
    feed(pose(0.35));
    expect(callbacks.onRotate).toHaveBeenCalledOnce();
    feed(pose(0.35), pose(0.7));
    feed(pose(0.25), pose(0.78));
    expect(callbacks.onZoom.mock.calls[0][0]).toBeLessThan(1);
    feed(pose(0.4, true));
    expect(callbacks.onPoint).toHaveBeenLastCalledWith({ x: 0.6, y: 0.28 });
    feed();
    expect(callbacks.onPoint).toHaveBeenLastCalledWith(null);
  });
});

describe("BRUNO low-latency tracking", () => {
  const pose = (x: number) => {
    const p = Array.from({ length: 21 }, () => ({ x, y: 0.5, z: 0, visibility: 1 }));
    p[0].y = 0.8;
    p[8].y = 0.28;
    p[4].y = 0.29;
    return p;
  };
  const callbacks = () => ({
    onPoint: vi.fn(), onStatus: vi.fn(), onZoom: vi.fn(),
    onRotate: vi.fn(), onFailure: vi.fn(),
  });

  it("damps small movements but follows a fast drag on the first update", () => {
    function response(delta: number) {
      const cb = callbacks();
      const tracker = new HandTracker({} as HTMLVideoElement, cb);
      tracker["processHands"]([pose(0.5)], ["Left"]);
      tracker["processHands"]([pose(0.5 + delta)], ["Left"]);
      return Math.abs(cb.onRotate.mock.calls[0][0]) / (delta * 5);
    }
    expect(response(0.001)).toBeLessThan(0.4);
    expect(response(0.05)).toBeGreaterThan(0.8);
  });

  it("does not jump after tracking is lost or a different hand takes over", () => {
    const cb = callbacks();
    const tracker = new HandTracker({} as HTMLVideoElement, cb);
    tracker["processHands"]([pose(0.1)], ["Left"]);
    tracker["processHands"]([], []);
    tracker["processHands"]([pose(0.9)], ["Left"]);
    tracker["processHands"]([pose(0.2)], ["Right"]);
    expect(cb.onRotate).not.toHaveBeenCalled();
  });

  it("drops frames while the detector is busy and cancels capture on stop", async () => {
    const cancel = vi.fn(), terminate = vi.fn(), postMessage = vi.fn();
    const video = {
      readyState: 4, currentTime: 1, requestVideoFrameCallback: () => 12,
      cancelVideoFrameCallback: cancel,
    };
    vi.stubGlobal("window", globalThis);
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    vi.stubGlobal("VideoFrame", class { close() {} });
    try {
      const tracker = new HandTracker(video as unknown as HTMLVideoElement, callbacks());
      tracker["running"] = true;
      tracker["worker"] = { postMessage, terminate } as unknown as Worker;
      tracker["loop"]();
      video.currentTime = 2;
      tracker["loop"]();
      expect(postMessage).toHaveBeenCalledTimes(1);
      tracker.stop();
      expect(cancel).toHaveBeenCalledWith(12);
      expect(terminate).toHaveBeenCalledOnce();
      tracker["loop"]();
      expect(postMessage).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("maps all 4 cardinal and 4 diagonal pinch drags to matching direct-manipulation globe directions", () => {
    const cases: Array<{ name: string; dxRaw: number; dyRaw: number; expectRightSign: number; expectUpSign: number }> = [
      // Raw MediaPipe x is unmirrored (hand right => x decreases); y increases downward.
      // Direct manipulation: hand UP => globe UP (camera down => rotateUp(+)); hand RIGHT => globe RIGHT (camera left => rotateRight(-)).
      { name: "up", dxRaw: 0, dyRaw: -0.08, expectRightSign: 0, expectUpSign: 1 },
      { name: "down", dxRaw: 0, dyRaw: 0.08, expectRightSign: 0, expectUpSign: -1 },
      { name: "left", dxRaw: 0.08, dyRaw: 0, expectRightSign: 1, expectUpSign: 0 },
      { name: "right", dxRaw: -0.08, dyRaw: 0, expectRightSign: -1, expectUpSign: 0 },
      { name: "up-right", dxRaw: -0.06, dyRaw: -0.06, expectRightSign: -1, expectUpSign: 1 },
      { name: "up-left", dxRaw: 0.06, dyRaw: -0.06, expectRightSign: 1, expectUpSign: 1 },
      { name: "down-right", dxRaw: -0.06, dyRaw: 0.06, expectRightSign: -1, expectUpSign: -1 },
      { name: "down-left", dxRaw: 0.06, dyRaw: 0.06, expectRightSign: 1, expectUpSign: -1 },
    ];
    const mk = (x: number, y: number) => {
      const p = Array.from({ length: 21 }, () => ({ x, y: y + 0.15, z: 0, visibility: 1 }));
      p[0].y = y + 0.45;
      p[8].y = y - 0.07;
      p[4].y = y - 0.06;
      return p;
    };

    for (const c of cases) {
      const cb = callbacks();
      const tracker = new HandTracker({} as HTMLVideoElement, cb);
      tracker["processHands"]([mk(0.5, 0.5)], ["Left"]);
      tracker["processHands"]([mk(0.5 + c.dxRaw, 0.5 + c.dyRaw)], ["Left"]);
      expect(cb.onRotate, c.name).toHaveBeenCalledOnce();
      const [theta, phi] = cb.onRotate.mock.calls[0] as [number, number];
      // Apply exact WorldGlobe.tsx camera mapping: rotateRight(-theta), rotateUp(-phi)
      const rotateRightArg = -Math.max(-0.12, Math.min(0.12, theta));
      const rotateUpArg = -Math.max(-0.12, Math.min(0.12, phi));
      if (c.expectRightSign === 0) expect(Math.abs(rotateRightArg), c.name).toBeLessThan(1e-6);
      else expect(Math.sign(rotateRightArg), c.name).toBe(c.expectRightSign);
      if (c.expectUpSign === 0) expect(Math.abs(rotateUpArg), c.name).toBeLessThan(1e-6);
      else expect(Math.sign(rotateUpArg), c.name).toBe(c.expectUpSign);
    }
  });
});
