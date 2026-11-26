import pc from "polygon-clipping";
import {
  createSheet,
  type Sheet,
  type PathNode,
  type V2,
  type Polygon,
  type Project,
  bounds,
} from "./model";
import { flattenPath } from "./path";
import {
  area,
  contains,
  nearestEdge,
  compilePanels,
  sheetCreaseSegments,
  creaseSegments,
} from "./geometry";
import { initCad } from "./cad";
import { validateSheet } from "./editor";
import { netOrigin } from "./netLayout";
export interface AiPath {
  name?: string;
  layer?: string;
  stroke?: string;
  id: string;
  closed: boolean;
  nodes: PathNode[];
}
export interface AiTask {
  protocol: 1;
  id: string;
  document: string;
  ignored: number;
  paths: AiPath[];
  segmentRoles?: Record<string, LineRole>;
  /** Versioned manual editor snapshot; validated separately on load. */
  manualDraft?: unknown;
}
export type LineRole = "auto" | "cut" | "slit" | "fold" | "ignore";
export interface AiLine {
  curved?: boolean;
  onBoundary?: boolean;
  segmentId?: string;
  id: string;
  a: V2;
  b: V2;
  role: LineRole;
  resolved: "cut" | "fold" | "unknown";
}
export interface AiResult {
  sheets: Sheet[];
  lines: AiLine[];
  errors: string[];
  warnings: string[];
  adjustment: number;
}
const dist = (a: V2, b: V2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const near = (a: V2, b: V2) => dist(a, b) < 1e-6;
const sumArea = (ps: pc.MultiPolygon) =>
  ps.reduce(
    (n, p) =>
      n +
      Math.abs(area(p[0] as V2[])) -
      p.slice(1).reduce((v, r) => v + Math.abs(area(r as V2[])), 0),
    0,
  );
export function validateAiTask(t: AiTask) {
  if (
    t.protocol !== 1 ||
    !/^[-\w]{1,100}$/.test(t.id) ||
    typeof t.document !== "string" ||
    !Array.isArray(t.paths) ||
    t.paths.length > 5000
  )
    throw Error("Illustrator 任务格式无效");
  let count = 0;
  const pathIds = new Set<string>(),
    segments = new Set<string>();
  for (const p of t.paths) {
    if (
      typeof p.id !== "string" ||
      !Array.isArray(p.nodes) ||
      p.nodes.length < 2
    )
      throw Error("Illustrator 路径无效");
    if (pathIds.has(p.id) || p.id.length > 100 || typeof p.closed !== "boolean")
      throw Error("路径编号重复或格式无效");
    pathIds.add(p.id);
    p.nodes
      .slice(0, p.closed ? undefined : -1)
      .forEach((_, i) => segments.add(p.id + "#" + i));
    count += p.nodes.length;
    for (const n of p.nodes)
      for (const pt of [n.point, n.in, n.out].filter(Boolean))
        if (
          !Array.isArray(pt) ||
          pt.length !== 2 ||
          pt.some((x) => !Number.isFinite(x) || Math.abs(x) > 1e6)
        )
          throw Error("Illustrator 坐标无效");
  }
  if (
    t.segmentRoles &&
    (typeof t.segmentRoles !== "object" ||
      Array.isArray(t.segmentRoles) ||
      Object.entries(t.segmentRoles).some(
        ([id, role]) =>
          !segments.has(id) ||
          !["auto", "cut", "slit", "fold", "ignore"].includes(role),
      ))
  )
    throw Error("源线段标线数据无效");
  if (count > 20000) throw Error("路径节点超过 20000，请分批发送");
}
export function recognizeAi(
  task: AiTask,
  tolerance = 0.1,
  overrides: Record<string, LineRole> = {},
  preserveCoordinates = false,
  manualOnly = false,
): AiResult {
  validateAiTask(task);
  if (!Number.isFinite(tolerance) || tolerance < 0.001 || tolerance > 1)
    throw Error("识别容差需为 0.001～1 mm");
  const errors: string[] = [],
    warnings: string[] = [],
    lines: AiLine[] = [],
    loops: V2[][] = [],
    open: V2[][] = [];
  let adjustment = 0;
  // Never snap adjacent samples of the same curve to each other. Only original
  // anchors belonging to different paths may be clustered.
  const anchors = task.paths.flatMap((path) =>
    path.nodes.map((n) => ({ path: path.id, p: n.point })),
  );
  const snap = (p: V2, pathId: string): V2 => {
    if (preserveCoordinates) return [...p];
    if (!anchors.some((a) => a.path === pathId && near(a.p, p))) return [...p];
    const peers = anchors.filter(
      (a) => a.path !== pathId && dist(a.p, p) <= tolerance,
    );
    if (!peers.length) return [...p];
    const cluster = [p, ...peers.map((a) => a.p)],
      q: V2 = [
        cluster.reduce((n, a) => n + a[0], 0) / cluster.length,
        cluster.reduce((n, a) => n + a[1], 0) / cluster.length,
      ];
    adjustment = Math.max(adjustment, dist(p, q));
    return q;
  };
  for (const path of task.paths) {
    const curveFlags: boolean[] = [];
    const segmentIds: string[] = [];
    path.nodes.forEach((n, i) => {
      if (!path.closed && i === path.nodes.length - 1) return;
      const b = path.nodes[(i + 1) % path.nodes.length],
        d: V2 = [b.point[0] - n.point[0], b.point[1] - n.point[1]],
        l = Math.hypot(...d);
      const curved =
        l > 1e-8 &&
        [n.out || n.point, b.in || b.point].some(
          (p) =>
            Math.abs((p[0] - n.point[0]) * d[1] - (p[1] - n.point[1]) * d[0]) /
              l >
            1e-5,
        );
      const count = flattenPath([n, b], 0.005, false).length - 1;
      curveFlags.push(...Array<boolean>(count).fill(curved));
      segmentIds.push(...Array<string>(count).fill(`${path.id}#${i}`));
    });
    const pts = flattenPath(path.nodes, 0.005, path.closed).map((p) =>
      snap(p, path.id),
    );
    if (pts.length + lines.length > 5000)
      throw Error("展开后的线段超过 5000，请分批发送");
    const pointRoles = pts
      .slice(0, path.closed ? undefined : -1)
      .map(
        (_, i) =>
          overrides[path.id + ":" + i] ||
          task.segmentRoles?.[segmentIds[i]] ||
          "auto",
      );
    const excluded = pointRoles.every((r) => r === "ignore");
    if (excluded) {
      for (let i = 0; i < pts.length - (path.closed ? 0 : 1); i++)
        lines.push({
          id: `${path.id}:${i}`,
          a: pts[i],
          b: pts[(i + 1) % pts.length],
          role: "ignore",
          segmentId: segmentIds[i],
          curved: curveFlags[i],
          resolved: "cut",
        });
      continue;
    }
    if (path.closed && pts.length >= 3 && !pointRoles.includes("ignore")) {
      loops.push(pts);
      try {
        validateSheet({ ...createSheet(), polygon: [pts] });
      } catch {
        errors.push(`路径 ${path.id} 自交或退化，请修复`);
      }
    } else {
      for (let i = 0; i < pointRoles.length; i++)
        if (pointRoles[i] !== "ignore")
          open.push([pts[i], pts[(i + 1) % pts.length]]);
    }
    for (let i = 0; i < pts.length - (path.closed ? 0 : 1); i++) {
      const a = pts[i],
        b = pts[(i + 1) % pts.length];
      if (dist(a, b) < 1e-6) continue;
      const id = `${path.id}:${i}`,
        role = overrides[id] || task.segmentRoles?.[segmentIds[i]] || "auto";
      lines.push({
        curved: curveFlags[i],
        segmentId: segmentIds[i],
        id,
        a,
        b,
        role,
        resolved: role === "fold" ? "fold" : role === "cut" ? "cut" : "unknown",
      });
    }
  }
  // Trace bounded faces of the open-path network instead of greedily consuming
  // branches. Split at endpoints on edges; retain bridges for later diagnostics.
  const vertices: V2[] = [],
    adjacency: number[][] = [];
  const vertex = (p: V2) => {
    let i = vertices.findIndex((q) => dist(p, q) < 1e-4);
    if (i < 0) {
      i = vertices.length;
      vertices.push(p);
      adjacency.push([]);
    }
    return i;
  };
  const segments = open.flatMap((p) =>
    p.slice(1).map((b, i) => ({ a: p[i], b })),
  );
  for (const e of segments) {
    vertex(e.a);
    vertex(e.b);
  }
  for (const { a, b } of segments) {
    const dx = b[0] - a[0],
      dy = b[1] - a[1],
      length = dist(a, b);
    if (length < 1e-6) continue;
    const hits = vertices
      .map((p, i) => ({
        i,
        t: ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (length * length),
        offset: Math.abs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / length,
      }))
      .filter((h) => h.t >= -1e-7 && h.t <= 1 + 1e-7 && h.offset < 1e-4)
      .sort((a, b) => a.t - b.t);
    for (let j = 1; j < hits.length; j++) {
      const u = hits[j - 1].i,
        v = hits[j].i;
      if (u === v) continue;
      if (!adjacency[u].includes(v)) adjacency[u].push(v);
      if (!adjacency[v].includes(u)) adjacency[v].push(u);
    }
  }
  adjacency.forEach((ns, i) =>
    ns.sort(
      (a, b) =>
        Math.atan2(
          vertices[a][1] - vertices[i][1],
          vertices[a][0] - vertices[i][0],
        ) -
        Math.atan2(
          vertices[b][1] - vertices[i][1],
          vertices[b][0] - vertices[i][0],
        ),
    ),
  );
  const visited = new Set<string>(),
    networkFaces: V2[][] = [];
  for (let u = 0; u < vertices.length; u++)
    for (const v of adjacency[u]) {
      if (visited.has(u + ":" + v)) continue;
      let a = u,
        b = v;
      const ring: V2[] = [];
      do {
        const key = a + ":" + b;
        if (visited.has(key)) break;
        visited.add(key);
        ring.push(vertices[a]);
        const ns = adjacency[b],
          next = ns[(ns.indexOf(a) + ns.length - 1) % ns.length];
        a = b;
        b = next;
      } while (a !== u || b !== v);
      if (a === u && b === v && ring.length >= 3 && area(ring) > 1e-6)
        networkFaces.push(ring);
    }
  // Union adjacent faces before nesting classification, so shared panel edges
  // are internal folds while disconnected nested loops remain holes.
  if (networkFaces.length && !manualOnly) {
    let joined: pc.MultiPolygon = [];
    for (const r of [...networkFaces].sort(
      (a, b) => Math.abs(area(b)) - Math.abs(area(a)),
    )) {
      const depth = networkFaces.filter(
        (q) =>
          q !== r &&
          Math.abs(area(q)) > Math.abs(area(r)) + 1e-6 &&
          sumArea(pc.difference([r], [q])) < 1e-6,
      ).length;
      joined = depth % 2 ? pc.difference(joined, [r]) : pc.union(joined, [r]);
    }
    for (const p of joined)
      for (const r of p) loops.push(r.slice(0, -1) as V2[]);
  }
  if (!loops.length)
    errors.push("未识别到闭合外轮廓，请闭合切线或选择完整刀模发送");
  let material: pc.MultiPolygon = [];
  const usable = loops.filter((r) => Math.abs(area(r)) > 1e-6);
  for (const r of usable) {
    const depth = usable.filter(
      (q) =>
        q !== r &&
        Math.abs(area(q)) > Math.abs(area(r)) + 1e-6 &&
        sumArea(pc.difference([r], [q])) < 1e-6,
    ).length;
    if (depth % 2 === 0) material = pc.union(material, [r]);
  }
  for (const r of usable) {
    const depth = usable.filter(
      (q) =>
        q !== r &&
        Math.abs(area(q)) > Math.abs(area(r)) + 1e-6 &&
        sumArea(pc.difference([r], [q])) < 1e-6,
    ).length;
    if (depth % 2 === 1) material = pc.difference(material, [r]);
  }
  const sheets = material.map((p, i) => {
    const s = createSheet(
      1,
      1,
      `${task.document || "Illustrator 刀模"} ${i + 1}`,
    );
    s.id = `ai-${task.id}-${i}`;
    s.polygon = p.map((r) => r.slice(0, -1) as V2[]);
    s.imported = {
      taskId: task.id,
      document: task.document,
      tolerance,
      finite: true,
      sources: task.paths.map((p) => p.id),
      source: structuredClone(task),
    };
    s.netPosition = [0, 0];
    s.anchor = [...s.polygon[0][0]];
    return s;
  });
  const boundary = (a: V2, b: V2) =>
    sheets.some((s) =>
      s.polygon.some(
        (r) =>
          nearestEdge(a, r).distance < 1e-4 &&
          nearestEdge(b, r).distance < 1e-4 &&
          nearestEdge([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], r).distance <
            1e-4,
      ),
    );
  // Canonicalize network endpoints and split source segments at junctions.
  const splitLines: AiLine[] = [];
  for (const line of lines) {
    const a = vertices.find((p) => dist(p, line.a) < 1e-4) || line.a;
    const b = vertices.find((p) => dist(p, line.b) < 1e-4) || line.b;
    const dx = b[0] - a[0],
      dy = b[1] - a[1],
      len = dist(a, b);
    if (len < 1e-6) continue;
    const hits = vertices
      .map((p) => ({
        p,
        t: ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (len * len),
        off: Math.abs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / len,
      }))
      .filter((h) => h.t > 1e-7 && h.t < 1 - 1e-7 && h.off < 1e-4)
      .sort((a, b) => a.t - b.t);
    const points = [a, ...hits.map((h) => h.p), b];
    for (let i = 1; i < points.length; i++)
      if (dist(points[i - 1], points[i]) > 1e-6)
        splitLines.push({
          ...line,
          id: line.id + (points.length > 2 ? "~" + i : ""),
          role:
            overrides[line.id + (points.length > 2 ? "~" + i : "")] ||
            line.role,
          a: points[i - 1],
          b: points[i],
        });
  }
  lines.splice(0, lines.length, ...splitLines);
  const folds: { id: string; a: V2; b: V2 }[] = [];
  const add = (id: string, a: V2, b: V2) => {
    if (dist(a, b) < 0.01 || boundary(a, b)) return;
    const len = dist(a, b),
      u: V2 = [(b[0] - a[0]) / len, (b[1] - a[1]) / len],
      t = (p: V2) => (p[0] - a[0]) * u[0] + (p[1] - a[1]) * u[1];
    let lo = 0,
      hi = len;
    for (let i = folds.length - 1; i >= 0; i--) {
      const f = folds[i],
        offset = (p: V2) =>
          Math.abs((p[0] - a[0]) * u[1] - (p[1] - a[1]) * u[0]);
      if (offset(f.a) > 1e-4 || offset(f.b) > 1e-4) continue;
      const min = Math.min(t(f.a), t(f.b)),
        max = Math.max(t(f.a), t(f.b));
      if (min <= hi + 1e-4 && max >= lo - 1e-4) {
        lo = Math.min(lo, min);
        hi = Math.max(hi, max);
        folds.splice(i, 1);
      }
    }
    folds.push({
      id,
      a: [a[0] + u[0] * lo, a[1] + u[1] * lo],
      b: [a[0] + u[0] * hi, a[1] + u[1] * hi],
    });
    return;
  };
  const curveErrors = new Set<string>();
  for (const line of lines) line.onBoundary = boundary(line.a, line.b);
  for (const line of lines) {
    if (line.role === "ignore") continue;
    if (boundary(line.a, line.b)) {
      line.resolved = "cut";
      continue;
    }
    if (line.role === "slit" || line.role === "cut") {
      line.resolved = "cut";
      continue;
    }
    if (line.curved) {
      const id = line.segmentId || line.id;
      if (!curveErrors.has(id)) {
        curveErrors.add(id);
        errors.push(
          line.role === "fold"
            ? "曲线 " +
                id +
                " 被指定为折痕；曲线切线和圆角外轮廓受支持，但曲线折痕暂不支持。"
            : "曲线 " +
                id +
                " 用途待确认，请指定切线或内部切口；圆角外轮廓受支持。",
        );
      }
      continue;
    }
    const midpoint: V2 = [
      (line.a[0] + line.b[0]) / 2,
      (line.a[1] + line.b[1]) / 2,
    ];
    const length = dist(line.a, line.b),
      normal: V2 = [
        (-(line.b[1] - line.a[1]) / length) * 0.001,
        ((line.b[0] - line.a[0]) / length) * 0.001,
      ];
    const left = networkFaces.findIndex((r) =>
      contains([midpoint[0] + normal[0], midpoint[1] + normal[1]], [r]),
    );
    const right = networkFaces.findIndex((r) =>
      contains([midpoint[0] - normal[0], midpoint[1] - normal[1]], [r]),
    );
    const sharedFaceEdge = left >= 0 && right >= 0 && left !== right;
    if (line.role === "fold" || (line.role === "auto" && sharedFaceEdge)) {
      line.resolved = "fold";
      add(line.id, line.a, line.b);
      continue;
    }
    if (manualOnly) continue;
    for (const other of lines) {
      if (
        other === line ||
        other.role === "cut" ||
        other.role === "slit" ||
        other.role === "ignore"
      )
        continue;
      const u: [number, number] = [
          (line.b[0] - line.a[0]) / dist(line.a, line.b),
          (line.b[1] - line.a[1]) / dist(line.a, line.b),
        ],
        v: [number, number] = [
          (other.b[0] - other.a[0]) / dist(other.a, other.b),
          (other.b[1] - other.a[1]) / dist(other.a, other.b),
        ];
      const offset = (p: V2) =>
        Math.abs((p[0] - line.a[0]) * u[1] - (p[1] - line.a[1]) * u[0]);
      if (
        Math.abs(u[0] * v[1] - u[1] * v[0]) > 0.001 ||
        Math.max(offset(other.a), offset(other.b)) > tolerance
      )
        continue;
      const project = (p: V2) =>
          (p[0] - line.a[0]) * u[0] + (p[1] - line.a[1]) * u[1],
        lo = Math.max(0, Math.min(project(other.a), project(other.b))),
        hi = Math.min(
          dist(line.a, line.b),
          Math.max(project(other.a), project(other.b)),
        );
      if (hi - lo > 0.01) {
        const a: V2 = [line.a[0] + u[0] * lo, line.a[1] + u[1] * lo],
          b: V2 = [line.a[0] + u[0] * hi, line.a[1] + u[1] * hi];
        add(line.id, a, b);
        line.resolved = other.resolved = "fold";
      }
    }
  }
  for (const line of lines)
    if (line.resolved === "unknown" && line.role !== "ignore" && !line.curved)
      errors.push(`内部线 ${line.id} 未确认，请指定折痕或忽略`);
    else if (
      (line.role === "cut" || line.role === "slit" || line.role === "fold") &&
      !line.onBoundary &&
      !sheets.some((s) =>
        contains(
          [(line.a[0] + line.b[0]) / 2, (line.a[1] + line.b[1]) / 2],
          s.polygon,
        ),
      )
    )
      errors.push(
        "线段 " +
          (line.segmentId || line.id) +
          " 未被纸面覆盖，请检查缺失或被忽略的外轮廓；不能通过忽略曲线修复。",
      );
  for (const s of sheets) {
    s.cuts = lines
      .filter(
        (l) =>
          (l.role === "slit" || l.role === "cut") &&
          !l.onBoundary &&
          contains([(l.a[0] + l.b[0]) / 2, (l.a[1] + l.b[1]) / 2], s.polygon),
      )
      .map((l) => ({ id: l.id, a: l.a, b: l.b }));
    for (const f of folds) {
      const mid: V2 = [(f.a[0] + f.b[0]) / 2, (f.a[1] + f.b[1]) / 2];
      if (contains(mid, s.polygon)) {
        s.creases.push({
          ...f,
          id: `${s.id}:fold:${f.id}`,
          angle: 0,
          direction: "valley",
          side: 1,
        });
      }
    }
    if (s.creases.length > 128) {
      errors.push("单张纸超过 128 条折痕，请分批发送");
      continue;
    }
    try {
      const compiled = compilePanels(s);
      for (const c of s.creases)
        if (!compiled.graph.some((es) => es.some((e) => e.c.id === c.id)))
          errors.push(`折痕 ${c.id} 悬空，未分隔相邻纸面`);
      initCad(s);
    } catch (e) {
      errors.push(String(e));
    }
  }
  if (adjustment > 0)
    warnings.push(
      `端点吸附最大 ${adjustment.toFixed(4)} mm，请核对窄槽和小间隙`,
    );
  if (task.ignored)
    warnings.push(`已忽略 ${task.ignored} 个图片、文字或不可用对象`);
  return { sheets, lines, errors: [...new Set(errors)], warnings, adjustment };
}
export function illustratorOutput(p: Project) {
  const origin = bounds([
    p.sheets.flatMap((s) =>
      s.polygon[0].map(
        (v) => [v[0] + netOrigin(s)[0], v[1] + netOrigin(s)[1]] as V2,
      ),
    ),
  ]);
  return {
    protocol: 1,
    paths: p.sheets.flatMap((s) => {
      const o = netOrigin(s),
        point = (v: V2): V2 => [v[0] + o[0] - origin.x, v[1] + o[1] - origin.y];
      return [
        ...(s.cuts || []).map((c) => ({
          name: s.name + "/CUT/" + c.id,
          closed: false,
          nodes: [{ point: point(c.a) }, { point: point(c.b) }],
          role: "cut",
        })),
        ...s.polygon.map((r, i) => ({
          name: `${s.name}/CUT/${i}`,
          closed: true,
          nodes: r.map((v) => ({ point: point(v) })),
          role: "cut",
        })),
        ...s.creases.flatMap((c) =>
          sheetCreaseSegments(s, c).map(([a, b]) => ({
            name: `${s.name}/${c.direction}/${c.id}`,
            closed: false,
            nodes: [{ point: point(a) }, { point: point(b) }],
            role: c.direction,
          })),
        ),
      ];
    }),
  };
}
