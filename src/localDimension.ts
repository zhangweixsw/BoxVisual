import type { Sheet, V2 } from "./model";
import type { TopoEdge } from "./cadTypes";
import { qrSolve } from "./qr";
import {
  solvePreservedLengths,
  type LengthRow,
  type LineRow,
} from "./preservedLengthSolve";
import { extrusionSide, materialEdge } from "./dimensionRules";

type Target = {
  edgeId: string;
  length: number;
  preservedLengths?: Record<string, number>;
};
const near = (a: V2, b: V2) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-7;
const key = (p: V2) => p.map((v) => Math.round(v * 1e7)).join(",");
function onSegment(p: V2, a: V2, b: V2) {
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    den = dx * dx + dy * dy;
  if (den < 1e-16) return undefined;
  const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / den;
  return t > 1e-7 &&
    t < 1 - 1e-7 &&
    Math.abs(dx * (p[1] - a[1]) - dy * (p[0] - a[0])) / Math.sqrt(den) < 1e-7
    ? t
    : undefined;
}

/** Only endpoints of driven material edges are variables. All other material vertices stay fixed. */
export function resizeLocalEdges(
  s: Sheet,
  targets: Target[],
  source: TopoEdge[],
): TopoEdge[] {
  if (!targets.length) return source;
  const points: V2[] = [],
    fixed = s.cad!.fixed;
  const stageJunctions = [
    ...new Map(
      [
        ...s.creases.flatMap((c) => [c.a, c.b]),
        ...source.flatMap((e) => [e.a, e.b]),
      ].map((p) => [key(p), p]),
    ).values(),
  ];
  const index = (p: V2) => {
    let i = points.findIndex((v) => near(v, p));
    if (i < 0) {
      i = points.length;
      points.push([...p]);
    }
    return i;
  };
  const constraints = targets.map((t) => {
    if (!Number.isFinite(t.length) || t.length < 0.1)
      throw Error("局部边长必须大于等于 0.1 mm");
    let edges = s.topology!.edges.filter((e) => e.id === t.edgeId);
    const crease = s.creases.find((c) => c.id === t.edgeId);
    // A previously bent contour exposes stable subsegments. Resolve their exact
    // source interval before solving the stage, rather than guessing by distance.
    if (!edges.length && t.edgeId.includes(":local-segment:")) {
      const cut = t.edgeId.lastIndexOf(":local-segment:"),
        parent = source.find((e) => e.id === t.edgeId.slice(0, cut)),
        segment = Number(t.edgeId.slice(cut + 15));
      if (parent && Number.isInteger(segment)) {
        const ps = [
          parent.a,
          ...stageJunctions
            .map((p) => ({ p, t: onSegment(p, parent.a, parent.b) }))
            .filter((v) => v.t !== undefined)
            .sort((a, b) => a.t! - b.t!)
            .map((v) => v.p),
          parent.b,
        ];
        if (segment >= 0 && segment < ps.length - 1)
          edges = [
            { ...parent, id: t.edgeId, a: ps[segment], b: ps[segment + 1] },
          ];
      }
    }
    if (edges.length > 1 && t.preservedLengths) {
      const e = materialEdge(s, t.edgeId);
      if (e) edges = [e];
    }
    if (edges.length !== 1 && !crease)
      throw Error("局部驱动边已分裂或消失，请重新选择");
    const e = crease || edges[0];
    if (edges.some((e) => e.curved)) throw Error("局部联动暂不支持曲线弧长");
    return { a: index(e.a), b: index(e.b), length: t.length };
  });
  const strict = targets.some((t) => t.preservedLengths !== undefined);
  let kept: V2[] | undefined;
  if (strict) {
    const driven = new Set(targets.map((t) => t.edgeId)),
      rows: LengthRow[] = [...constraints],
      lineRows: LineRow[] = [],
      held = new Map<string, number>();
    for (const t of targets)
      for (const [id, length] of Object.entries(t.preservedLengths || {}))
        if (!driven.has(id)) {
          const f = extrusionSide(s, id),
            actual =
              f?.kind === "extrude" && !f.independentSides ? f.length : length;
          if (held.has(id) && Math.abs(held.get(id)! - actual) > 0.001)
            throw Error("其他边长的保持条件冲突，请重新编辑尺寸");
          held.set(id, actual);
        }
    for (const [id, length] of held) {
      let e = materialEdge(s, id);
      if (!e && id.includes(":local-segment:")) {
        const at = id.lastIndexOf(":local-segment:"),
          parent = source.find((e) => e.id === id.slice(0, at)),
          slot = Number(id.slice(at + 15));
        if (parent) {
          const ps = [
            parent.a,
            ...stageJunctions
              .map((p) => ({ p, t: onSegment(p, parent.a, parent.b) }))
              .filter((v) => v.t !== undefined)
              .sort((a, b) => a.t! - b.t!)
              .map((v) => v.p),
            parent.b,
          ];
          if (ps[slot] && ps[slot + 1])
            e = { ...parent, a: ps[slot], b: ps[slot + 1] };
        }
      }
      if (!e) throw Error("保持边引用已失效，请重新定义尺寸");
      rows.push({ a: index(e.a), b: index(e.b), length });
      for (const p of stageJunctions)
        if (onSegment(p, e.a, e.b) !== undefined)
          lineRows.push({ a: index(e.a), b: index(e.b), p: index(p) });
    }
    for (const e of source)
      if (!e.curved)
        for (const p of stageJunctions)
          if (onSegment(p, e.a, e.b) !== undefined)
            lineRows.push({ a: index(e.a), b: index(e.b), p: index(p) });
    kept = solvePreservedLengths(
      points,
      rows,
      lineRows,
      constraints.flatMap((c) => [c.a, c.b]),
      fixed,
    );
  }
  const slots = points.map((p) => (near(p, fixed) ? [-1, -1] : [0, 0]));
  let count = 0;
  slots.forEach((r) =>
    r.forEach((v, a) => {
      if (v >= 0) r[a] = count++;
    }),
  );
  const initial = Array(count).fill(0);
  slots.forEach((r, i) =>
    r.forEach((v, a) => {
      if (v >= 0) initial[v] = points[i][a];
    }),
  );
  let x = [...initial];
  if (kept)
    slots.forEach((r, i) =>
      r.forEach((v, a) => {
        if (v >= 0) x[v] = kept![i][a];
      }),
    );
  const at = (i: number, axis: number) =>
    slots[i][axis] < 0 ? points[i][axis] : x[slots[i][axis]];
  for (let step = 0; step < (strict ? 0 : 60); step++) {
    const rows: number[][] = [],
      rhs: number[] = [];
    let max = 0;
    for (const c of constraints) {
      const dx = at(c.b, 0) - at(c.a, 0),
        dy = at(c.b, 1) - at(c.a, 1),
        len = Math.hypot(dx, dy);
      if (len < 1e-8) throw Error("局部驱动边退化");
      const residual = len - c.length;
      max = Math.max(max, Math.abs(residual));
      const row = Array(count).fill(0);
      for (let axis = 0; axis < 2; axis++)
        for (const [i, sign] of [
          [c.a, -1],
          [c.b, 1],
        ])
          if (slots[i][axis] >= 0)
            row[slots[i][axis]] += (sign * (axis === 0 ? dx : dy)) / len;
      rows.push(row);
      rhs.push(-residual);
    }
    if (max < 1e-7) break;
    if (!count) throw Error("局部尺寸与固定基准冲突");
    for (let i = 0; i < count; i++) {
      const r = Array(count).fill(0);
      r[i] = 1e-5;
      rows.push(r);
      rhs.push(1e-5 * (initial[i] - x[i]));
    }
    const delta = qrSolve(rows, rhs);
    x = x.map((v, i) => v + delta[i]);
  }
  x = x.map((v, i) => (Math.abs(v - initial[i]) < 1e-8 ? initial[i] : v));
  for (const c of constraints)
    if (
      Math.abs(
        Math.hypot(at(c.b, 0) - at(c.a, 0), at(c.b, 1) - at(c.a, 1)) - c.length,
      ) > 0.001
    )
      throw Error("连接边的局部尺寸相互冲突，请调整驱动尺寸");
  const moved = new Map(
    points.map((p, i) => [key(p), [at(i, 0), at(i, 1)] as V2]),
  );
  const apply = (p: V2): V2 => moved.get(key(p)) || p;
  // Every crease junction is a material vertex, including unchanged collinear ones.
  // Keeping those junctions prevents a moved endpoint from tilting a remote panel's contour.
  const junctions = [
    ...new Map(
      [
        ...points,
        ...s.creases.flatMap((c) => [c.a, c.b]),
        ...source.flatMap((e) => [e.a, e.b]),
      ].map((p) => [key(p), p]),
    ).values(),
  ];
  const split = (a: V2, b: V2) => [
    a,
    ...junctions
      .map((p) => ({ p, t: onSegment(p, a, b) }))
      .filter((v) => v.t !== undefined)
      .sort((a, b) => a.t! - b.t!)
      .map((v) => v.p),
    b,
  ];
  if (s.outlinePath) {
    // Curved neighbours retain their handles relative to the moved junction.
    s.outlinePath = s.outlinePath.map((n) => {
      const p = apply(n.point),
        d = [p[0] - n.point[0], p[1] - n.point[1]];
      return {
        ...n,
        point: p,
        ...(n.in ? { in: [n.in[0] + d[0], n.in[1] + d[1]] as V2 } : {}),
        ...(n.out ? { out: [n.out[0] + d[0], n.out[1] + d[1]] as V2 } : {}),
      };
    });
    if (
      points.some((p) => !s.outlinePath!.some((n) => near(n.point, apply(p))))
    )
      throw Error("该局部折痕端点位于曲线路径内部，请先增加路径节点");
  } else
    s.polygon = s.polygon.map((r) =>
      r.flatMap((a, i) =>
        split(a, r[(i + 1) % r.length])
          .slice(0, -1)
          .map(apply),
      ),
    );
  for (const c of [...s.creases, ...(s.cuts || [])]) {
    c.a = apply(c.a);
    c.b = apply(c.b);
  }
  const result = source.flatMap((e) => {
    const ps = split(e.a, e.b);
    return ps.slice(0, -1).map((p, i) => ({
      ...e,
      a: apply(p),
      b: apply(ps[i + 1]),
      id:
        ps.length > 2 &&
        (!strict ||
          targets.some(
            (t) =>
              t.edgeId.startsWith(e.id + ":local-segment:") ||
              Object.keys(t.preservedLengths || {}).some((id) =>
                id.startsWith(e.id + ":local-segment:"),
              ),
          ))
          ? e.id + ":local-segment:" + i
          : e.id,
    }));
  });
  return result;
}
