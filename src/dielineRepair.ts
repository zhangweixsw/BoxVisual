import { type AiTask, recognizeAi } from "./illustrator";
import { nearestEdge, contains, compilePanels } from "./geometry";
import { pathBounds } from "./path";
import type { V2 } from "./model";
import {
  type EditState,
  type EditSegment,
  type ManualRole,
  moveNode,
  segmentNodes,
  segmentPoints,
  splitSegment,
  nearestParameter,
  curvePoint,
} from "./manualDieline";
const distance = (a: V2, b: V2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export interface RepairSummary {
  aligned: number;
  junctions: number;
  merged: number;
  maxMove: number;
}
export const repairText = (r: RepairSummary) =>
  `对齐 ${r.aligned} 个端点 · 连接 ${r.junctions} 处接点 · 合并 ${r.merged} 条共线段 · 最大移动 ${r.maxMove.toFixed(6)} mm`;
export function isStraight(s: EditState, e: EditSegment) {
  const a = s.nodes[e.a],
    b = s.nodes[e.b],
    dx = b.point[0] - a.point[0],
    dy = b.point[1] - a.point[1],
    ll = dx * dx + dy * dy;
  if (ll < 1e-16) return false;
  return [a.out || a.point, b.in || b.point].every((p) => {
    const t = ((p[0] - a.point[0]) * dx + (p[1] - a.point[1]) * dy) / ll;
    return (
      t >= -1e-9 &&
      t <= 1 + 1e-9 &&
      Math.abs((p[0] - a.point[0]) * dy - (p[1] - a.point[1]) * dx) /
        Math.sqrt(ll) <
        1e-8
    );
  });
}
/** Deterministic, explicit geometry repair. Never reclassifies a segment. */
export function repairDieline(
  input: EditState,
  tolerance = 0.001,
  lockedLayers: string[] = [],
) {
  if (!Number.isFinite(tolerance) || tolerance < 0.000001 || tolerance > 0.05)
    throw Error("修复容差需为 0.000001～0.05 mm");
  const state = structuredClone(input),
    summary: RepairSummary = {
      aligned: 0,
      junctions: 0,
      merged: 0,
      maxMove: 0,
    },
    locked = new Set(lockedLayers);
  const active = () =>
    state.segments.filter((e) => e.role !== "ignore" && !locked.has(e.layer));
  const protectedIds = new Set(
    state.segments
      .filter((e) => locked.has(e.layer) || e.role === "ignore")
      .flatMap((e) => [e.a, e.b]),
  );
  const ids = [...new Set(active().flatMap((e) => [e.a, e.b]))];
  // A grid anchors clusters to an existing point; no transitive drift or averaging.
  const grid = new Map<string, string[]>(),
    cell = (p: V2) => p.map((v) => Math.floor(v / tolerance));
  const insert = (id: string) => {
    const [x, y] = cell(state.nodes[id].point),
      key = x + "," + y;
    grid.set(key, [...(grid.get(key) || []), id]);
  };
  for (const id of protectedIds) insert(id);
  const movedIds = new Set<string>();
  const shifted = (id: string, p: V2) => {
    if (
      input.nodes[id] &&
      distance(input.nodes[id].point, p) > tolerance + 1e-10
    )
      return false;
    const d = distance(state.nodes[id].point, p);
    if (d <= 1e-10) return true;
    moveNode(state, id, [...p]);
    movedIds.add(id);
    summary.aligned = movedIds.size;
    summary.maxMove = Math.max(
      ...[...movedIds].map((key) =>
        distance(input.nodes[key].point, state.nodes[key].point),
      ),
    );
    return true;
  };
  for (const id of ids) {
    if (protectedIds.has(id)) continue;
    const n = state.nodes[id],
      [x, y] = cell(n.point);
    let best: string | undefined,
      bestD = tolerance;
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const other of grid.get(x + dx + "," + (y + dy)) || []) {
          const d = distance(n.point, state.nodes[other].point);
          if (
            d <= bestD &&
            !state.segments.some(
              (e) =>
                (e.a === id &&
                  distance(state.nodes[e.b].point, state.nodes[other].point) <
                    1e-8) ||
                (e.b === id &&
                  distance(state.nodes[e.a].point, state.nodes[other].point) <
                    1e-8),
            )
          ) {
            best = other;
            bestD = d;
          }
        }
    if (best) shifted(id, state.nodes[best].point);
    else insert(id);
  }
  // Resolve T junctions on actual primitives. A split retains exact cubic shape.
  const entries = active().map((e) => ({
    e,
    b: pathBounds(segmentNodes(state, e)),
  }));
  for (const id of ids) {
    if (protectedIds.has(id)) continue;
    const p = state.nodes[id].point;
    let hit: { id: string; t: number; q: V2; d: number } | null = null;
    for (const { e, b } of entries) {
      if (
        e.a === id ||
        e.b === id ||
        p[0] < b.x - tolerance ||
        p[0] > b.x + b.w + tolerance ||
        p[1] < b.y - tolerance ||
        p[1] > b.y + b.h + tolerance
      )
        continue;
      if (
        distance(p, state.nodes[e.a].point) <= tolerance ||
        distance(p, state.nodes[e.b].point) <= tolerance
      )
        continue;
      const candidates = state.segments.filter(
        (x) => x.id === e.id || x.id.startsWith(e.id + "/"),
      );
      for (const target of candidates) {
        const a = state.nodes[target.a].point,
          z = state.nodes[target.b].point;
        let t: number, q: V2;
        if (isStraight(state, target)) {
          const dx = z[0] - a[0],
            dy = z[1] - a[1],
            ll = dx * dx + dy * dy;
          const u = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / ll;
          if (u <= 1e-7 || u >= 1 - 1e-7) continue;
          q = [a[0] + u * dx, a[1] + u * dy];
          t = nearestParameter(state, target, q);
        } else {
          t = nearestParameter(state, target, p);
          q = curvePoint(state, target, t);
        }
        const d = distance(p, q);
        if (t > 1e-5 && t < 1 - 1e-5 && d <= tolerance && (!hit || d < hit.d))
          hit = { id: target.id, t, q, d };
      }
    }
    if (hit && shifted(id, hit.q)) {
      splitSegment(state, hit.id, hit.t);
      summary.junctions++;
    }
  }
  // After junction splitting, identical overlap pieces can be deduplicated.
  const pieces = active();
  const removed = new Set<string>();
  for (let i = 0; i < pieces.length; i++) {
    const a = pieces[i];
    if (removed.has(a.id) || !isStraight(state, a)) continue;
    for (let j = i + 1; j < pieces.length; j++) {
      const b = pieces[j];
      if (
        removed.has(b.id) ||
        a.role !== b.role ||
        a.layer !== b.layer ||
        !isStraight(state, b)
      )
        continue;
      const A = state.nodes[a.a].point,
        B = state.nodes[a.b].point,
        C = state.nodes[b.a].point,
        D = state.nodes[b.b].point;
      if (
        (distance(A, C) < 1e-7 && distance(B, D) < 1e-7) ||
        (distance(A, D) < 1e-7 && distance(B, C) < 1e-7)
      ) {
        a.sourceIds = [
          ...new Set([...(a.sourceIds || [a.id]), ...(b.sourceIds || [b.id])]),
        ];
        if (b.assignment === "manual") a.assignment = "manual";
        removed.add(b.id);
        summary.merged++;
      }
    }
  }
  state.segments = state.segments.filter((e) => !removed.has(e.id));
  // Merge only a degree-two, straight continuation with the same purpose/layer.
  let changed = true;
  while (changed) {
    changed = false;
    const es = active(),
      vertices = new Map<string, { p: V2; edges: EditSegment[] }>();
    for (const e of es)
      for (const id of [e.a, e.b]) {
        const p = state.nodes[id].point,
          key = p.map((v) => v.toFixed(7)).join(",");
        const v = vertices.get(key) || { p, edges: [] };
        v.edges.push(e);
        vertices.set(key, v);
      }
    for (const { p, edges } of vertices.values()) {
      if (edges.length !== 2) continue;
      const [a, b] = edges;
      if (
        a.id === b.id ||
        a.role !== b.role ||
        a.layer !== b.layer ||
        !isStraight(state, a) ||
        !isStraight(state, b)
      )
        continue;
      // Any ignored or locked geometry at this joint protects its topology too.
      if (
        state.segments.some(
          (e) =>
            !es.includes(e) &&
            (distance(state.nodes[e.a].point, p) < 1e-7 ||
              distance(state.nodes[e.b].point, p) < 1e-7),
        )
      )
        continue;
      const aid = distance(state.nodes[a.a].point, p) < 1e-7 ? a.b : a.a,
        bid = distance(state.nodes[b.a].point, p) < 1e-7 ? b.b : b.a,
        A = state.nodes[aid].point,
        B = state.nodes[bid].point;
      const u: V2 = [A[0] - p[0], A[1] - p[1]],
        v: V2 = [B[0] - p[0], B[1] - p[1]],
        la = Math.hypot(...u),
        lb = Math.hypot(...v);
      if (
        la < 1e-8 ||
        lb < 1e-8 ||
        u[0] * v[0] + u[1] * v[1] >= 0 ||
        Math.abs(u[0] * v[1] - u[1] * v[0]) / distance(A, B) > tolerance ||
        Math.abs(u[0] * v[1] - u[1] * v[0]) / (la * lb) > 1e-5
      )
        continue;
      const prefix = crypto.randomUUID(),
        na = prefix + "@0",
        nb = prefix + "@1";
      state.nodes[na] = { id: na, point: [...A] };
      state.nodes[nb] = { id: nb, point: [...B] };
      const sourceIds = [
        ...new Set([...(a.sourceIds || [a.id]), ...(b.sourceIds || [b.id])]),
      ];
      Object.assign(a, {
        a: na,
        b: nb,
        sourceIds,
        assignment:
          a.assignment === "manual" || b.assignment === "manual"
            ? "manual"
            : a.assignment,
        reason: "同用途连续共线段已合并",
      });
      state.segments = state.segments.filter((e) => e.id !== b.id);
      summary.merged++;
      changed = true;
      break;
    }
  }
  return { state, summary };
}
export function recognizeDieline(
  task: AiTask,
  input: EditState,
  lockedLayers: string[] = [],
) {
  const state = structuredClone(input),
    locked = new Set(lockedLayers),
    paths: AiTask["paths"] = [],
    roles: NonNullable<AiTask["segmentRoles"]> = {},
    mapping = new Map<string, EditSegment>();
  if (state.segments.length > 5000)
    throw Error("自动识别最多支持 5000 条原始线段，请分批读取");
  for (const e of state.segments)
    if (
      !locked.has(e.layer) &&
      (e.assignment === "geometry" || e.assignment === "metadata")
    ) {
      e.role = "unknown";
      e.assignment = undefined;
    }
  for (const [i, e] of state.segments.entries()) {
    const id = "r" + i;
    mapping.set(id, e);
    const keep =
      locked.has(e.layer) ||
      e.assignment === "manual" ||
      (!e.assignment && e.role !== "unknown");
    const named = keep ? undefined : namedRole(task, e);
    if (named) {
      e.role = named;
      e.assignment = "metadata";
      e.reason = "根据明确的图层或路径名称预分类";
    }
    paths.push({
      id,
      closed: false,
      nodes: structuredClone(segmentNodes(state, e)),
    });
    roles[id + "#0"] =
      e.role === "unknown" ? "auto" : e.role === "hole" ? "cut" : e.role;
  }
  const inferred = recognizeAi(
    { ...task, paths, segmentRoles: roles },
    0.001,
    {},
    true,
  );
  const validFolds = inferred.sheets.flatMap((sheet) => {
    try {
      const ids = new Set(
        compilePanels(sheet).graph.flatMap((edges) =>
          edges.map((edge) => edge.c.id),
        ),
      );
      return sheet.creases.filter((c) => ids.has(c.id));
    } catch {
      return [];
    }
  });
  const supportedFold = (a: V2, b: V2) => {
    const mid: V2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    return validFolds.some(
      (c) =>
        nearestEdge(a, [c.a, c.b]).distance < 1e-4 &&
        nearestEdge(b, [c.a, c.b]).distance < 1e-4 &&
        nearestEdge(mid, [c.a, c.b]).distance < 1e-4,
    );
  };
  let classified = 0;
  for (const [id, e] of mapping) {
    if (
      locked.has(e.layer) ||
      e.assignment === "manual" ||
      (!e.assignment && e.role !== "unknown")
    )
      continue;
    if (e.assignment === "metadata") {
      classified++;
      continue;
    }
    const lines = inferred.lines.filter((l) => l.segmentId === id + "#0");
    const kinds = new Set<ManualRole>();
    for (const l of lines) {
      if (l.resolved === "fold" && !l.curved && supportedFold(l.a, l.b))
        kinds.add("fold");
      else if (l.resolved === "cut" && l.onBoundary) {
        const mid: V2 = [(l.a[0] + l.b[0]) / 2, (l.a[1] + l.b[1]) / 2];
        const hole = inferred.sheets.some((s) =>
          s.polygon.slice(1).some((r) => nearestEdge(mid, r).distance < 1e-4),
        );
        kinds.add(hole ? "hole" : "cut");
      } else kinds.add("unknown");
    }
    const kind = kinds.size === 1 ? [...kinds][0] : "unknown";
    e.role = kind;
    e.assignment = kind === "unknown" ? undefined : "geometry";
    e.reason =
      kind === "fold"
        ? "几何网络中分隔两侧纸面的直线"
        : kind === "cut"
          ? "闭合材料外边界"
          : kind === "hole"
            ? "闭合内部轮廓，预判为孔，请核对"
            : "几何关系不足或同一线段用途冲突，请手动指定";
    if (kind !== "unknown") classified++;
  }
  return {
    state,
    classified,
    unknown: state.segments.filter((e) => e.role === "unknown").length,
  };
}

export const namedRole = (
  task: AiTask,
  e: EditSegment,
): ManualRole | undefined => {
  const source = task.paths.find((p) => p.id === e.pathId),
    text = (e.layer + " " + (source?.name || "")).toLowerCase();
  const match = (pattern: RegExp) => pattern.test(text);
  if (match(/挖孔|开孔|孔洞|(?:^|[\s_\-/])(?:hole|window)(?:$|[\s_\-/])/))
    return "hole";
  if (match(/折线|折痕|压痕|(?:^|[\s_\-/])(?:fold|crease|score)(?:$|[\s_\-/])/))
    return "fold";
  if (match(/开缝|切口|(?:^|[\s_\-/])slit(?:$|[\s_\-/])/)) return "slit";
  if (
    match(
      /切线|刀线|外轮廓|(?:^|[\s_\-/])(?:cut|cutline|dieline)(?:$|[\s_\-/])/,
    )
  )
    return "cut";
  return undefined;
};

export function seedNamedRoles(
  task: AiTask,
  input: EditState,
  lockedLayers: string[] = [],
) {
  const state = structuredClone(input);
  for (const e of state.segments) {
    if (
      lockedLayers.includes(e.layer) ||
      e.assignment === "manual" ||
      (!e.assignment && e.role !== "unknown")
    )
      continue;
    const role = namedRole(task, e);
    if (role) {
      e.role = role;
      e.assignment = "metadata";
      e.reason = "根据明确的图层或路径名称预分类";
    }
  }
  return state;
}
