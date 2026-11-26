import pc from "polygon-clipping";
import { finitePieces } from "./finiteTopology";
import * as THREE from "three";
import {
  bounds,
  uid,
  type V2,
  type V3,
  type Polygon,
  type Ring,
  type Sheet,
  type Project,
  type Crease,
} from "./model";
const EPS = 1e-6;
const cross = (a: V2, b: V2, p: V2) =>
  (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
export function area(r: Ring) {
  return (
    r.reduce((s, p, i) => {
      const q = r[(i + 1) % r.length];
      return s + p[0] * q[1] - q[0] * p[1];
    }, 0) / 2
  );
}
export function insideRing(p: V2, r: Ring) {
  let hit = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i],
      b = r[j];
    if (
      a[1] > p[1] !== b[1] > p[1] &&
      p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]
    )
      hit = !hit;
  }
  return hit;
}
export function contains(p: V2, poly: Polygon) {
  return insideRing(p, poly[0]) && !poly.slice(1).some((r) => insideRing(p, r));
}
function clean(m: pc.MultiPolygon): Polygon[] {
  return m
    .map((p) =>
      p.map((r) => {
        const a = r.slice() as Ring;
        if (
          a.length > 1 &&
          Math.hypot(a[0][0] - a.at(-1)![0], a[0][1] - a.at(-1)![1]) < EPS
        )
          a.pop();
        return a;
      }),
    )
    .filter((p) => p[0].length >= 3 && Math.abs(area(p[0])) > 0.0001);
}
export function subtract(sheet: Sheet, shape: Ring): Polygon[] {
  return clean(pc.difference(sheet.polygon, [shape]));
}
export function nearestEdge(p: V2, ring: Ring) {
  let best = { index: 0, point: ring[0] as V2, distance: Infinity };
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length],
      dx = b[0] - a[0],
      dy = b[1] - a[1],
      t = Math.max(
        0,
        Math.min(
          1,
          ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy),
        ),
      );
    const q: V2 = [a[0] + dx * t, a[1] + dy * t],
      d = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (d < best.distance) best = { index: i, point: q, distance: d };
  });
  return best;
}
export function extendEdge(
  s: Sheet,
  index: number,
  distance: number,
): Polygon[] {
  const r = s.polygon[0],
    a = r[index],
    b = r[(index + 1) % r.length],
    len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const sign = area(r) > 0 ? 1 : -1,
    n: V2 = [
      ((b[1] - a[1]) / len) * distance * sign,
      (-(b[0] - a[0]) / len) * distance * sign,
    ];
  return clean(
    pc.union(s.polygon, [
      [a, b, [b[0] + n[0], b[1] + n[1]], [a[0] + n[0], a[1] + n[1]]],
    ]),
  );
}
function halfPlane(a: V2, b: V2, side: 1 | -1, poly: Polygon): Ring {
  const bb = bounds(poly),
    size =
      Math.max(
        bb.w,
        bb.h,
        Math.hypot(bb.x - a[0], bb.y - a[1]),
        Math.hypot(bb.x + bb.w - a[0], bb.y + bb.h - a[1]),
        1,
      ) * 10;
  const d = new THREE.Vector2(b[0] - a[0], b[1] - a[1]).normalize(),
    n = new THREE.Vector2(-d.y * side, d.x * side);
  return [
    [a[0] - d.x * size, a[1] - d.y * size],
    [a[0] + d.x * size, a[1] + d.y * size],
    [a[0] + d.x * size + n.x * size * 2, a[1] + d.y * size + n.y * size * 2],
    [a[0] - d.x * size + n.x * size * 2, a[1] - d.y * size + n.y * size * 2],
  ];
}
export function splitLine(poly: Polygon, a: V2, b: V2): [Polygon[], Polygon[]] {
  if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.01) throw Error("两点间距太小");
  return [
    clean(pc.intersection(poly, [halfPlane(a, b, 1, poly)])),
    clean(pc.intersection(poly, [halfPlane(a, b, -1, poly)])),
  ];
}
export function splitPolyline(s: Sheet, points: V2[]): Polygon[] {
  if (points.length < 2) throw Error("至少需要两个切割点");
  if (points.length === 2) {
    const parts = splitLine(s.polygon, points[0], points[1]).flat();
    if (parts.length < 2) throw Error("切线必须穿过纸张");
    return parts;
  }
  const ring = s.polygon[0],
    start = nearestEdge(points[0], ring),
    end = nearestEdge(points.at(-1)!, ring);
  if (start.distance > 2 || end.distance > 2 || start.index === end.index)
    throw Error("折线切割的首尾须落在不同的外边缘上（2 mm 吸附）");
  const line = [start.point, ...points.slice(1, -1), end.point];
  if (line.slice(1, -1).some((p) => !contains(p, s.polygon)))
    throw Error("中间切割点须位于纸张内");
  const route = (a: typeof start, b: typeof end) => {
    const out: Ring = [a.point];
    for (
      let i = (a.index + 1) % ring.length;
      i !== (b.index + 1) % ring.length;
      i = (i + 1) % ring.length
    )
      out.push(ring[i]);
    out.push(b.point);
    return out;
  };
  const r1 = [...route(start, end), ...line.slice(1, -1).reverse()],
    r2 = [...route(end, start), ...line.slice(1, -1)];
  const parts = [
    ...clean(pc.intersection(s.polygon, [r1])),
    ...clean(pc.intersection(s.polygon, [r2])),
  ];
  const a0 =
      Math.abs(area(ring)) -
      s.polygon.slice(1).reduce((a, r) => a + Math.abs(area(r)), 0),
    sum = parts.reduce(
      (a, p) =>
        a +
        Math.abs(area(p[0])) -
        p.slice(1).reduce((a, r) => a + Math.abs(area(r)), 0),
      0,
    );
  if (parts.length < 2 || Math.abs(sum - a0) > 0.01)
    throw Error("切割路径交叉或未形成有效分件");
  return parts;
}
export function replacePolygons(s: Sheet, polys: Polygon[]): Sheet[] {
  return polys.map((polygon, i) => ({
    ...structuredClone(s),
    id: i ? uid() : s.id,
    name: i ? `${s.name} · 分件 ${i + 1}` : s.name,
    polygon,
    outlinePath: undefined,
    creases: s.creases
      .filter((c) => creaseSegments(polygon, c).length)
      .map((c) => ({ ...c, id: i ? uid() : c.id })),
    anchor: contains(s.anchor, polygon) ? s.anchor : centroid(polygon),
  }));
}
export function centroid(poly: Polygon): V2 {
  const r = poly[0];
  let x = 0,
    y = 0,
    a = 0;
  r.forEach((p, i) => {
    const q = r[(i + 1) % r.length],
      v = p[0] * q[1] - q[0] * p[1];
    a += v;
    x += (p[0] + q[0]) * v;
    y += (p[1] + q[1]) * v;
  });
  return Math.abs(a) < EPS ? r[0] : [x / (3 * a), y / (3 * a)];
}
// Intersect an infinite crease line with the actual paper, excluding holes.
export function creaseSegments(
  poly: Polygon,
  c: Pick<Crease, "a" | "b">,
): [V2, V2][] {
  const [a, b] = [c.a, c.b],
    dx = b[0] - a[0],
    dy = b[1] - a[1],
    len = Math.hypot(dx, dy);
  if (len < EPS) return [];
  const d: V2 = [dx / len, dy / len],
    ts: number[] = [];
  for (const ring of poly)
    ring.forEach((p, i) => {
      const q = ring[(i + 1) % ring.length],
        ex = q[0] - p[0],
        ey = q[1] - p[1],
        den = d[0] * ey - d[1] * ex;
      if (Math.abs(den) < EPS) {
        if (Math.abs(cross(a, b, p)) < EPS) {
          ts.push(
            (p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1],
            (q[0] - a[0]) * d[0] + (q[1] - a[1]) * d[1],
          );
        }
        return;
      }
      const px = p[0] - a[0],
        py = p[1] - a[1],
        t = (px * ey - py * ex) / den,
        u = (px * d[1] - py * d[0]) / den;
      if (u >= -EPS && u <= 1 + EPS) ts.push(t);
    });
  const unique = ts
      .sort((a, b) => a - b)
      .filter((v, i, arr) => !i || Math.abs(v - arr[i - 1]) > EPS),
    out: [V2, V2][] = [];
  for (let i = 1; i < unique.length; i++) {
    const t0 = unique[i - 1],
      t1 = unique[i],
      m: V2 = [a[0] + (d[0] * (t0 + t1)) / 2, a[1] + (d[1] * (t0 + t1)) / 2];
    // A crease must have paper on both sides; a cut boundary is never also a fold.
    if (
      contains([m[0] - d[1] * 1e-5, m[1] + d[0] * 1e-5], poly) &&
      contains([m[0] + d[1] * 1e-5, m[1] - d[0] * 1e-5], poly)
    )
      out.push([
        [a[0] + d[0] * t0, a[1] + d[1] * t0],
        [a[0] + d[0] * t1, a[1] + d[1] * t1],
      ]);
  }
  return out;
}
/** Imported fold hinges have finite endpoints; legacy handmade creases span the sheet. */
export function sheetCreaseSegments(
  sheet: Sheet,
  c: Pick<Crease, "a" | "b">,
): [V2, V2][] {
  const segments = creaseSegments(sheet.polygon, c);
  if (!sheet.imported?.finite) return segments;
  const dx = c.b[0] - c.a[0],
    dy = c.b[1] - c.a[1],
    len = Math.hypot(dx, dy);
  if (len < 1e-8) return [];
  const project = (p: V2) =>
    ((p[0] - c.a[0]) * dx + (p[1] - c.a[1]) * dy) / len;
  return segments.flatMap(([a, b]) => {
    const t0 = Math.max(0, Math.min(project(a), project(b))),
      t1 = Math.min(len, Math.max(project(a), project(b)));
    return t1 - t0 > 1e-7
      ? [
          [
            [c.a[0] + (dx * t0) / len, c.a[1] + (dy * t0) / len],
            [c.a[0] + (dx * t1) / len, c.a[1] + (dy * t1) / len],
          ] as [V2, V2],
        ]
      : [];
  });
}
export interface Panel {
  polygon: Polygon;
  matrix: THREE.Matrix4;
}
export function compilePanels(s: Sheet) {
  let pieces: Polygon[] = [s.polygon];
  for (const c of s.imported ? [] : s.creases) {
    pieces = pieces.flatMap((p) => splitLine(p, c.a, c.b).flat());
    if (pieces.length > 256) throw Error("折痕过密，请减少折痕数量");
  }
  if (s.imported) pieces = finitePieces(s);
  const graph: { to: number; c: Crease }[][] = pieces.map(() => []);
  for (let i = 0; i < pieces.length; i++)
    for (let j = i + 1; j < pieces.length; j++)
      for (const c of s.creases) {
        const edgeInterval = (p: Polygon) => {
          const d = new THREE.Vector2(
            c.b[0] - c.a[0],
            c.b[1] - c.a[1],
          ).normalize();
          const spans: [number, number][] = [];
          for (const r of p)
            r.forEach((a, k) => {
              const b = r[(k + 1) % r.length];
              if (
                Math.abs(cross(c.a, c.b, a)) < 0.001 &&
                Math.abs(cross(c.a, c.b, b)) < 0.001
              ) {
                const t0 = (a[0] - c.a[0]) * d.x + (a[1] - c.a[1]) * d.y,
                  t1 = (b[0] - c.a[0]) * d.x + (b[1] - c.a[1]) * d.y;
                spans.push([Math.min(t0, t1), Math.max(t0, t1)]);
              }
            });
          return spans;
        };
        if (
          edgeInterval(pieces[i]).some((a) =>
            edgeInterval(pieces[j]).some((b) => {
              const len = Math.hypot(c.b[0] - c.a[0], c.b[1] - c.a[1]);
              let spans: [number, number][] = [
                [
                  Math.max(a[0], b[0], s.imported ? 0 : -Infinity),
                  Math.min(a[1], b[1], s.imported ? len : Infinity),
                ],
              ];
              for (const cut of s.cuts || []) {
                if (
                  Math.abs(cross(c.a, c.b, cut.a)) / len > 1e-4 ||
                  Math.abs(cross(c.a, c.b, cut.b)) / len > 1e-4
                )
                  continue;
                const project = (p: V2) =>
                  ((p[0] - c.a[0]) * (c.b[0] - c.a[0]) +
                    (p[1] - c.a[1]) * (c.b[1] - c.a[1])) /
                  len;
                const low = Math.min(project(cut.a), project(cut.b)),
                  high = Math.max(project(cut.a), project(cut.b));
                spans = spans
                  .flatMap(([l, h]) =>
                    high <= l || low >= h
                      ? [[l, h]]
                      : [
                          [l, Math.min(h, low)],
                          [Math.max(l, high), h],
                        ],
                  )
                  .filter(([l, h]) => h - l > 0.001) as [number, number][];
              }
              return spans.some(([l, h]) => h - l > 0.001);
            }),
          )
        ) {
          graph[i].push({ to: j, c });
          graph[j].push({ to: i, c });
          break;
        }
      }
  // A hole at the reference point does not change which rigid paper face is
  // fixed. Use the face outline, rather than switching to a larger flap.
  let root = pieces.findIndex((p) => contains(s.anchor, [p[0]]));
  if (root < 0)
    root = pieces
      .map((p) => Math.abs(area(p[0])))
      .indexOf(Math.max(...pieces.map((p) => Math.abs(area(p[0])))));
  return { pieces, graph, root };
}
export function panels(
  s: Sheet,
  fold: number,
  compiled = compilePanels(s),
): { panels: Panel[]; warnings: string[] } {
  const { pieces, graph, root } = compiled;
  const out: Panel[] = pieces.map((p) => ({
    polygon: p,
    matrix: new THREE.Matrix4(),
  }));
  const warnings: string[] = [];
  const seen = new Set<number>();
  const queue = [root];
  seen.add(root);
  let links = 0;
  while (queue.length) {
    const i = queue.shift()!;
    for (const { to, c } of graph[i]) {
      links++;
      if (seen.has(to)) continue;
      seen.add(to);
      queue.push(to);
      const side = cross(c.a, c.b, centroid(pieces[to])) >= 0 ? 1 : -1;
      const angle =
        THREE.MathUtils.degToRad(c.angle * fold) *
        (c.direction === "valley" ? 1 : -1) *
        (side === c.side ? -c.side : c.side);
      const a = new THREE.Vector3(c.a[0], 0, c.a[1]),
        axis = new THREE.Vector3(
          c.b[0] - c.a[0],
          0,
          c.b[1] - c.a[1],
        ).normalize();
      out[to].matrix = out[i].matrix
        .clone()
        .multiply(new THREE.Matrix4().makeTranslation(a.x, 0, a.z))
        .multiply(new THREE.Matrix4().makeRotationAxis(axis, angle))
        .multiply(new THREE.Matrix4().makeTranslation(-a.x, 0, -a.z));
    }
  }
  if (links / 2 > pieces.length - 1)
    warnings.push("存在闭环折痕：当前按生成树展示，闭合关系需要逐步检查");
  if (seen.size < pieces.length)
    warnings.push("纸样包含未连接区域，建议切断为独立部件");
  return { panels: out, warnings };
}
export function sheetMatrix(s: Sheet) {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(...s.position),
    new THREE.Quaternion().setFromEuler(
      new THREE.Euler(...(s.rotation.map(THREE.MathUtils.degToRad) as V3)),
    ),
    new THREE.Vector3(1, 1, 1),
  );
}
const materialPanelsCache = new WeakMap<
  Sheet,
  { polygon: Polygon; key: string; result: ReturnType<typeof panels> }
>();
export function materialPoint(s: Sheet, p: V2, fold: number): THREE.Vector3 {
  const world = sheetMatrix(s);
  if (!s.creases.length || fold === 0)
    return new THREE.Vector3(p[0], 0, p[1]).applyMatrix4(world);
  const key = JSON.stringify([fold, s.anchor, s.creases, s.cuts]);
  let cached = materialPanelsCache.get(s);
  if (!cached || cached.polygon !== s.polygon || cached.key !== key) {
    cached = { polygon: s.polygon, key, result: panels(s, fold) };
    materialPanelsCache.set(s, cached);
  }
  const result = cached.result,
    panel =
      result.panels.find((v) => contains(p, v.polygon)) ||
      result.panels.find((v) =>
        v.polygon.some((r) => nearestEdge(p, r).distance < 1e-5),
      ) ||
      result.panels[0];
  return new THREE.Vector3(p[0], 0, p[1])
    .applyMatrix4(panel?.matrix || new THREE.Matrix4())
    .applyMatrix4(world);
}
export function resolveAssembly(project: Project): {
  sheets: Sheet[];
  warnings: string[];
} {
  const sheets = structuredClone(project.sheets),
    warnings: string[] = [],
    byId = new Map(sheets.map((s) => [s.id, s])),
    incoming = new Set<string>();
  for (const a of project.attachments) {
    const source = byId.get(a.a),
      target = byId.get(a.b);
    if (
      !source ||
      !target ||
      !contains(a.pointA, source.polygon) ||
      !contains(a.pointB, target.polygon)
    ) {
      warnings.push("装配引用已失效，请删除或重新连接");
      continue;
    }
    if (incoming.has(a.b)) {
      warnings.push("同一部件有多个定位约束，使用第一个定位");
      continue;
    }
    incoming.add(a.b);
    const seen = new Set([a.b]);
    let id = a.a;
    while (id) {
      if (seen.has(id)) {
        warnings.push("装配存在循环约束");
        break;
      }
      seen.add(id);
      id = project.attachments.find((t) => t.b === id)?.a || "";
    }
  }
  const applied = new Set<string>();
  for (let pass = 0; pass < sheets.length; pass++)
    for (const a of project.attachments) {
      if (applied.has(a.id) || warnings.includes("装配存在循环约束")) continue;
      if (project.attachments.some((b) => b.b === a.a && !applied.has(b.id)))
        continue;
      const s = byId.get(a.a),
        t = byId.get(a.b);
      if (
        !s ||
        !t ||
        !contains(a.pointA, s.polygon) ||
        !contains(a.pointB, t.polygon)
      )
        continue;
      const v = materialPoint(s, a.pointA, project.view.fold)
        .add(new THREE.Vector3(...a.offset))
        .sub(materialPoint(t, a.pointB, project.view.fold));
      t.position = t.position.map((x, i) => x + v.getComponent(i)) as V3;
      applied.add(a.id);
    }
  return { sheets, warnings };
}
export interface MeshData {
  positions: number[];
  uv: number[];
  indices: number[];
}
export function meshData(
  s: Sheet,
  fold: number,
): { data: MeshData; warnings: string[] } {
  const result = panels(s, fold),
    positions: number[] = [],
    uv: number[] = [],
    indices: number[] = [],
    world = sheetMatrix(s);
  for (const panel of result.panels) {
    const contour = panel.polygon[0].map((p) => new THREE.Vector2(...p)),
      holes = panel.polygon
        .slice(1)
        .map((r) => r.map((p) => new THREE.Vector2(...p))),
      all = panel.polygon.flat(),
      offset = positions.length / 3;
    for (const p of all) {
      const v = new THREE.Vector3(p[0], 0, p[1])
        .applyMatrix4(panel.matrix)
        .applyMatrix4(world);
      positions.push(v.x, v.y, v.z);
      uv.push(...p);
    }
    for (const t of THREE.ShapeUtils.triangulateShape(contour, holes))
      indices.push(offset + t[0], offset + t[2], offset + t[1]);
  }
  return { data: { positions, uv, indices }, warnings: result.warnings };
}
