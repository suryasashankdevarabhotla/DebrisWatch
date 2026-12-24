import { Matrix4, type Viewer } from "cesium";
import { palette, type Group } from "./categories";
import { TargetGrid, visibleFrom, type Point } from "./gestureSelection";
import type { Frame, Satellite } from "./world";

// Index once per orbit sample or camera change. No synchronous GPU picking per gesture.
export class GlobeTargets {
  private grid = new TargetGrid();
  private matrix = new Matrix4();
  private stored = new Matrix4();
  private frame?: Frame;
  private groups?: Set<Group>;
  private ids?: Group[];
  private rows?: Satellite[];
  private bounds?: DOMRect;

  near(v: Viewer, frame: Frame, rows: Satellite[], ids: Group[], groups: Set<Group>, p: Point) {
    const canvas = v.canvas;
    if (document.elementFromPoint(p.x, p.y) !== canvas) return [];
    const box = canvas.getBoundingClientRect();
    const cam = v.camera;
    const m = Matrix4.multiply(cam.frustum.projectionMatrix, cam.viewMatrix, this.matrix);
    if (this.frame !== frame || this.groups !== groups || this.ids !== ids ||
        this.rows !== rows || !Matrix4.equals(m, this.stored) || !this.bounds ||
        this.bounds.x !== box.x || this.bounds.y !== box.y ||
        this.bounds.width !== box.width || this.bounds.height !== box.height) {
      this.grid = new TargetGrid();
      this.frame = frame; this.groups = groups; this.rows = rows; this.ids = ids;
      this.bounds = box;
      Matrix4.clone(m, this.stored);
      const c = cam.positionWC, r = v.scene.globe.ellipsoid.radii;
      const cx = c.x / r.x, cy = c.y / r.y, cz = c.z / r.z;
      const xyz = frame.xyz;
      for (let i = 0; i < rows.length; i++) {
        if (!groups.has(ids[i])) continue;
        const x = xyz[3*i], y = xyz[3*i+1], z = xyz[3*i+2];
        const w = m[3]*x + m[7]*y + m[11]*z + m[15];
        if (!(w > 0) || !visibleFrom(cx, cy, cz, x/r.x, y/r.y, z/r.z)) continue;
        const sx = (m[0]*x + m[4]*y + m[8]*z + m[12]) / w;
        const sy = (m[1]*x + m[5]*y + m[9]*z + m[13]) / w;
        if (Math.abs(sx) > 1 || Math.abs(sy) > 1) continue;
        this.grid.add({index: i, id: Number(rows[i].NORAD_CAT_ID), name: rows[i].OBJECT_NAME,
          color: palette[ids[i]][1], x: box.left + (1+sx)*box.width/2, y: box.top + (1-sy)*box.height/2});
      }
    }
    // Avoid snapping to a satellite underneath the chat, card or a menu.
    return this.grid.nearby(p).filter(t => document.elementFromPoint(t.x, t.y) === canvas);
  }
}
