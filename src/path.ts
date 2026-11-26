import type { V2, PathNode } from "./model";
export function pathBounds(nodes: PathNode[]) {
  const values: V2[] = nodes.map((n) => n.point);
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i],
      next = nodes[(i + 1) % nodes.length],
      a = n.point,
      b = n.out || a,
      c = next.in || next.point,
      d = next.point;
    for (const axis of [0, 1]) {
      const A = -a[axis] + 3 * b[axis] - 3 * c[axis] + d[axis],
        B = 2 * (a[axis] - 2 * b[axis] + c[axis]),
        C = b[axis] - a[axis],
        roots: number[] = [];
      if (Math.abs(A) < 1e-12) {
        if (Math.abs(B) > 1e-12) roots.push(-C / B);
      } else {
        const disc = B * B - 4 * A * C;
        if (disc >= 0)
          roots.push(
            (-B + Math.sqrt(disc)) / (2 * A),
            (-B - Math.sqrt(disc)) / (2 * A),
          );
      }
      for (const t of roots)
        if (t > 0 && t < 1) {
          const u = 1 - t;
          values.push([
            u * u * u * a[0] +
              3 * u * u * t * b[0] +
              3 * u * t * t * c[0] +
              t * t * t * d[0],
            u * u * u * a[1] +
              3 * u * u * t * b[1] +
              3 * u * t * t * c[1] +
              t * t * t * d[1],
          ]);
        }
    }
  }
  const xs = values.map((p) => p[0]),
    ys = values.map((p) => p[1]),
    x = Math.min(...xs),
    y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}
const mix = (a: V2, b: V2): V2 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const distanceToLine = (p: V2, a: V2, b: V2) => {
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
  return l < 1e-9
    ? Math.hypot(p[0] - a[0], p[1] - a[1])
    : Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) /
        l;
};
export function flattenPath(
  nodes: PathNode[],
  tolerance = 0.04,
  closed = true,
): V2[] {
  const out: V2[] = [];
  const cubic = (a: V2, b: V2, c: V2, d: V2, depth = 0) => {
    if (
      depth >= 12 ||
      Math.max(distanceToLine(b, a, d), distanceToLine(c, a, d)) <= tolerance
    ) {
      out.push(d);
      return;
    }
    const ab = mix(a, b),
      bc = mix(b, c),
      cd = mix(c, d),
      abc = mix(ab, bc),
      bcd = mix(bc, cd),
      mid = mix(abc, bcd);
    cubic(a, ab, abc, mid, depth + 1);
    cubic(mid, bcd, cd, d, depth + 1);
  };
  if (!nodes.length) return out;
  out.push(nodes[0].point);
  nodes.forEach((a, i) => {
    if (!closed && i === nodes.length - 1) return;
    const b = nodes[(i + 1) % nodes.length];
    if (a.out || b.in)
      cubic(a.point, a.out || a.point, b.in || b.point, b.point);
    else out.push(b.point);
  });
  if (closed) out.pop();
  return out;
}
export function pathData(nodes: PathNode[], closed = true) {
  if (!nodes.length) return "";
  const n = (p: V2) => p.map((v) => Number(v.toFixed(6))).join(" ");
  let d = `M ${n(nodes[0].point)}`;
  const count = closed ? nodes.length : nodes.length - 1;
  for (let i = 0; i < count; i++) {
    const a = nodes[i],
      b = nodes[(i + 1) % nodes.length];
    d +=
      a.out || b.in
        ? ` C ${n(a.out || a.point)} ${n(b.in || b.point)} ${n(b.point)}`
        : ` L ${n(b.point)}`;
  }
  return d + (closed ? " Z" : "");
}
