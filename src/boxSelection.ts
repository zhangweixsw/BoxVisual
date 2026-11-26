import type { EdgeRef, VertexRef, V2 } from "./model";
export interface BoxSelection {
  objects: string[];
  points: VertexRef[];
  edges: EdgeRef[];
}
export const inBox = (p: V2, a: V2, b: V2) =>
  p[0] >= Math.min(a[0], b[0]) &&
  p[0] <= Math.max(a[0], b[0]) &&
  p[1] >= Math.min(a[1], b[1]) &&
  p[1] <= Math.max(a[1], b[1]);
// Left-to-right encloses, right-to-left also selects intersecting geometry.
export function segmentInBox(p: V2, q: V2, a: V2, b: V2): boolean {
  if (![...p, ...q, ...a, ...b].every(Number.isFinite)) return false;
  if (b[0] >= a[0]) return inBox(p, a, b) && inBox(q, a, b);
  let lo = 0,
    hi = 1;
  for (let axis = 0; axis < 2; axis++) {
    const d = q[axis] - p[axis],
      min = Math.min(a[axis], b[axis]),
      max = Math.max(a[axis], b[axis]);
    if (Math.abs(d) < 1e-12) {
      if (p[axis] < min || p[axis] > max) return false;
    } else {
      const u = (min - p[axis]) / d,
        v = (max - p[axis]) / d;
      lo = Math.max(lo, Math.min(u, v));
      hi = Math.min(hi, Math.max(u, v));
      if (lo > hi) return false;
    }
  }
  return true;
}
