import type { AiTask, AiPath } from "./illustrator";
import { recognizeAi, validateAiTask } from "./illustrator";
import type { PathNode, V2 } from "./model";
import { flattenPath, pathData } from "./path";
import { createSheet } from "./model";
import { validateSheet } from "./editor";
import { area, contains, nearestEdge } from "./geometry";
import pc from "polygon-clipping";
export type ManualRole =
  "unknown" | "cut" | "fold" | "hole" | "slit" | "ignore";
export interface EditNode extends PathNode {
  id: string;
}
export interface EditSegment {
  id: string;
  pathId: string;
  layer: string;
  a: string;
  b: string;
  role: ManualRole;
  assignment?: "manual" | "geometry" | "metadata";
  reason?: string;
  sourceIds?: string[];
}
export interface EditState {
  nodes: Record<string, EditNode>;
  segments: EditSegment[];
}
export interface ManualDraft {
  format: "boxvisual-dieline";
  version: 1;
  original: AiTask;
  state: EditState;
  history: EditState[];
  future: EditState[];
  repairTolerance?: number;
  autoRepair?: boolean;
}
export interface Issue {
  message: string;
  ids: string[];
}
export const roleNames: Record<ManualRole, string> = {
  unknown: "待指定",
  cut: "切线",
  fold: "折线",
  hole: "挖孔",
  slit: "开缝",
  ignore: "忽略",
};
export const roleColors: Record<ManualRole, string> = {
  unknown: "#d64b55",
  cut: "#48576a",
  fold: "#e38a12",
  hole: "#a043bb",
  slit: "#147c87",
  ignore: "#b6bdc7",
};
export function initialState(task: AiTask): EditState {
  validateAiTask(task);
  const nodes: EditState["nodes"] = {},
    segments: EditSegment[] = [];
  for (const p of task.paths) {
    p.nodes.forEach((n, i) => {
      const id = `${p.id}@${i}`;
      nodes[id] = { ...structuredClone(n), id };
    });
    p.nodes.slice(0, p.closed ? undefined : -1).forEach((_, i) =>
      segments.push({
        id: `${p.id}#${i}`,
        pathId: p.id,
        layer: p.layer || "未分层",
        a: `${p.id}@${i}`,
        b: `${p.id}@${(i + 1) % p.nodes.length}`,
        role: "unknown",
      }),
    );
  }
  return { nodes, segments };
}
export function loadDraft(value: unknown): ManualDraft {
  const v = value as ManualDraft;
  if (v?.format !== "boxvisual-dieline" || v.version !== 1)
    throw Error("不支持的刀模草稿版本");
  validateAiTask(v.original);
  if (
    v.repairTolerance !== undefined &&
    (!Number.isFinite(v.repairTolerance) ||
      v.repairTolerance < 0.000001 ||
      v.repairTolerance > 0.05)
  )
    throw Error("草稿修复容差无效");
  if (v.autoRepair !== undefined && typeof v.autoRepair !== "boolean")
    throw Error("草稿修复选项无效");
  const check = (s: EditState) => {
    if (
      !s ||
      !s.nodes ||
      !Array.isArray(s.segments) ||
      s.segments.length > 20000
    )
      throw Error("草稿几何无效");
    const ids = new Set<string>();
    for (const [id, n] of Object.entries(s.nodes)) {
      if (n.id !== id || !Array.isArray(n.point) || n.point.length !== 2)
        throw Error("节点编号或坐标无效");
      for (const p of [n.point, n.in, n.out].filter(Boolean) as V2[])
        if (
          p.length !== 2 ||
          p.some((x) => !Number.isFinite(x) || Math.abs(x) > 1e6)
        )
          throw Error("节点坐标无效");
    }
    for (const e of s.segments) {
      if (
        ids.has(e.id) ||
        !Object.hasOwn(s.nodes, e.a) ||
        !Object.hasOwn(s.nodes, e.b) ||
        !Object.hasOwn(roleNames, e.role) ||
        typeof e.pathId !== "string" ||
        typeof e.layer !== "string"
      )
        throw Error("草稿线段无效");
      ids.add(e.id);
    }
  };
  check(v.state);
  if (
    !Array.isArray(v.history) ||
    !Array.isArray(v.future) ||
    v.history.length > 100 ||
    v.future.length > 100
  )
    throw Error("草稿历史无效");
  v.history.forEach(check);
  v.future.forEach(check);
  return structuredClone(v);
}
export const segmentNodes = (s: EditState, e: EditSegment): PathNode[] => [
  { point: s.nodes[e.a].point, out: s.nodes[e.a].out },
  { point: s.nodes[e.b].point, in: s.nodes[e.b].in },
];
export const segmentData = (s: EditState, e: EditSegment) =>
  pathData(segmentNodes(s, e), false);
export const segmentPoints = (s: EditState, e: EditSegment) =>
  flattenPath(segmentNodes(s, e), 0.005, false);
export function moveNode(s: EditState, id: string, p: V2) {
  const n = s.nodes[id],
    d: V2 = [p[0] - n.point[0], p[1] - n.point[1]];
  n.point = p;
  for (const k of ["in", "out"] as const)
    if (n[k]) n[k] = [n[k]![0] + d[0], n[k]![1] + d[1]];
}
const mix = (a: V2, b: V2, t: number): V2 => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
];
export function curvePoint(s: EditState, e: EditSegment, t: number): V2 {
  const a = s.nodes[e.a],
    b = s.nodes[e.b],
    u = 1 - t,
    p = a.out || a.point,
    q = b.in || b.point;
  return [0, 1].map(
    (k) =>
      u * u * u * a.point[k] +
      3 * u * u * t * p[k] +
      3 * u * t * t * q[k] +
      t * t * t * b.point[k],
  ) as V2;
}
export function nearestParameter(s: EditState, e: EditSegment, p: V2) {
  let best = 0,
    d = Infinity;
  for (let i = 0; i <= 100; i++) {
    const t = i / 100,
      q = curvePoint(s, e, t),
      v = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (v < d) {
      d = v;
      best = t;
    }
  }
  let lo = Math.max(0, best - 0.01),
    hi = Math.min(1, best + 0.01);
  for (let i = 0; i < 60; i++) {
    const a = lo + (hi - lo) / 3,
      b = hi - (hi - lo) / 3;
    const distance = (t: number) => {
      const q = curvePoint(s, e, t);
      return Math.hypot(q[0] - p[0], q[1] - p[1]);
    };
    if (distance(a) < distance(b)) hi = b;
    else lo = a;
  }
  return (lo + hi) / 2;
}
export function splitSegment(s: EditState, id: string, t: number) {
  if (t < 1e-5 || t > 1 - 1e-5) throw Error("请在线段内部剪断");
  const e = s.segments.find((x) => x.id === id)!;
  const a = s.nodes[e.a],
    b = s.nodes[e.b],
    p = mix(a.point, a.out || a.point, t),
    q = mix(a.out || a.point, b.in || b.point, t),
    r = mix(b.in || b.point, b.point, t),
    u = mix(p, q, t),
    v = mix(q, r, t);
  const nid = crypto.randomUUID();
  s.nodes[nid] = { id: nid, point: mix(u, v, t), in: u, out: v };
  a.out = p;
  b.in = r;
  const index = s.segments.indexOf(e);
  s.segments.splice(
    index,
    1,
    { ...e, id: id + "/a", b: nid },
    { ...e, id: id + "/b", a: nid },
  );
}
export function addLine(
  s: EditState,
  a: V2,
  b: V2,
  aId?: string,
  bId?: string,
) {
  if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6)
    throw Error("补线长度不能为零");
  const id = crypto.randomUUID(),
    na = aId || id + "@0",
    nb = bId || id + "@1";
  if (!aId) s.nodes[na] = { id: na, point: a };
  if (!bId) s.nodes[nb] = { id: nb, point: b };
  s.segments.push({
    id,
    pathId: id,
    layer: "修复线",
    a: na,
    b: nb,
    role: "unknown",
  });
  return id;
}
export function lightIssues(s: EditState): Issue[] {
  const issues: Issue[] = [];
  for (const e of s.segments) {
    if (e.role === "unknown" || e.role === "ignore") continue;
    const pts = segmentPoints(s, e);
    if (
      pts.length < 2 ||
      pts.every((p) => Math.hypot(p[0] - pts[0][0], p[1] - pts[0][1]) < 1e-6)
    )
      issues.push({ message: "零长度线段", ids: [e.id] });
    if (e.role === "fold" && pts.length > 2)
      issues.push({ message: "曲线折叠暂不支持，请改为直线折线", ids: [e.id] });
  }
  return issues;
}
export function traceRings(
  s: EditState,
  role: "cut" | "hole",
): { rings: V2[][]; issues: Issue[] } {
  const edges = s.segments.filter((e) => e.role === role),
    issues: Issue[] = [],
    rings: V2[][] = [],
    verts: V2[] = [],
    ends = new Map<string, [number, number]>(),
    adj = new Map<number, EditSegment[]>();
  const vertex = (p: V2) => {
    let i = verts.findIndex((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-6);
    if (i < 0) {
      i = verts.length;
      verts.push(p);
    }
    return i;
  };
  for (const e of edges) {
    const a = vertex(s.nodes[e.a].point),
      b = vertex(s.nodes[e.b].point);
    ends.set(e.id, [a, b]);
    for (const n of [a, b]) adj.set(n, [...(adj.get(n) || []), e]);
  }
  for (const es of adj.values())
    if (es.length !== 2)
      issues.push({
        message:
          es.length === 1
            ? `${roleNames[role]}端点未连接（轮廓未闭合），请修复微小间隙；内部开放线请设为开缝`
            : `${roleNames[role]}接点有 ${es.length} 条分支，请检查重叠线或用途分类`,
        ids: es.map((e) => e.id),
      });
  if (issues.length) return { rings, issues };
  const used = new Set<string>();
  for (const first of edges) {
    if (used.has(first.id)) continue;
    let e = first,
      at = ends.get(e.id)![0],
      start = at;
    const ring: V2[] = [],
      ids: string[] = [];
    do {
      used.add(e.id);
      ids.push(e.id);
      const [a, b] = ends.get(e.id)!,
        pts = segmentPoints(s, e);
      if (at !== a) pts.reverse();
      ring.push(...pts.slice(0, -1));
      at = at === a ? b : a;
      const next = adj.get(at)!.find((x) => !used.has(x.id));
      if (!next) break;
      e = next;
    } while (true);
    if (at !== start) {
      issues.push({ message: "轮廓未闭合", ids });
      continue;
    }
    try {
      validateSheet({ ...createSheet(), polygon: [ring] });
      if (Math.abs(area(ring)) < 1e-6) throw Error();
      rings.push(ring);
    } catch {
      issues.push({ message: `${roleNames[role]}轮廓自交或退化`, ids });
    }
  }
  return { rings, issues };
}
/** Extract material from a branched cut network; open interior cuts carry no area. */
function cutContours(task: AiTask, state: EditState) {
  const strict = traceRings(state, "cut");
  if (
    !strict.issues.length ||
    strict.issues.some((i) => /自交|退化/.test(i.message))
  )
    return { ...strict, internalIds: new Set<string>() };
  const edges = state.segments.filter((e) => e.role === "cut");
  const paths = edges.map((e, i) => ({
    id: "boundary-source-" + i,
    closed: false,
    nodes: structuredClone(segmentNodes(state, e)),
  }));
  const roles: NonNullable<AiTask["segmentRoles"]> = {};
  paths.forEach((p) => (roles[p.id + "#0"] = "cut"));
  const detected = recognizeAi(
    { ...task, paths, segmentRoles: roles },
    0.001,
    {},
    true,
  );
  if (!detected.sheets.length)
    return { ...strict, internalIds: new Set<string>() };
  if (detected.sheets.some((s) => s.polygon.length > 1))
    return {
      rings: [],
      issues: [
        {
          message: "嵌套切线形成内部闭合环，请明确指定为挖孔或独立纸样",
          ids: edges.map((e) => e.id),
        },
      ],
      internalIds: new Set<string>(),
    };
  const polygons = detected.sheets.map((s) => s.polygon),
    rings = polygons.map((p) => p[0]);
  const issues: Issue[] = [],
    internalIds = new Set<string>();
  const boundary = (p: V2) =>
    polygons.some((poly) =>
      poly.some((r) => nearestEdge(p, r).distance < 1e-5),
    );
  const covered = (p: V2) =>
    boundary(p) || polygons.some((poly) => contains(p, poly));
  for (const e of edges) {
    const pts = segmentPoints(state, e);
    let outside = false,
      internal = false;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1],
        b = pts[i],
        dx = b[0] - a[0],
        dy = b[1] - a[1],
        ts = [0, 1];
      // Probe every interval formed by boundary crossings, including concave exits.
      for (const poly of polygons)
        for (const ring of poly)
          for (let j = 0; j < ring.length; j++) {
            const c = ring[j],
              d = ring[(j + 1) % ring.length],
              ex = d[0] - c[0],
              ey = d[1] - c[1],
              den = dx * ey - dy * ex;
            if (Math.abs(den) < 1e-12) continue;
            const t = ((c[0] - a[0]) * ey - (c[1] - a[1]) * ex) / den,
              u = ((c[0] - a[0]) * dy - (c[1] - a[1]) * dx) / den;
            if (t > 0 && t < 1 && u >= -1e-8 && u <= 1 + 1e-8) ts.push(t);
          }
      ts.sort((x, y) => x - y);
      for (let j = 1; j < ts.length; j++)
        if (ts[j] - ts[j - 1] > 1e-10) {
          const t = (ts[j] + ts[j - 1]) / 2,
            p: V2 = [a[0] + dx * t, a[1] + dy * t];
          if (!covered(p)) outside = true;
          else if (!boundary(p)) internal = true;
        }
    }
    if (outside)
      issues.push({
        message: "切线含有材料外的悬空部分，请修剪、忽略该部分或补齐真实外轮廓",
        ids: [e.id],
      });
    else if (internal) internalIds.add(e.id);
  }
  return { rings, issues, internalIds };
}
export function generateManual(task: AiTask, state: EditState) {
  const issues = lightIssues(state),
    unknown = state.segments.filter((e) => e.role === "unknown");
  if (unknown.length)
    issues.push({
      message: `还有 ${unknown.length} 条线待指定`,
      ids: unknown.map((e) => e.id),
    });
  const cuts = cutContours(task, state),
    holes = traceRings(state, "hole");
  issues.push(...cuts.issues, ...holes.issues);
  if (!cuts.rings.length)
    issues.push({
      message: "缺少闭合切线外轮廓",
      ids: state.segments.filter((e) => e.role === "cut").map((e) => e.id),
    });
  let material: pc.MultiPolygon = [];
  for (const ring of cuts.rings) material = pc.union(material, [ring]);
  for (let i = 0; i < cuts.rings.length; i++)
    for (let j = i + 1; j < cuts.rings.length; j++) {
      const a = cuts.rings[i],
        b = cuts.rings[j];
      if (contains(a[0], [b]) || contains(b[0], [a]))
        issues.push({
          message: "嵌套切线用途不明确，请将内部轮廓指定为挖孔或拆分纸样",
          ids: state.segments.filter((e) => e.role === "cut").map((e) => e.id),
        });
    }
  const holeIds = state.segments
    .filter((e) => e.role === "hole")
    .map((e) => e.id);
  for (let i = 0; i < holes.rings.length; i++) {
    const h = holes.rings[i];
    if (
      pc.difference([h], material).length ||
      h.some((p) => !material.some((poly) => contains(p, poly as V2[][])))
    )
      issues.push({ message: "挖孔必须完全位于材料内部", ids: holeIds });
    for (let j = 0; j < i; j++)
      if (pc.intersection([h], [holes.rings[j]]).length)
        issues.push({ message: "孔不能重叠或嵌套，请拆分处理", ids: holeIds });
  }
  for (const h of holes.rings) material = pc.difference(material, [h]);
  const boundary = (p: V2) =>
    material.some((poly) =>
      poly.some((r) =>
        r.some((a, i) => {
          const b = r[(i + 1) % r.length],
            dx = b[0] - a[0],
            dy = b[1] - a[1],
            ll = dx * dx + dy * dy;
          if (ll < 1e-12) return false;
          const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / ll;
          return (
            t >= 0 &&
            t <= 1 &&
            Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy) < 1e-6
          );
        }),
      ),
    );
  for (const e of state.segments.filter((e) => e.role === "fold"))
    if ([...segmentPoints(state, e), curvePoint(state, e, 0.5)].every(boundary))
      issues.push({
        message: "折线位于材料边界，无法连接两侧纸面",
        ids: [e.id],
      });
  if (issues.length) return { issues, result: null };
  const paths: AiPath[] = [],
    roles: NonNullable<AiTask["segmentRoles"]> = {};
  let n = 0;
  for (const poly of material)
    for (const r of poly) {
      const id = "boundary" + n++;
      const points = r.slice(0, -1) as V2[];
      paths.push({
        id,
        closed: true,
        nodes: points.map((point) => ({ point })),
      });
      points.forEach((_, i) => (roles[id + "#" + i] = "cut"));
    }
  for (const e of state.segments.filter(
    (e) => e.role === "fold" || e.role === "slit" || cuts.internalIds.has(e.id),
  )) {
    paths.push({
      id: e.id,
      closed: false,
      nodes: structuredClone(segmentNodes(state, e)),
    });
    roles[e.id + "#0"] = e.role === "fold" ? "fold" : "slit";
  }
  const result = recognizeAi(
    { ...task, paths, segmentRoles: roles },
    0.001,
    {},
    true,
    true,
  );
  if (cuts.internalIds.size)
    result.warnings.push(
      "已保留 " +
        cuts.internalIds.size +
        " 条内部切线，允许开放切口，不要求闭合。",
    );
  result.errors = result.errors.map((message) => {
    if (!message.includes("悬空")) return message;
    for (const sheet of result.sheets)
      for (const crease of sheet.creases) {
        if (!message.includes(crease.id)) continue;
        const dx = crease.b[0] - crease.a[0],
          dy = crease.b[1] - crease.a[1],
          len = Math.hypot(dx, dy);
        if (!len) continue;
        const spans = (sheet.cuts || [])
          .filter((c) =>
            [c.a, c.b].every(
              (p) =>
                Math.abs(
                  (p[0] - crease.a[0]) * dy - (p[1] - crease.a[1]) * dx,
                ) /
                  len <
                1e-4,
            ),
          )
          .map((c) =>
            [c.a, c.b]
              .map(
                (p) =>
                  ((p[0] - crease.a[0]) * dx + (p[1] - crease.a[1]) * dy) / len,
              )
              .sort((a, b) => a - b),
          )
          .sort((a, b) => a[0] - b[0]);
        let end = 0;
        for (const [a, b] of spans) {
          if (a > end + 1e-4) break;
          end = Math.max(end, b);
        }
        if (end >= len - 1e-4)
          return (
            "折线 " +
            crease.id +
            " 被切线完全切断，不能作为折叠连接；请保留连接段或将切开部分作为独立纸片。"
          );
      }
    return message;
  });
  for (const message of result.errors) {
    const ids = state.segments
      .filter((e) => message.includes(e.id))
      .map((e) => e.id);
    issues.push({ message, ids });
  }
  for (const sheet of result.sheets)
    if (sheet.imported)
      sheet.imported.source = {
        ...task,
        manualDraft: {
          format: "boxvisual-dieline",
          version: 1,
          original: task,
          state,
          history: [],
          future: [],
        },
      } as AiTask;
  return { issues, result };
}
/** Orient an endpoint's chain without changing any cubic geometry. */
function orientAt(s: EditState, id: string, start: boolean) {
  const original = structuredClone(s),
    seen = new Set<string>();
  let at = id;
  while (true) {
    const e = original.segments.find(
      (e) => !seen.has(e.id) && (e.a === at || e.b === at),
    );
    if (!e) break;
    seen.add(e.id);
    const forward = e.a === at,
      next = forward ? e.b : e.a;
    const target = s.segments.find((x) => x.id === e.id)!;
    const from = start ? at : next,
      to = start ? next : at;
    target.a = from;
    target.b = to;
    const reversed = target.a !== e.a;
    s.nodes[from].out = structuredClone(
      reversed ? original.nodes[e.b].in : original.nodes[e.a].out,
    );
    s.nodes[to].in = structuredClone(
      reversed ? original.nodes[e.a].out : original.nodes[e.b].in,
    );
    at = next;
  }
}
export function joinEndpoints(
  s: EditState,
  a: string,
  b: string,
  merge = false,
) {
  const degree = (id: string) =>
    s.segments.filter((e) => e.a === id || e.b === id).length;
  if (a === b || degree(a) !== 1 || degree(b) !== 1)
    throw Error("请选择两个不同的开放端点");
  orientAt(s, a, false);
  const bEdge = s.segments.find((e) => e.a === b || e.b === b)!;
  if (bEdge.a !== b) orientAt(s, b, true);
  // Both endpoints must now have compatible incoming/outgoing orientation.
  if (s.segments.some((e) => e.a === a) || s.segments.some((e) => e.b === b))
    throw Error("端点连接方向冲突，请先拆分路径");
  const paths = new Set(
    s.segments
      .filter((e) => e.a === a || e.b === a || e.a === b || e.b === b)
      .map((e) => e.pathId),
  );
  const path = [...paths][0];
  if (merge) {
    moveNode(s, b, [...s.nodes[a].point]);
    s.nodes[a].out = s.nodes[b].out;
    for (const e of s.segments) if (e.a === b) e.a = a;
    delete s.nodes[b];
  } else {
    delete s.nodes[a].out;
    delete s.nodes[b].in;
    const id = addLine(s, s.nodes[a].point, s.nodes[b].point, a, b);
    s.segments.find((e) => e.id === id)!.pathId = path;
  }
  for (const e of s.segments) if (paths.has(e.pathId)) e.pathId = path;
}
