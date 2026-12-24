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
