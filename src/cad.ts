import { resolveBatch, batchErrors } from "./holeBatch";
import { initNetLayout } from "./netLayout";
import { applyPlacementConstraints } from "./placement";
import { applySpatialConstraints } from "./spatial";
import { resizeLocalEdges } from "./localDimension";
import { normalizeSharedLengths } from "./dimensionRules";
import { parameterValues } from "./expressions";
import * as THREE from "three";
import pc from "polygon-clipping";
import {
  uid,
  bounds,
  type Sheet,
  type Polygon,
  type Project,
  type V2,
  type EdgeRef,
  type PathNode,
  type Selection,
} from "./model";
import type {
  CadModel,
  Feature,
  GeometryState,
  TopoEdge,
  PointAnchor,
  HoleProfile,
  HoleDraft,
} from "./cadTypes";
import {
  panels,
  contains,
  nearestEdge,
  subtract,
  replacePolygons,
  splitPolyline,
  area,
} from "./geometry";
import { primitiveSheet, pathSheet, flattenPath } from "./shapes";
import { angledExtrude, type ExtrusionResult } from "./extrusion";
import { validateSheet } from "./editor";
export const geometryState = (s: Sheet): GeometryState =>
  structuredClone({
    polygon: s.polygon,
    ...(s.cuts?.length ? { cuts: s.cuts } : {}),
    creases: s.creases,
    anchor: s.anchor,
    ...(s.outlinePath ? { outlinePath: s.outlinePath } : {}),
  });
const copy = <T>(v: T): T => structuredClone(v);
const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);
export function initCad(s: Sheet): Sheet {
  if (!s.cad) {
    const rings = s.polygon.map((r, i) =>
      i === 0 && s.outlinePath ? s.outlinePath.map((n) => n.point) : r,
    );
    let fixedVertex = 0;
    rings[0].forEach((v, i) => {
      const f = rings[0][fixedVertex];
      if (v[1] < f[1] - 1e-6 || (Math.abs(v[1] - f[1]) < 1e-6 && v[0] < f[0]))
        fixedVertex = i;
    });
    s.cad = {
      base: geometryState(s),
      baseEdgeIds: rings.map((r) => r.map(() => uid())),
      baseVertexIds: rings.map((r) => r.map(() => uid())),
      features: [],
      fixed: [...rings[0][fixedVertex]],
      fixedVertex,
    };
  }
  if (!s.topology) tagTopology(s, baseSources(s, s.cad), s.cad);
  return s;
}
export function initProject(p: Project): Project {
  const hasGroups = p.version === 11 || !!p.groups?.length;
  p.version =
    p.sheets.some((s) => s.cuts?.length) || p.version === 10
      ? 10
      : p.sheets.some((s) => s.imported) || p.version === 9
        ? 9
        : 8;
  if (hasGroups) p.version = 11;
  p.groups ??= [];
  p.parameters ??= [];
  p.sheets.forEach(initCad);
  normalizeSharedLengths(p);
  initNetLayout(p);
  return p;
}
function baseSources(s: Sheet, cad: CadModel): TopoEdge[] {
  return s.outlinePath
    ? expandedSources(s, "base").map((e) => ({
        ...e,
        id: cad.baseEdgeIds[0][e.index],
        featureId: undefined,
      }))
    : sources(s, cad.baseEdgeIds);
}
function sources(s: Sheet, ids?: string[][], featureId?: string): TopoEdge[] {
  return s.polygon.flatMap((r, ring) => {
    if (ring === 0 && s.outlinePath)
      return s.outlinePath.map((n, index) => ({
        id: ids?.[ring]?.[index] || `${featureId}:e${index}`,
        ring,
        index,
        a: n.point,
        b: s.outlinePath![(index + 1) % s.outlinePath!.length].point,
        curved: !!(
          n.out || s.outlinePath![(index + 1) % s.outlinePath!.length].in
        ),
        featureId,
      }));
    return r.map((a, index) => ({
      id: ids?.[ring]?.[index] || `${featureId}:r${ring}:e${index}`,
      ring,
      index,
      a,
      b: r[(index + 1) % r.length],
      featureId,
    }));
  });
}
function expandedSources(s: Sheet, featureId: string): TopoEdge[] {
  if (!s.outlinePath) return sources(s, undefined, featureId);
  return s.outlinePath.flatMap((n, i) => {
    const next = s.outlinePath![(i + 1) % s.outlinePath!.length],
      pts = flattenPath([n, next], 0.04, false);
    return pts.slice(0, -1).map((a, j) => ({
      id: featureId + ":e" + i,
      ring: 0,
      index: i,
      a,
      b: pts[j + 1],
      curved: !!(n.out || next.in),
      featureId,
    }));
  });
}
function segmentOn(a: V2, b: V2, s: TopoEdge) {
  const dx = s.b[0] - s.a[0],
    dy = s.b[1] - s.a[1],
    l = Math.hypot(dx, dy);
  if (l < 1e-8) return false;
  return [a, b].every(
    (p) =>
      Math.abs(dx * (p[1] - s.a[1]) - dy * (p[0] - s.a[0])) / l < 1e-5 &&
      ((p[0] - s.a[0]) * dx + (p[1] - s.a[1]) * dy) / (l * l) > -1e-6 &&
      ((p[0] - s.a[0]) * dx + (p[1] - s.a[1]) * dy) / (l * l) < 1 + 1e-6,
  );
}
export function tagTopology(s: Sheet, source: TopoEdge[], cad = s.cad) {
  // Polygon booleans merge collinear segments. Restore exact source junctions
  // so adjacent modeling edges retain distinct identities instead of guessing a reference.
  if (!s.outlinePath)
    s.polygon = s.polygon.map((r) =>
      r.flatMap((a, i) => {
        const b = r[(i + 1) % r.length],
          dx = b[0] - a[0],
          dy = b[1] - a[1],
          den = dx * dx + dy * dy;
        if (den < 1e-16) return [a];
        const ts = [0];
        for (const e of source)
          for (const q of [e.a, e.b]) {
            const t = ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / den;
            if (
              t > 1e-7 &&
              t < 1 - 1e-7 &&
              Math.abs(dx * (q[1] - a[1]) - dy * (q[0] - a[0])) /
                Math.sqrt(den) <
                1e-6 &&
              !ts.some((v) => Math.abs(v - t) < 1e-7)
            )
              ts.push(t);
          }
        return ts
          .sort((x, y) => x - y)
          .map((t) => [a[0] + dx * t, a[1] + dy * t] as V2);
      }),
    );
  const raw = sources(s),
    edges = raw.map((e) => {
      const exact = source.find((v) => segmentOn(e.a, e.b, v));
      return {
        ...e,
        id: exact?.id || `${s.id}:unresolved:${e.ring}:${e.index}`,
        curved: exact?.curved,
        featureId: exact?.featureId,
      };
    });
  if (s.outlinePath && cad)
    edges.forEach((e, i) => {
      e.id = cad.baseEdgeIds[0][i];
      e.curved = !!(
        s.outlinePath![i].out || s.outlinePath![(i + 1) % edges.length].in
      );
    });
  const vertices = raw.map((e) => {
    const ring = edges.filter((v) => v.ring === e.ring),
      prev = ring[(e.index + ring.length - 1) % ring.length];
    const baseIndex =
      cad?.baseEdgeIds[e.ring]?.findIndex(
        (id, i, ids) =>
          id === e.id && ids[(i + ids.length - 1) % ids.length] === prev?.id,
      ) ?? -1;
    const baseVertex = cad?.base.polygon
      .flatMap((r, ring) =>
        (ring === 0 && cad.base.outlinePath
          ? cad.base.outlinePath.map((n) => n.point)
          : r
        ).map((p, index) => ({ p, id: cad.baseVertexIds[ring][index] })),
      )
      .find(
        (v) =>
          Math.abs(v.p[0] - e.a[0]) < 1e-8 && Math.abs(v.p[1] - e.a[1]) < 1e-8,
      );
    return {
      id:
        baseVertex?.id ||
        (baseIndex >= 0
          ? cad!.baseVertexIds[e.ring][baseIndex]
          : `v:${[e.id, prev?.id].sort().join(":")}:${e.ring}`),
      ring: e.ring,
      index: e.index,
      point: e.a,
    };
  });
  s.topology = { edges, vertices };
  if (cad) {
    cad.labels ??= {};
    for (const e of edges)
      if (!cad.labels[e.id])
        cad.labels[e.id] = "E" + (Object.keys(cad.labels).length + 1);
  }
}
export function edgeEntity(s: Sheet, ref: EdgeRef): TopoEdge {
  initCad(s);
  if (ref.kind === "crease") {
    const c = s.creases.find((c) => c.id === ref.id);
    if (!c) throw Error("折痕引用失效");
    return { id: c.id, ring: -1, index: 0, a: c.a, b: c.b };
  }
  const e = ref.id
    ? s.topology!.edges.find(
        (e) => e.id === ref.id && e.ring === ref.ring && e.index === ref.index,
      ) || edgeById(s, ref.id)
    : s.topology!.edges.find(
        (e) => e.ring === ref.ring && e.index === ref.index,
      );
  if (!e) throw Error("边引用失效，请重新选择");
  return e;
}
export function edgeById(s: Sheet, id: string): TopoEdge {
  const list = s.topology?.edges.filter((e) => e.id === id) || [];
  if (!list.length) {
    const c = s.creases.find((c) => c.id === id);
    if (c) return { id, ring: -1, index: 0, a: c.a, b: c.b };
    throw Error(`边引用失效：${id.slice(0, 8)}，请重新选边或解除尺寸`);
  }
  if (list.some((e) => e.curved)) return list[0];
  if (list.length === 1) return list[0];
  const p = list[0],
    d: [number, number] = [p.b[0] - p.a[0], p.b[1] - p.a[1]],
    l = Math.hypot(...d);
  const t = (v: V2) => ((v[0] - p.a[0]) * d[0] + (v[1] - p.a[1]) * d[1]) / l;
  const spans = list
    .map((e) => [Math.min(t(e.a), t(e.b)), Math.max(t(e.a), t(e.b))])
    .sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < spans.length; i++)
    if (spans[i][0] > spans[i - 1][1] + 1e-5)
      throw Error("目标边已分裂，请重新选边");
  const pts = list.flatMap((e) => [e.a, e.b]).sort((a, b) => t(a) - t(b));
  return { ...p, a: pts[0], b: pts.at(-1)! };
}
export const edgeLength = (s: Sheet, id: string) => {
  const e = edgeById(s, id);
  if (e.curved) throw Error("曲线弧长暂不支持驱动；可定义圆孔直径");
  return Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]);
};
export function faceEntities(s: Sheet, fold = 0) {
  return panels(s, fold).panels.map((p, index) => {
    const pts = p.polygon[0],
      center: V2 = [
        pts.reduce((a, v) => a + v[0], 0) / pts.length,
        pts.reduce((a, v) => a + v[1], 0) / pts.length,
      ];
    return {
      ...p,
      index,
      id: s.imported
        ? importedRegionId(s, p.polygon)
        : `${s.id}:face:${
            s.creases
              .map(
                (c) =>
                  `${c.id}:${(c.b[0] - c.a[0]) * (center[1] - c.a[1]) - (c.b[1] - c.a[1]) * (center[0] - c.a[0]) >= 0 ? "+" : "-"}`,
              )
              .sort()
              .join("|") || "base"
          }`,
    };
  });
}
function importedRegionId(s: Sheet, polygon: Polygon) {
  const candidates = [
    ...(s.topology?.edges || []),
    ...s.creases.map((c) => ({ ...c, ring: -1, index: 0 })),
  ];
  const ids = new Set<string>();
  for (const ring of polygon)
    for (let i = 0; i < ring.length; i++)
      for (const e of candidates)
        if (segmentOn(ring[i], ring[(i + 1) % ring.length], e)) ids.add(e.id);
  if (!ids.size) throw Error("导入面边界来源失效，请重新导入刀模");
  const signature = [...ids].sort().join("|");
  let hash = 2166136261;
  for (let i = 0; i < signature.length; i++) {
    hash ^= signature.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${s.id}:face:region-${(hash >>> 0).toString(16)}`;
}
export function faceById(s: Sheet, id: string, fold = 0) {
  const f = faceEntities(s, fold).find((f) => f.id === id);
  if (!f) throw Error("目标面已变化，请重新选择面");
  return f;
}
export function anchorPoint(s: Sheet, p: V2): PointAnchor {
  const b = bounds(s.polygon),
    e = s.topology?.edges.find(
      (e) => !e.curved && nearestEdge(p, [e.a, e.b]).distance < 1e-4,
    );
  if (e) {
    const dx = e.b[0] - e.a[0],
      dy = e.b[1] - e.a[1];
    return {
      edgeId: e.id,
      t: ((p[0] - e.a[0]) * dx + (p[1] - e.a[1]) * dy) / (dx * dx + dy * dy),
      uv: [(p[0] - b.x) / b.w, (p[1] - b.y) / b.h],
    };
  }
  return { uv: [(p[0] - b.x) / b.w, (p[1] - b.y) / b.h] };
}
function resolvePoint(s: Sheet, a: PointAnchor): V2 {
  if (a.edgeId) {
    const e = edgeById(s, a.edgeId),
      t = a.t ?? 0;
    return [e.a[0] + (e.b[0] - e.a[0]) * t, e.a[1] + (e.b[1] - e.a[1]) * t];
  }
  const b = bounds(s.polygon);
  return [b.x + a.uv[0] * b.w, b.y + a.uv[1] * b.h];
}
export function holeShape(profile: HoleProfile, center: V2): Sheet {
  const { width: w, height: h, radius } = profile;
  if (w < 0.1 || h < 0.1 || !Number.isFinite(w + h + radius))
    throw Error("孔尺寸需大于 0.1 mm");
  if (profile.kind === "pen") {
    if (!profile.nodes || profile.nodes.length < 3)
      throw Error("钢笔轮廓尚未闭合");
    return pathSheet(
      profile.nodes.map((n) => ({
        point: [n.point[0] + center[0], n.point[1] + center[1]],
        ...(n.in
          ? { in: [n.in[0] + center[0], n.in[1] + center[1]] as V2 }
          : {}),
        ...(n.out
          ? { out: [n.out[0] + center[0], n.out[1] + center[1]] as V2 }
          : {}),
      })),
    );
  }
  if (profile.kind === "rounded" && (radius < 0 || radius > Math.min(w, h) / 2))
    throw Error("圆角半径必须介于 0 和短边的一半之间");
  return primitiveSheet(
    profile.kind === "circle" ? "ellipse" : profile.kind,
    [center[0] - w / 2, center[1] - (profile.kind === "circle" ? w : h) / 2],
    [center[0] + w / 2, center[1] + (profile.kind === "circle" ? w : h) / 2],
    radius,
    0.1,
  );
}
export function validateHole(s: Sheet, faceId: string, shape: Sheet) {
  validateSheet(shape);
  const face = faceById(s, faceId);
  // A cutting shape may extend into empty space beyond the paper outline.
  // Only its intersection with the outer paper matters. Keep protecting
  // neighbouring folded faces and existing holes from accidental edits.
  const onPaper = pc.intersection(shape.polygon, [s.polygon[0]]);
  const overlap = pc.intersection(shape.polygon, face.polygon);
  if (!overlap.some((p) => Math.abs(area(p[0] as V2[])) > 1e-6))
    throw Error("切孔图形与目标纸面没有有效重叠，请移动图形");
  const diff = pc.difference(onPaper, face.polygon);
  const lost = diff.reduce((sum, p) => sum + Math.abs(area(p[0] as V2[])), 0);
  if (lost > 1e-6)
    throw Error("孔越过折痕或已有孔，请调整轮廓；允许超出纸张外边缘");
  for (const r of shape.polygon)
    for (const p of r)
      if (face.polygon.slice(1).some((r) => nearestEdge(p, r).distance < 0.001))
        throw Error("孔不能接触已有孔，请保留间距");
}
export function holeDraftError(s: Sheet, draft: HoleDraft): string | undefined {
  try {
    if (!draft.closed) throw Error("请先闭合钢笔轮廓");
    validateHole(s, draft.faceId, holeShape(draft.profile, draft.center));
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}
export function holeFeature(s: Sheet, d: HoleDraft): Feature {
  const f = faceById(s, d.faceId),
    b = bounds(f.polygon);
  validateHole(s, d.faceId, holeShape(d.profile, d.center));
  return {
    id: uid(),
    kind: "hole",
    faceId: d.faceId,
    uv: [(d.center[0] - b.x) / b.w, (d.center[1] - b.y) / b.h],
    profile: copy(d.profile),
  };
}
export function appendFeature(s: Sheet, feature: Feature): Sheet {
  initCad(s);
  const cad = copy(s.cad!);
  cad.features.push(copy(feature));
  return replaySheet({ ...copy(s), cad });
}
export function replaySheet(input: Sheet, stopAfter?: string): Sheet {
  initCad(input);
  const cad = copy(input.cad!);
  let s: Sheet = {
    ...copy(input),
    ...copy(cad.base),
    outlinePath: copy(cad.base.outlinePath),
    cad,
    topology: undefined,
  };
  if (s.outlinePath) s.polygon[0] = flattenPath(s.outlinePath);
  let source = baseSources(s, cad);
  tagTopology(s, source, { ...cad, features: [] });
  const localAt = (stage: string) => {
    const dims = cad.localDimensions?.filter((d) => d.stage === stage) || [];
    if (!dims.length) return;
    source = resizeLocalEdges(s, dims, source);
    if (s.outlinePath) s.polygon[0] = flattenPath(s.outlinePath);
    tagTopology(s, source);
  };
  localAt("base");
  if (stopAfter === "base") return s;
  for (const f of cad.features) {
    try {
      if (f.kind === "extrude") {
        const edge = edgeById(s, f.edgeId);
        if (edge.ring < 0) throw Error("内部折痕不能拉伸");
        const before = s;
        const result = angledExtrude(
          s,
          { kind: "boundary", ring: edge.ring, index: edge.index },
          f.length,
          f.angle,
          f.direction,
          f.hingeId,
        );
        s = result.sheet;
        const { a, b } = edge,
          c: V2 = [
            a[0] + f.direction[0] * f.length,
            a[1] + f.direction[1] * f.length,
          ],
          d: V2 = [
            b[0] + f.direction[0] * f.length,
            b[1] + f.direction[1] * f.length,
          ];
        source.push(
          {
            id: `${f.id}:outer`,
            ring: 0,
            index: 0,
            a: c,
            b: d,
            featureId: f.id,
          },
          { id: `${f.id}:side0`, ring: 0, index: 0, a, b: c, featureId: f.id },
          {
            id: `${f.id}:side1`,
            ring: 0,
            index: 0,
            a: b,
            b: d,
            featureId: f.id,
          },
        );
        s.cad = cad;
        void before;
      } else if (f.kind === "holeBatch") {
        const errors = batchErrors(s, f);
        if (Object.keys(errors).length)
          throw Error(
            "孔组 " +
              f.id.slice(0, 8) +
              "：" +
              Object.entries(errors)
                .map(
                  ([id, e]) =>
                    "孔 " +
                    (f.holes.findIndex((h) => h.id === id) + 1) +
                    " " +
                    e,
                )
                .join("；"),
          );
        const holes = resolveBatch(s, f);
        for (const h of holes.filter((h) => h.item.enabled)) {
          const poly = subtract(s, h.shape.polygon[0]);
          if (poly.length !== 1) throw Error("孔组导致纸样分件");
          source.push(...expandedSources(h.shape, h.item.id));
          s = replacePolygons(s, poly)[0];
          s.cad = cad;
        }
      } else if (f.kind === "hole") {
        const face = faceById(s, f.faceId),
          b = bounds(face.polygon),
          center: V2 = [b.x + f.uv[0] * b.w, b.y + f.uv[1] * b.h],
          shape = holeShape(f.profile, center);
        validateHole(s, f.faceId, shape);
        const poly = subtract(s, shape.polygon[0]);
        if (poly.length !== 1) throw Error("孔洞导致纸样分件");
        const hs = expandedSources(shape, f.id);
        source.push(...hs);
        s = replacePolygons(s, poly)[0];
        s.cad = cad;
      } else if (f.kind === "crease") {
        const a = resolvePoint(s, f.a),
          b = resolvePoint(s, f.b);
        s.creases.push({ ...copy(f.crease), a, b });
      } else if (f.kind === "cut") {
        const pts = f.points.map((p) => resolvePoint(s, p));
        const parts = splitPolyline(s, pts);
        if (parts.length < 2 || !parts[f.part])
          throw Error("切割拓扑变化，无法保持分件引用");
        s = replacePolygons(s, [parts[f.part]])[0];
        s.cad = cad;
        for (let i = 0; i < pts.length - 1; i++)
          source.push({
            id: `${f.id}:cut${i}`,
            ring: 0,
            index: 0,
            a: pts[i],
            b: pts[i + 1],
            featureId: f.id,
          });
      } else {
        const moves = new Map(f.moves.map((m) => [m.id, m.delta]));
        const old = s.topology!;
        const apply = (p: V2, id?: string): V2 => {
          const d = id ? moves.get(id) : undefined;
          return d ? [p[0] + d[0], p[1] + d[1]] : p;
        };
        if (s.outlinePath) {
          s.outlinePath = s.outlinePath.map((n, i) => {
            const v = old.vertices.find((v) => v.ring === 0 && v.index === i),
              d = v ? moves.get(v.id) : undefined;
            return !d
              ? n
              : {
                  point: apply(n.point, v?.id),
                  ...(n.in
                    ? { in: [n.in[0] + d[0], n.in[1] + d[1]] as V2 }
                    : {}),
                  ...(n.out
                    ? { out: [n.out[0] + d[0], n.out[1] + d[1]] as V2 }
                    : {}),
                };
          });
          for (const h of f.handles || []) {
            const vi = old.vertices.find((v) => v.id === h.id)?.index;
            if (vi === undefined) throw Error("钢笔控制柄引用失效");
            const n = s.outlinePath[vi];
            for (const side of ["in", "out"] as const) {
              const delta = h[side];
              if (delta === null) delete n[side];
              else if (delta) {
                const prev = n[side] || n.point;
                n[side] = [prev[0] + delta[0], prev[1] + delta[1]];
              }
            }
          }
          s.polygon[0] = flattenPath(s.outlinePath);
        } else
          s.polygon = s.polygon.map((r, ring) =>
            r.map((p, index) =>
              apply(
                p,
                old.vertices.find((v) => v.ring === ring && v.index === index)
                  ?.id,
              ),
            ),
          );
        if (f.creaseEdits) {
          for (const edit of f.creaseEdits) {
            const c = s.creases.find((c) => c.id === edit.id);
            if (!c) throw Error("轮廓编辑的折痕引用失效");
            c.a = [c.a[0] + edit.a[0], c.a[1] + edit.a[1]];
            c.b = [c.b[0] + edit.b[0], c.b[1] + edit.b[1]];
          }
        } else s.creases = copy(f.creases);
        source = sources(
          s,
          old.edges.reduce((rows, e) => {
            (rows[e.ring] ??= [])[e.index] = e.id;
            return rows;
          }, [] as string[][]),
        );
      }
      tagTopology(s, source);
      localAt(f.id);
      if (stopAfter === f.id) break;
    } catch (error) {
      throw Error(
        "步骤 " +
          (cad.features.indexOf(f) + 1) +
          " [" +
          f.kind +
          " / " +
          f.id.slice(0, 8) +
          "] 无法重建：" +
          (error instanceof Error ? error.message : String(error)),
      );
    }
  }
  s.id = input.id;
  s.name = input.name;
  s.position = copy(input.position);
  // Replaying early features may temporarily put a user-chosen fixed face
  // outside the partial contour. Restore its reference after the final contour.
  if (contains(cad.base.anchor, [s.polygon[0]]))
    s.anchor = copy(cad.base.anchor);
  s.rotation = copy(input.rotation);
  s.netPosition = input.netPosition ? copy(input.netPosition) : undefined;
  s.cad = cad;
  if (!stopAfter && cad.deletedLines) {
    s.creases = s.creases.filter(
      (c) => !cad.deletedLines!.creases.includes(c.id),
    );
    s.cuts = s.cuts?.filter((c) => !cad.deletedLines!.cuts.includes(c.id));
    tagTopology(s, source);
  }
  return s;
}
export function extrusionFeature(
  base: Sheet,
  result: ExtrusionResult,
): Feature {
  const e = edgeEntity(base, result.source);
  return {
    id: uid(),
    kind: "extrude",
    edgeId: e.id,
    length: result.length,
    angle: result.angle,
    direction: result.direction,
    hingeId: result.hingeId,
  };
}
// Resolve against the rebuilt topology, never the temporary boolean polygon's
// index: replay restores source junctions and can insert vertices before it.
export function extrusionEndEdge(
  sheet: Sheet,
  hingeId: string,
): Extract<EdgeRef, { kind: "boundary" }> {
  const feature = sheet.cad?.features.find(
    (f) => f.kind === "extrude" && f.hingeId === hingeId,
  );
  if (!feature) throw Error("拉伸步骤已失效，无法定位末端边");
  const edges =
    sheet.topology?.edges.filter((edge) => edge.id === `${feature.id}:outer`) ||
    [];
  if (edges.length !== 1 || edges[0].ring !== 0)
    throw Error("拉伸末端边已分裂或失效，请重新选择");
  const edge = edges[0];
  return { kind: "boundary", ring: edge.ring, index: edge.index, id: edge.id };
}
export function createCut(s: Sheet, points: V2[]): Sheet[] {
  initCad(s);
  const id = uid(),
    anchors = points.map((p) => anchorPoint(s, p)),
    parts = splitPolyline(s, points);
  if (parts.length < 2) throw Error("切线没有将纸样分开");
  return parts.map((_, part) => {
    const out = copy(s);
    if (part) {
      const oldId = out.id;
      out.id = uid();
      out.name += ` · 分件 ${part + 1}`;
      for (const feature of out.cad!.features)
        if (feature.kind === "hole")
          feature.faceId = feature.faceId.replace(
            oldId + ":face:",
            out.id + ":face:",
          );
    }
    const result = appendFeature(out, {
      id,
      kind: "cut",
      points: anchors,
      part,
    });
    return result;
  });
}
export function captureCadChanges(before: Project, next: Project) {
  initProject(next);
  for (const s of next.sheets) {
    const old = before.sheets.find((o) => o.id === s.id);
    if (!old) {
      initCad(s);
      continue;
    }
    initCad(old);
    if (!same(old.cad, s.cad)) {
      continue;
    }
    if (same(geometryState(old), geometryState(s))) continue;
    const added = s.creases.filter(
      (c) => !old.creases.some((v) => v.id === c.id),
    );
    if (same(old.polygon, s.polygon) && added.length) {
      let out = copy(old);
      for (const c of added)
        out = appendFeature(out, {
          id: c.id,
          kind: "crease",
          a: anchorPoint(old, c.a),
          b: anchorPoint(old, c.b),
          crease: copy(c),
        });
      s.cad = out.cad;
      s.topology = out.topology;
      continue;
    }
    if (same(old.polygon, s.polygon)) {
      const cad = copy(old.cad!);
      for (const c of s.creases) {
        const f = cad.features.find(
          (f) =>
            (f.kind === "extrude" && f.hingeId === c.id) ||
            (f.kind === "crease" && f.crease.id === c.id),
        );
        if (f?.kind === "extrude")
          f.angle = c.angle * (c.direction === "valley" ? 1 : -1);
        else if (f?.kind === "crease") f.crease = copy(c);
        else {
          const b = cad.base.creases.find((v) => v.id === c.id);
          if (b) Object.assign(b, c);
        }
      }
      cad.base.anchor = copy(s.anchor);
      s.cad = cad;
      s.topology = replaySheet({ ...s, cad }).topology;
      continue;
    }
    const oldVerts = old.topology!.vertices,
      newPoints = s.outlinePath
        ? s.outlinePath.map((n) => n.point)
        : s.polygon[0];
    if (
      s.polygon.length === old.polygon.length &&
      s.polygon.every((r, i) =>
        i === 0 && s.outlinePath && old.outlinePath
          ? s.outlinePath.length === old.outlinePath.length
          : r.length === old.polygon[i].length,
      )
    ) {
      const moves = oldVerts
        .map((v) => {
          const p =
            v.ring === 0 && s.outlinePath
              ? newPoints[v.index]
              : s.polygon[v.ring][v.index];
          return {
            id: v.id,
            delta: [p[0] - v.point[0], p[1] - v.point[1]] as V2,
          };
        })
        .filter((m) => Math.hypot(...m.delta) > 1e-8);
      const handles: Extract<Feature, { kind: "edit" }>["handles"] = [];
      if (s.outlinePath && old.outlinePath)
        s.outlinePath.forEach((n, i) => {
          const v = oldVerts.find((v) => v.ring === 0 && v.index === i)!,
            before = old.outlinePath![i],
            h: { id: string; in?: V2 | null; out?: V2 | null } = { id: v.id };
          for (const side of ["in", "out"] as const) {
            const a = before[side],
              b = n[side];
            if (same(a, b)) continue;
            if (!b) h[side] = null;
            else {
              const base = a || before.point,
                shift: V2 = [
                  n.point[0] - before.point[0],
                  n.point[1] - before.point[1],
                ];
              h[side] = [b[0] - base[0] - shift[0], b[1] - base[1] - shift[1]];
            }
          }
          if (h.in !== undefined || h.out !== undefined) handles.push(h);
        });
      const f: Feature = {
        id: uid(),
        kind: "edit",
        creaseEdits: s.creases.flatMap((c) => {
          const prev = old.creases.find((v) => v.id === c.id);
          return prev
            ? [
                {
                  id: c.id,
                  a: [c.a[0] - prev.a[0], c.a[1] - prev.a[1]] as V2,
                  b: [c.b[0] - prev.b[0], c.b[1] - prev.b[1]] as V2,
                },
              ]
            : [];
        }),
        moves,
        handles,
        creases: copy(s.creases),
      };
      s.cad = copy(old.cad!);
      s.cad.features.push(f);
      s.topology = replaySheet(s).topology;
    } else {
      throw Error("该操作必须通过建模特征执行，不能覆盖参数化纸样");
    }
  }
}
export function resolveSelection(s: Sheet, selection: Selection): Selection {
  const out = copy(selection);
  out.edges = out.edges.flatMap<EdgeRef>((ref) => {
    if (ref.kind === "crease")
      return s.creases.some((c) => c.id === ref.id) ? [ref] : [];
    const e = ref.id
      ? s.topology?.edges.find((e) => e.id === ref.id)
      : s.topology?.edges.find(
          (e) => e.ring === ref.ring && e.index === ref.index,
        );
    return e
      ? [{ kind: "boundary" as const, ring: e.ring, index: e.index, id: e.id }]
      : [];
  });
  out.points = out.points.flatMap((ref) => {
    const v = ref.id
      ? s.topology?.vertices.find((v) => v.id === ref.id)
      : s.topology?.vertices.find(
          (v) => v.ring === ref.ring && v.index === ref.index,
        );
    return v ? [{ ring: v.ring, index: v.index, id: v.id }] : [];
  });
  if (out.faceId) {
    const f = faceEntities(s).find((f) => f.id === out.faceId);
    out.face = f?.index ?? null;
  }
  return out;
}

export function hydrateProject(p: Project): Project {
  initProject(p);
  p.parameters = parameterValues(p.parameters || []);
  for (const parameter of p.parameters)
    if (parameter.binding?.extrusionId) {
      const s = p.sheets.find((s) => s.id === parameter.binding!.sheetId),
        f = s?.cad?.features.find(
          (f) => f.id === parameter.binding!.extrusionId,
        );
      if (f?.kind !== "extrude") throw Error("拉伸尺寸引用已失效");
      f.length = parameter.value;
    }
  // Persisted local edits are caches of their drivers, not a second source of
  // truth. Re-evaluate formulas before replaying independent edge dimensions.
  for (const s of p.sheets)
    for (const d of s.cad?.localDimensions || []) {
      const parameter = p.parameters.find(
        (parameter) => parameter.id === d.parameterId,
      );
      const binding = parameter?.binding;
      if (
        !d.frozen &&
        binding?.sheetId === s.id &&
        binding.mode === "local" &&
        !binding.extrusionId &&
        binding.edgeId === d.edgeId &&
        d.stage === (binding.stage || s.cad!.features.at(-1)?.id || "base")
      )
        d.length = parameter!.value;
    }
  p.sheets = p.sheets.map((s) => replaySheet(s));
  p.sheets.forEach(validateSheet);
  applyPlacementConstraints(p);
  applySpatialConstraints(p);
  return p;
}

export function edgeLabel(s: Sheet, id: string) {
  return s.cad?.labels?.[id] || id.slice(0, 8);
}
