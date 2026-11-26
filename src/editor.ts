import * as THREE from "three";
import pc from "polygon-clipping";
import {
  type Sheet,
  type Selection,
  type VertexRef,
  type EdgeRef,
  type V2,
  type V3,
  type Polygon,
  type Crease,
  uid,
} from "./model";
import {
  area,
  contains,
  nearestEdge,
  panels,
  centroid,
  materialPoint,
  extendEdge,
  replacePolygons,
  sheetCreaseSegments,
  creaseSegments,
} from "./geometry";
import { flattenPath } from "./shapes";
import {
  moveFoldedPaper,
  rotateFoldedPaper,
  type FoldMoveResult,
} from "./folding";
export function rotateSelection3D(
  s: Sheet,
  selection: Selection,
  degrees: V3,
  fold: number,
  pivot?: THREE.Vector3,
): FoldMoveResult {
  if (!degrees.every(Number.isFinite)) throw Error("旋转角度必须为有效数字");
  const center = pivot || materialPoint(s, selectionCenter(s, selection), fold);
  const q = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(...(degrees.map(THREE.MathUtils.degToRad) as V3)),
  );
  if (selection.mode !== "object")
    return rotateFoldedPaper(
      s,
      selectedMaterial(s, selection),
      q,
      center,
      fold,
    );
  const out = structuredClone(s),
    rotation = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(...(s.rotation.map(THREE.MathUtils.degToRad) as V3)),
    );
  const angles = new THREE.Euler().setFromQuaternion(
    q.clone().multiply(rotation),
  );
  out.rotation = [angles.x, angles.y, angles.z].map(
    THREE.MathUtils.radToDeg,
  ) as V3;
  out.position = new THREE.Vector3(...s.position)
    .sub(center)
    .applyQuaternion(q)
    .add(center)
    .toArray();
  return { sheet: out, actual: [0, 0, 0], remaining: 0, limited: false };
}
export function movePaperSelection(
  s: Sheet,
  selection: Selection,
  delta: V3,
  fold: number,
): FoldMoveResult {
  const frame = selectionFrame(s, selection, fold);
  const world = new THREE.Vector3(...delta).applyMatrix3(
    new THREE.Matrix3().setFromMatrix4(frame),
  );
  const result = moveFoldedPaper(
    s,
    selectedMaterial(s, selection),
    world.toArray(),
    fold,
  );
  return {
    ...result,
    actual: new THREE.Vector3(...result.actual)
      .applyMatrix3(new THREE.Matrix3().setFromMatrix4(frame.clone().invert()))
      .toArray(),
  };
}
// Objects translate in world coordinates. Components move through hinge angles,
// never by stretching the unfolded pattern or translating the complete sheet.
export function moveSelection3D(
  s: Sheet,
  selection: Selection,
  delta: V3,
  fold: number,
): Sheet {
  if (!delta.every(Number.isFinite)) throw new Error("位移必须是有效数字");
  if (selection.mode !== "object")
    return movePaperSelection(s, selection, delta, fold).sheet;
  const normal = new THREE.Vector3(...delta);
  const out = structuredClone(s);
  out.position = s.position.map((v, i) => v + normal.getComponent(i)) as V3;
  return out;
}
export function vertices(s: Sheet): { ref: VertexRef; point: V2 }[] {
  return s.polygon.flatMap((r, ring) =>
    (ring === 0 && s.outlinePath ? s.outlinePath.map((n) => n.point) : r).map(
      (point, index) => ({
        ref: {
          ring,
          index,
          ...(s.topology?.vertices.find(
            (v) => v.ring === ring && v.index === index,
          )
            ? {
                id: s.topology.vertices.find(
                  (v) => v.ring === ring && v.index === index,
                )!.id,
              }
            : {}),
        },
        point,
      }),
    ),
  );
}
export function edgeList(s: Sheet): { ref: EdgeRef; a: V2; b: V2 }[] {
  return s.polygon
    .flatMap((r, ring) => {
      if (ring === 0 && s.outlinePath)
        return s.outlinePath.flatMap((n, index) => {
          const next = s.outlinePath![(index + 1) % s.outlinePath!.length],
            points: V2[] = [];
          for (let j = 0; j <= 24; j++) {
            const t = j / 24,
              u = 1 - t,
              c1 = n.out || n.point,
              c2 = next.in || next.point;
            points.push([
              u * u * u * n.point[0] +
                3 * u * u * t * c1[0] +
                3 * u * t * t * c2[0] +
                t * t * t * next.point[0],
              u * u * u * n.point[1] +
                3 * u * u * t * c1[1] +
                3 * u * t * t * c2[1] +
                t * t * t * next.point[1],
            ]);
          }
          return points.slice(0, -1).map((a, i) => ({
            ref: {
              kind: "boundary",
              ring,
              index,
              ...(s.topology?.edges.find(
                (e) => e.ring === ring && e.index === index,
              )
                ? {
                    id: s.topology.edges.find(
                      (e) => e.ring === ring && e.index === index,
                    )!.id,
                  }
                : {}),
            } as EdgeRef,
            a,
            b: points[i + 1],
          }));
        });
      return r.map((a, index) => ({
        ref: {
          kind: "boundary",
          ring,
          index,
          id: s.topology?.edges.find(
            (e) => e.ring === ring && e.index === index,
          )?.id,
        } as EdgeRef,
        a,
        b: r[(index + 1) % r.length],
      }));
    })
    .flatMap((edge) => {
      const ts = [0, 1],
        dx = edge.b[0] - edge.a[0],
        dy = edge.b[1] - edge.a[1];
      for (const c of s.creases) {
        const ex = c.b[0] - c.a[0],
          ey = c.b[1] - c.a[1],
          den = dx * ey - dy * ex;
        if (Math.abs(den) < 1e-10) continue;
        const qx = c.a[0] - edge.a[0],
          qy = c.a[1] - edge.a[1],
          t = (qx * ey - qy * ex) / den,
          u = (qx * dy - qy * dx) / den;
        if (t > 1e-7 && t < 1 - 1e-7 && u >= -1e-7 && u <= 1 + 1e-7) ts.push(t);
      }
      ts.sort((a, b) => a - b);
      return ts.slice(0, -1).flatMap((t, i) =>
        ts[i + 1] - t < 1e-7
          ? []
          : [
              {
                ...edge,
                a: [edge.a[0] + dx * t, edge.a[1] + dy * t] as V2,
                b: [
                  edge.a[0] + dx * ts[i + 1],
                  edge.a[1] + dy * ts[i + 1],
                ] as V2,
              },
            ],
      );
    })
    .concat(
      s.creases.flatMap((c) =>
        sheetCreaseSegments(s, c).map(([a, b]) => ({
          ref: { kind: "crease", id: c.id } as EdgeRef,
          a,
          b,
        })),
      ),
    );
}
export const sameRef = (a: unknown, b: unknown) => {
  const x = a as { id?: string; kind?: string; ring?: number; index?: number },
    y = b as typeof x;
  return x.id && y.id
    ? x.id === y.id
    : x.kind === y.kind && x.ring === y.ring && x.index === y.index;
};
export function selectedMaterial(s: Sheet, selection: Selection): V2[] {
  if (selection.mode === "point")
    return vertices(s)
      .filter((v) => selection.points.some((r) => sameRef(r, v.ref)))
      .map((v) => v.point);
  if (selection.mode === "edge")
    return selection.edges.flatMap((e) => {
      if (e.kind === "crease") {
        const c = s.creases.find((c) => c.id === e.id);
        return c ? [c.a, c.b] : [];
      }
      const r =
        e.ring === 0 && s.outlinePath
          ? s.outlinePath.map((n) => n.point)
          : s.polygon[e.ring];
      return r ? [r[e.index], r[(e.index + 1) % r.length]] : [];
    });
  if (selection.mode === "face" && selection.face !== null) {
    const panel = panels(s, 0).panels[selection.face];
    if (panel) return panel.polygon[0];
  }
  return vertices(s).map((v) => v.point);
}
export function selectionCenter(s: Sheet, selection: Selection): V2 {
  const v = selectedMaterial(s, selection);
  return v.length
    ? [
        v.reduce((a, p) => a + p[0], 0) / v.length,
        v.reduce((a, p) => a + p[1], 0) / v.length,
      ]
    : centroid(s.polygon);
}
export function selectionFrame(
  s: Sheet,
  selection: Selection,
  fold: number,
): THREE.Matrix4 {
  const point = selectionCenter(s, selection),
    p = panels(s, fold).panels.find(
      (v) =>
        contains(point, v.polygon) ||
        nearestEdge(point, v.polygon[0]).distance < 1e-5,
    );
  const q = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(...(s.rotation.map(THREE.MathUtils.degToRad) as V3)),
  );
  return new THREE.Matrix4()
    .makeRotationFromQuaternion(q)
    .multiply(p?.matrix || new THREE.Matrix4())
    .setPosition(materialPoint(s, point, fold));
}
export function transformMaterial(
  s: Sheet,
  f: (p: V2) => V2,
  predicate: (p: V2, ref?: VertexRef) => boolean = () => true,
): Sheet {
  const out = structuredClone(s);
  out.polygon = out.polygon.map((r, ring) =>
    r.map((p, index) => (predicate(p, { ring, index }) ? f(p) : p)),
  );
  if (out.outlinePath) {
    out.outlinePath = out.outlinePath.map((n, index) =>
      predicate(n.point, { ring: 0, index })
        ? {
            point: f(n.point),
            ...(n.in ? { in: f(n.in) } : {}),
            ...(n.out ? { out: f(n.out) } : {}),
          }
        : n,
    );
    out.polygon[0] = flattenPath(out.outlinePath);
  }
  out.creases = out.creases.map((c) => ({
    ...c,
    a: predicate(c.a) ? f(c.a) : c.a,
    b: predicate(c.b) ? f(c.b) : c.b,
  }));
  out.cuts = out.cuts?.map((c) => ({
    ...c,
    a: predicate(c.a) ? f(c.a) : c.a,
    b: predicate(c.b) ? f(c.b) : c.b,
  }));
  if (predicate(out.anchor)) out.anchor = f(out.anchor);
  return out;
}
export function validateSheet(s: Sheet) {
  const original = Math.abs(area(s.polygon[0]));
  if (original < 0.1) throw Error("纸样不能折叠成零面积");
  for (const ring of s.polygon) {
    if (
      ring.some((p) =>
        p.some((v) => !Number.isFinite(v) || Math.abs(v) > 100000),
      )
    )
      throw Error("坐标超出范围");
    for (let i = 0; i < ring.length; i++)
      if (
        Math.hypot(
          ring[i][0] - ring[(i + 1) % ring.length][0],
          ring[i][1] - ring[(i + 1) % ring.length][1],
        ) < 1e-7
      )
        throw Error("移动导致顶点重叠");
  }
  const normalized = pc.union(s.polygon);
  if (
    normalized.length !== 1 ||
    Math.abs(Math.abs(area(normalized[0][0] as V2[])) - original) > 0.01
  )
    throw Error("轮廓发生自交，请减少移动距离");
}
export function transformSelection(
  s: Sheet,
  selection: Selection,
  delta: V2 = [0, 0],
  scale: V2 = [1, 1],
  angle = 0,
): Sheet {
  const center = selectionCenter(s, selection),
    v = selectedMaterial(s, selection),
    r = (angle * Math.PI) / 180;
  const f = (p: V2): V2 => {
    const x = (p[0] - center[0]) * scale[0],
      y = (p[1] - center[1]) * scale[1];
    return [
      center[0] + Math.cos(r) * x - Math.sin(r) * y + delta[0],
      center[1] + Math.sin(r) * x + Math.cos(r) * y + delta[1],
    ];
  };
  const panel =
    selection.mode === "face" && selection.face !== null
      ? panels(s, 0).panels[selection.face]?.polygon
      : undefined;
  const predicate = (p: V2, ref?: VertexRef) =>
    selection.mode === "object" ||
    (selection.mode === "face" &&
      (panel
        ? contains(p, panel) ||
          panel.some((r) => nearestEdge(p, r).distance < 1e-5)
        : true)) ||
    (selection.mode === "point" && ref
      ? selection.points.some((r) => sameRef(r, ref))
      : v.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-5));
  const out = transformMaterial(s, f, predicate);
  validateSheet(out);
  return out;
}
export function extrude(s: Sheet, edge: EdgeRef, distance: number): Sheet[] {
  if (edge.kind !== "boundary" || edge.ring !== 0)
    throw Error("请选择纸张外轮廓的一条边进行拉伸");
  if (distance < 0.1) throw Error("拉伸距离至少为 0.1 mm");
  if (s.outlinePath) {
    const a = s.outlinePath[edge.index],
      b = s.outlinePath[(edge.index + 1) % s.outlinePath.length];
    if (a.out || b.in) throw Error("曲线边请先编辑节点；拉伸适用于直线边");
  }
  const r = s.outlinePath ? s.outlinePath.map((n) => n.point) : s.polygon[0],
    a = r[edge.index],
    b = r[(edge.index + 1) % r.length];
  const actual = nearestEdge(
    [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
    s.polygon[0],
  ).index;
  const out = replacePolygons(s, extendEdge(s, actual, distance));
  for (const p of out) {
    delete p.outlinePath;
    if (
      !p.creases.some(
        (c) =>
          Math.abs(
            (c.b[0] - c.a[0]) * (a[1] - c.a[1]) -
              (c.b[1] - c.a[1]) * (a[0] - c.a[0]),
          ) < 1e-6 &&
          Math.abs(
            (c.b[0] - c.a[0]) * (b[1] - c.a[1]) -
              (c.b[1] - c.a[1]) * (b[0] - c.a[0]),
          ) < 1e-6,
      )
    )
      p.creases.push({
        id: uid(),
        a,
        b,
        angle: 0,
        direction: "valley",
        side: 1,
      });
  }
  return out;
}
export function addCrease(s: Sheet, a: V2, b: V2): Crease {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (length < 1 || !creaseSegments(s.polygon, { a, b }).length)
    throw Error("折痕需穿过纸张，长度至少为 1 mm");
  if (s.creases.length >= 24) throw Error("每张纸最多支持 24 条折痕");
  const d = (p: V2) =>
    Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) /
    length;
  if (s.creases.some((c) => d(c.a) < 0.01 && d(c.b) < 0.01))
    throw Error("该位置已有折痕");
  const c: Crease = { id: uid(), a, b, angle: 0, direction: "valley", side: 1 };
  s.creases.push(c);
  return c;
}
