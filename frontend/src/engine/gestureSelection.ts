// All coordinates here are CSS pixels in the viewport.
export type Point = {x: number; y: number};
export type Target = Point & { id: number; name: string; color: string; index: number };
export type Nearby = (p: Point) => Target[];
export const HOLD = 700;
export const RADIUS = 16;
export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

// A ray from the camera to a satellite must not cross the WGS84 ellipsoid.
// Scale both endpoints into the unit sphere before testing the closest point.
export function visibleFrom(cx: number, cy: number, cz: number,
                            x: number, y: number, z: number) {
  const dx = x - cx, dy = y - cy, dz = z - cz;
  const length2 = dx * dx + dy * dy + dz * dz;
  if (!(length2 > 0)) return false;
  const t = Math.min(1, Math.max(0, -(cx * dx + cy * dy + cz * dz) / length2));
  return (cx + dx * t) ** 2 + (cy + dy * t) ** 2 + (cz + dz * t) ** 2 >= 1;
}

export class TargetGrid {
  private cells = new Map<string, Target[]>();
  add(target: Target) {
    const key = Math.floor(target.x / RADIUS) + ":" + Math.floor(target.y / RADIUS);
    const bucket = this.cells.get(key);
    if (bucket) bucket.push(target);
    else this.cells.set(key, [target]);
  }
  nearby(p: Point) {
    const x = Math.floor(p.x / RADIUS), y = Math.floor(p.y / RADIUS);
    const hits: Target[] = [];
    for (let i = x - 1; i <= x + 1; ++i)
      for (let j = y - 1; j <= y + 1; ++j)
        for (const target of this.cells.get(i + ":" + j) ?? [])
          if (distance(target, p) <= RADIUS) hits.push(target);
    return hits.sort((a, b) => distance(a, p) - distance(b, p) || a.id - b.id);
  }
}

type Lock = {
  anchor: Point; origin: Point; names: number[]; id: number; start: number;
  lastX: number; browsing: boolean; cycling: boolean;
};
export type Aim = {
  cursor: Point; hits: Target[]; target?: Target; progress: number; commit: boolean; cycling?: boolean;
};

export class GestureSelection {
  private cursor?: Point;
  private last = -Infinity;
  private lock?: Lock;
  private pinned = false;
  reset() {
    this.cursor = this.lock = undefined;
    this.pinned = false;
    this.last = -Infinity;
  }

  update(raw: Point, now: number, nearby: Nearby): Aim {
    if (now - this.last > 300) this.reset();
    this.last = now;
    const prev = this.cursor ?? raw;
    const delta = distance(prev, raw);
    const ease = delta > 35 ? 1 : this.lock ? 0.36 : 0.72;
    const cursor = this.cursor = {
      x: prev.x + (raw.x - prev.x) * ease,
      y: prev.y + (raw.y - prev.y) * ease,
    };
    const empty = {cursor, hits: [], progress: 0, commit: false};
    if (this.pinned) return empty;
    let lock = this.lock;
    if (lock) {
      const dx = raw.x - lock.origin.x, dy = raw.y - lock.origin.y;
      const canBrowse = lock.names.length > 1 && (lock.browsing || now - lock.start >= 160);
      if (Math.abs(dy) > 17 || (!canBrowse && Math.abs(dx) > 15) ||
          (!lock.cycling && Math.abs(raw.x - lock.lastX) > 68)) {
        this.lock = lock = undefined;
      } else {
        // Preserve the candidate order during a hold, even when predictions refresh.
        const current = new Map(nearby(lock.anchor).map(t => [t.id, t]));
        const hits = lock.names.map(id => current.get(id)).filter((t): t is Target => !!t);
        let idx = hits.findIndex(t => t.id === lock!.id);
        if (idx >= 0) {
          const travel = raw.x - lock.lastX;
          // A sustained offset auto-cycles large clusters without running out of screen.
          if (lock.cycling) {
            if (Math.abs(dx) < 20 || hits.length < 2) {
              lock.cycling = false;
              lock.start = now;
              lock.lastX = raw.x;
            } else if (now - lock.start >= 450) {
              idx = (idx + Math.sign(dx) + hits.length) % hits.length;
              lock.id = hits[idx].id;
              lock.lastX = raw.x;
              lock.start = now;
            } else lock.lastX = raw.x;
          } else if (canBrowse && hits.length > 1 && Math.abs(travel) >= 22) {
            idx = (idx + Math.sign(travel) + hits.length) % hits.length;
            lock.id = hits[idx].id;
            lock.lastX = raw.x;
            lock.start = now;
            lock.browsing = true;
            lock.cycling = hits.length > 3 && Math.abs(dx) >= 48;
          }
          const progress = lock.cycling ? 0 : Math.min(1, (now - lock.start) / HOLD);
          this.pinned = progress === 1;
          return {cursor, hits, target: hits[idx], cycling: lock.cycling, progress, commit: this.pinned};
        }
        this.lock = undefined;
      }
    }
    const hits = nearby(cursor);
    if (!hits.length || distance(cursor, raw) > 10) return empty;
    const target = hits[0];
    this.lock = {anchor: cursor, origin: raw, names: hits.map(t => t.id),
      id: target.id, start: now, lastX: raw.x, browsing: false, cycling: false};
    return {cursor, hits, target, progress: 0, commit: false};
  }
}
