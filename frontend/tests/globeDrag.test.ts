import { Camera, Cartesian3, Matrix4, GeographicProjection, type Scene } from "cesium";
import { describe, expect, it, vi } from "vitest";
import { dragGlobe } from "../src/engine/bruno";
import { HandTracker } from "../src/engine/handTracker";

// Input is mirrored in X by the tracker. Camera image Y increases downward.
function pinch(dx: number, dy: number) {
  const points = Array.from({length: 21}, () => ({
    x: 0.5 - dx, y: 0.5 + dy, z: 0, visibility: 1,
  }));
  points[0].y += 0.3;
  points[4].y -= 0.21;
  points[8].y -= 0.22;
  return points;
}

describe("pinch drag on the visible globe", () => {
  it.each([
    ["down", 0, 1], ["up", 0, -1], ["right", 1, 0], ["left", -1, 0],
    ["down and right", 1, 1], ["up and left", -1, -1],
  ] as const)("moves a surface landmark %s with the hand", (_, dx, dy) => {
    const camera = new Camera({
      canvas: { clientWidth: 1000, clientHeight: 660 },
      drawingBufferWidth: 1000, drawingBufferHeight: 660,
      mapProjection: new GeographicProjection(),
    } as unknown as Scene);
    const surface = Cartesian3.multiplyByScalar(
      Cartesian3.normalize(camera.position, new Cartesian3()), 6378137, new Cartesian3(),
    );
    // Perspective projection onto a screen with Y increasing downward.
    const project = () => {
      const point = Matrix4.multiplyByPoint(camera.viewMatrix, surface, new Cartesian3());
      const focal = 500 * camera.frustum.projectionMatrix[0];
      return { x: 500 - focal * point.x / point.z, y: 330 + focal * point.y / point.z };
    };
    const before = project();
    const onZoom = vi.fn();
    const tracker = new HandTracker({} as HTMLVideoElement, {
      onRotate: (x,y) => dragGlobe(camera, x, y, 1),
      onZoom, onPoint: vi.fn(), onStatus: vi.fn(), onFailure: vi.fn(),
    });
    tracker["processHands"]([pinch(0,0)], ["Left"]);
    tracker["processHands"]([pinch(dx * 0.04,dy * 0.04)], ["Left"]);
    const after = project();
    const sx = after.x - before.x, sy = after.y - before.y;
    // Allow sub-pixel drift from projecting a curved surface.
    if (dx) expect(sx * dx).toBeGreaterThan(1);
    else expect(Math.abs(sx)).toBeLessThan(0.01);
    if (dy) expect(sy * dy).toBeGreaterThan(1);
    else expect(Math.abs(sy)).toBeLessThan(0.01);
    expect(onZoom).not.toHaveBeenCalled();
  });
});
