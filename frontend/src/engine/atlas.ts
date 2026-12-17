import * as C from "cesium";
import type { Place } from "./geography";
export function makeLines(groups: number[][][]) {
  return groups.map((paths) =>
    paths.map((path) => {
      let left = 180,
        right = -180,
        bottom = 90,
        top = -90;
      for (let i = 0; i < path.length; i += 2) {
        left = Math.min(left, path[i]);
        right = Math.max(right, path[i]);
        bottom = Math.min(bottom, path[i + 1]);
        top = Math.max(top, path[i + 1]);
      }
      return { path, left, right, bottom, top };
    }),
  );
}
type Lines = ReturnType<typeof makeLines>;
// Geometry stays on the ellipsoid. Rasterize only the tiles needed by the camera.
export class BorderTiles extends C.UrlTemplateImageryProvider {
  private lines: Lines;
  constructor(lines: Lines) {
    super({
      url: "/atlas/{z}/{x}/{y}",
      tilingScheme: new C.GeographicTilingScheme(),
      tileWidth: 512,
      tileHeight: 512,
      maximumLevel: 8,
      enablePickFeatures: false,
      hasAlphaChannel: true,
    });
    this.lines = lines;
  }
  requestImage(x: number, y: number, z: number) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 512;
    const ctx = canvas.getContext("2d")!;
    const span = 180 / 2 ** z,
      west = -180 + x * span,
      north = 90 - y * span,
      scale = 512 / span;
    const pad = 3 / scale;
    for (let j = 2; j >= 0; j--) {
      if (z < [0, 2, 4][j]) continue;
      ctx.beginPath();
      for (const { path, left, right, bottom, top } of this.lines[j]) {
        if (
          left > west + span + pad ||
          right < west - pad ||
          bottom > north + pad ||
          top < north - span - pad
        )
          continue;
        for (let i = 0; i < path.length; i += 2) {
          const px = (path[i] - west) * scale,
            py = (north - path[i + 1]) * scale;
          if (i === 0 || Math.abs(path[i] - path[i - 2]) > 180)
            ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
      }
      ctx.lineJoin = "round";
      ctx.setLineDash(j === 2 ? [4, 3] : []);
      ctx.lineWidth = [2.8, 2.1, 1.9][j];
      ctx.strokeStyle = "rgba(4,18,30,.55)";
      ctx.stroke();
      ctx.lineWidth = [1.65, 1.22, 1.05][j];
      ctx.strokeStyle = ["#ffebae", "#d4f3ff", "#ffd7fb"][j];
      ctx.stroke();
    }
    return Promise.resolve(canvas);
  }
}
const upper = [Infinity, 3400000, 680000, 4400000];
const lower = [880000, 190000, 52000, 0];
export function drawLabels(
  v: C.Viewer,
  canvas: HTMLCanvasElement,
  places: Place[],
  isStreet: boolean,
  show: boolean,
  marker: Place | null,
) {
  const list = places.map((p) => ({
    p,
    pos: C.Cartesian3.fromDegrees(p[2], p[3]),
  }));
  const occ = new C.EllipsoidalOccluder(C.Ellipsoid.WGS84);
  const screen = new C.Cartesian2();
  const dest = marker && C.Cartesian3.fromDegrees(marker[2], marker[3]);
  let stamp = "";
  function render() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight,
      height = v.camera.positionCartographic.height;
    const frame = [
      w,
      h,
      v.camera.positionWC.x,
      v.camera.positionWC.y,
      v.camera.positionWC.z,
      v.camera.heading,
    ].join("/");
    if (frame === stamp || w < 1 || h < 1) return;
    stamp = frame;
    const d = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = w * d;
    canvas.height = h * d;
    const c = canvas.getContext("2d")!;
    c.scale(d, d);
    occ.cameraPosition = v.camera.positionWC;
    const boxes: number[][] = [];
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.lineJoin = "round";
    function write(name: string, point: C.Cartesian3, kind: number) {
      if (!occ.isPointVisible(point)) return;
      const at = C.SceneTransforms.worldToWindowCoordinates(
        v.scene,
        point,
        screen,
      );
      if (!at || at.x < 0 || at.x > w || at.y < 0 || at.y > h) return;
      const pin = kind === 5;
      const x = Math.round(at.x),
        y = Math.round(at.y) - (pin ? 27 : 0);
      const size = kind === 0 ? (w > 650 ? 14 : 11) : kind === 3 ? 12 : 13;
      const label = kind === 0 ? name.toUpperCase() : name;
      c.font =
        (kind === 3 ? "500 " : "650 ") +
        size +
        'px "Segoe UI",Arial,sans-serif';
      const radius = c.measureText(label).width / 2 + 8;
      if (
        !pin &&
        (y < 73 ||
          y > h - 60 ||
          x - radius < 4 ||
          x + radius > w - 4 ||
          boxes.some(
            (b) =>
              Math.abs(x - b[0]) < radius + b[2] &&
              Math.abs(y - b[1]) < (kind === 0 ? 45 : 26),
          ))
      )
        return;
      boxes.push([x, y, radius]);
      if (pin) boxes.push([x, y + 27, radius]);
      if (pin) {
        c.beginPath();
        c.arc(x, y + 27, 7, 0, Math.PI * 2);
        c.fillStyle = "#ef5259";
        c.fill();
        c.strokeStyle = "#fff";
        c.lineWidth = 2;
        c.stroke();
        c.fillStyle = "#12253ff5";
        c.beginPath();
        c.roundRect(x - radius, y - 12, 2 * radius, 24, 9);
        c.fill();
      }
      c.lineWidth = 3.6;
      c.strokeStyle = isStreet && !pin ? "#fff" : "#021220e8";
      c.strokeText(label, x, y);
      c.fillStyle = pin
        ? "#fff"
        : isStreet
          ? "#692d67"
          : ["#fff6d9", "#ddf9ff", "#ffdcff", "#fff"][kind];
      c.fillText(label, x, y);
    }
    if (marker && dest)
      write(marker[0] + (marker[4] === 2 ? " District" : ""), dest, 5);
    if (!show) return;
    for (const { p, pos } of list) {
      const k = p[4];
      if (
        marker &&
        marker[0] === p[0] &&
        Math.abs(marker[2] - p[2]) + Math.abs(marker[3] - p[3]) < 0.2
      )
        continue;
      if (height > upper[k] || height < lower[k] || (isStreet && k !== 2))
        continue;
      if (k === 0 && height > 5000000 && p[5] > (height > 11000000 ? 2 : 4))
        continue;
      if (
        k === 3 &&
        p[5] >
          (height > 2000000
            ? 2
            : height > 900000
              ? 4
              : height > 350000
                ? 6
                : 10)
      )
        continue;
      write(k === 2 ? p[0] + " District" : p[0], pos, k);
    }
  }
  const stop = v.scene.postRender.addEventListener(render);
  v.scene.requestRender();
  return stop;
}
