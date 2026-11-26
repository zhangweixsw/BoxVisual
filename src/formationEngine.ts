import * as T from "three";
import pc from "polygon-clipping";
import type { Sheet, V2 } from "./model";
import { bounds } from "./model";
import { panels, compilePanels, centroid, area } from "./geometry";
import { edgeList } from "./editor";
import { qrSolve } from "./qr";
import {
  formationTopology,
  formationSheet,
  formationSignature,
  type FormationCandidate,
} from "./autoFormation";
export interface FormationTarget {
  kind: "box" | "tray" | "other";
  complete?: boolean;
  base: string;
  dimensions: [number | null, number | null, number | null];
  edgePairs: { a: string; b: string }[];
  contacts: { a: string; b: string }[];
  angles: Record<string, number>;
}
export interface FormationSettings {
  positionTolerance: number;
  angleTolerance: number;
  maxDepth: number;
  maxEvaluations: number;
  allowCoplanarContact?: boolean;
}
export interface FormationReport {
  basis: string;
  candidateBasis: string;
  status: "satisfied" | "pending" | "failed";
  maxPosition: number;
  maxAngle: number;
  worstConnection: string;
  collisions: { a: string; b: string; progress: number }[];
  process: {
    status: "passed" | "unknown" | "failed" | "not_checked";
    evaluations: number;
    certified: number;
    unresolved: number;
  };
  messages: string[];
  dimensions: number[];
  surfaceClosed: boolean;
  iterations: number;
  stale?: boolean;
}
export const defaultFormationSettings: FormationSettings = {
  positionTolerance: 0.1,
  angleTolerance: 0.1,
  maxDepth: 10,
  maxEvaluations: 1500,
};
export const defaultFormationTarget = (base = "p1"): FormationTarget => ({
  kind: "box",
  base,
  dimensions: [null, null, null],
  edgePairs: [],
  contacts: [],
  angles: {},
});
export const candidateBasis = (
  c: FormationCandidate,
  target: FormationTarget,
  settings: FormationSettings,
) => JSON.stringify([c, target, settings]);
const v = (p: V2) => new T.Vector3(p[0], 0, p[1]);
const cross = (a: V2, b: V2, p: V2) =>
  (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
const signed = (s: Sheet, i: number) =>
  s.creases[i].angle * (s.creases[i].direction === "valley" ? 1 : -1);
export function validateFormationInputs(
  s: Sheet,
  target: FormationTarget,
  settings: FormationSettings,
) {
  const topology = formationTopology(s);
  if (
    !/^p[1-9]\d*$/.test(target.base) ||
    +target.base.slice(1) > topology.pieces.length
  )
    throw Error("固定面引用已失效");
  if (
    !["box", "tray", "other"].includes(target.kind) ||
    (target.complete !== undefined && typeof target.complete !== "boolean") ||
    target.dimensions.length !== 3 ||
    target.dimensions.some(
      (n) => n !== null && (!Number.isFinite(n) || n <= 0 || n > 1e6),
    )
  )
    throw Error("目标尺寸无效");
  if (
    !Number.isFinite(settings.positionTolerance) ||
    settings.positionTolerance < 0.001 ||
    settings.positionTolerance > 10 ||
    !Number.isFinite(settings.angleTolerance) ||
    settings.angleTolerance < 0.001 ||
    settings.angleTolerance > 10 ||
    settings.maxDepth < 1 ||
    settings.maxDepth > 14 ||
    settings.maxEvaluations < 1 ||
    settings.maxEvaluations > 5000 ||
    (settings.allowCoplanarContact !== undefined &&
      typeof settings.allowCoplanarContact !== "boolean")
  )
    throw Error("检查容差或计算上限无效");
  for (const [id, n] of Object.entries(target.angles)) {
    const i = +id.slice(1) - 1;
    if (
      !/^h[1-9]\d*$/.test(id) ||
      !s.creases[i] ||
      !Number.isFinite(n) ||
      Math.abs(n) > 180
    )
      throw Error("目标折角引用无效");
    if (
      s.folding?.lockedCreases.includes(s.creases[i].id) &&
      Math.abs(signed(s, i) - n) > 1e-6
    )
      throw Error("目标折角与锁角冲突：" + id);
  }
  const options = formationOptions(s);
  for (const pair of target.edgePairs)
    if (
      !options.edges.some((e) => e.id === pair.a) ||
      !options.edges.some((e) => e.id === pair.b) ||
      pair.a === pair.b
    )
      throw Error("配对边已失效，请重新选择");
  for (const pair of target.contacts)
    if (
      !options.faces.some((e) => e.id === pair.a) ||
      !options.faces.some((e) => e.id === pair.b) ||
      pair.a === pair.b
    )
      throw Error("允许接触面引用无效");
  return topology;
}
export function formationOptions(s: Sheet) {
  const topology = formationTopology(s);
  return {
    faces: topology.pieces.map((p, i) => ({
      id: "p" + (i + 1),
      name:
        "p" +
        (i + 1) +
        " · " +
        bounds(p).w.toFixed(1) +
        " × " +
        bounds(p).h.toFixed(1) +
        " mm",
      point: centroid(p),
    })),
    edges: edgeList(s)
      .filter((e) => e.ref.kind === "boundary" && !("curved" in e && e.curved))
      .map((e, i) => ({
        id: "e" + (i + 1),
        name:
          "e" +
          (i + 1) +
          " · " +
          Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]).toFixed(2) +
          " mm",
        a: e.a,
        b: e.b,
      })),
  };
}
function context(s: Sheet, c: FormationCandidate) {
  const topology = formationTopology(s),
    root = +c.base.slice(1) - 1,
    byId = new Map(s.creases.map((h, i) => [h.id, i]));
  const parents = Array(topology.pieces.length).fill(-1),
    hinges = Array(topology.pieces.length).fill(-1),
    queue = [root];
  parents[root] = root;
  for (const i of queue)
    for (const e of topology.graph[i])
      if (parents[e.to] < 0) {
        parents[e.to] = i;
        hinges[e.to] = byId.get(e.c.id)!;
        queue.push(e.to);
      }
  return { topology, root, parents, hinges, byId };
}
type Context = ReturnType<typeof context>;
function poseAt(s: Sheet, c: FormationCandidate, ctx: Context, progress = 1) {
  const stage = Math.max(0, Math.min(1, progress)) * c.sequence.length,
    angles = s.creases.map((crease, i) => {
      const h = c.hinges.find((h) => h.id === "h" + (i + 1));
      if (!h) throw Error("候选缺少折角");
      return s.folding?.lockedCreases.includes(crease.id)
        ? signed(s, i)
        : h.angle * Math.max(0, Math.min(1, stage - c.sequence.indexOf(h.id)));
    });
  const map = new Map(
    s.creases.map((h, i) => [
      h.id,
      {
        ...h,
        angle: Math.abs(angles[i]),
        direction: (angles[i] < 0 ? "mountain" : "valley") as
          "mountain" | "valley",
      },
    ]),
  );
  const topology = {
    ...ctx.topology,
    root: ctx.root,
    graph: ctx.topology.graph.map((es) =>
      es.map((e) => ({ ...e, c: map.get(e.c.id)! })),
    ),
  };
  return { pose: panels(s, 1, topology).panels, angles, topology };
}
function expectedRelative(
  s: Sheet,
  ctx: Context,
  from: number,
  to: number,
  index: number,
  angle: number,
) {
  const c = s.creases[index],
    side = cross(c.a, c.b, centroid(ctx.topology.pieces[to])) >= 0 ? 1 : -1,
    theta = T.MathUtils.degToRad(angle) * (side === c.side ? -c.side : c.side),
    a = v(c.a),
    axis = v(c.b).sub(a).normalize();
  return new T.Matrix4()
    .makeTranslation(a.x, 0, a.z)
    .multiply(new T.Matrix4().makeRotationAxis(axis, theta))
    .multiply(new T.Matrix4().makeTranslation(-a.x, 0, -a.z));
}
function closure(s: Sheet, c: FormationCandidate, ctx: Context, progress = 1) {
  const state = poseAt(s, c, ctx, progress),
    residual: number[] = [],
    scale = Math.max(
      1,
      Math.hypot(bounds(s.polygon).w, bounds(s.polygon).h) / 10,
    );
  let maxPosition = 0,
    maxAngle = 0,
    worstConnection = "";
  for (let i = 0; i < ctx.topology.graph.length; i++)
    for (const edge of ctx.topology.graph[i]) {
      if (i >= edge.to) continue;
      const j = edge.to,
        index = ctx.byId.get(edge.c.id)!,
        A = state.pose[i].matrix,
        B = state.pose[j].matrix;
      let gap = 0;
      for (const p of [edge.c.a, edge.c.b]) {
        const a = v(p).applyMatrix4(A),
          b = v(p).applyMatrix4(B),
          d = a.sub(b);
        gap = Math.max(gap, d.length());
        residual.push(...d.toArray());
      }
      const expected = A.clone().multiply(
          expectedRelative(s, ctx, i, j, index, state.angles[index]),
        ),
        q = new T.Quaternion()
          .setFromRotationMatrix(expected)
          .invert()
          .multiply(new T.Quaternion().setFromRotationMatrix(B));
      if (q.w < 0) q.set(-q.x, -q.y, -q.z, -q.w);
      const angle = T.MathUtils.radToDeg(
        2 * Math.acos(T.MathUtils.clamp(q.w, -1, 1)),
      );
      residual.push(q.x * 2 * scale, q.y * 2 * scale, q.z * 2 * scale);
      if (gap > maxPosition || angle > maxAngle) {
        worstConnection =
          "p" + (i + 1) + " / p" + (j + 1) + " · h" + (index + 1);
      }
      maxPosition = Math.max(maxPosition, gap);
      maxAngle = Math.max(maxAngle, angle);
    }
  return { ...state, residual, maxPosition, maxAngle, worstConnection };
}
function worldParts(state: ReturnType<typeof poseAt>) {
  return state.pose.map((p) => {
    const rings = p.polygon.map((r) =>
        r.map((point) => v(point).applyMatrix4(p.matrix)),
      ),
      flat = rings.flat(),
      uv = p.polygon.map((r) => r.map((p) => new T.Vector2(...p)));
    const triangles = T.ShapeUtils.triangulateShape(uv[0], uv.slice(1)).map(
      (t) => new T.Triangle(flat[t[0]], flat[t[1]], flat[t[2]]),
    );
    return { rings, triangles, box: new T.Box3().setFromPoints(flat) };
  });
}
function globalBounds(parts: ReturnType<typeof worldParts>) {
  const box = new T.Box3();
  parts.forEach((p) => box.union(p.box));
  return box;
}
function pairResiduals(
  s: Sheet,
  target: FormationTarget,
  ctx: Context,
  state: ReturnType<typeof poseAt>,
) {
  const result: number[] = [],
    edges = formationOptions(s).edges;
  const posePoint = (p: V2) => {
    let face = ctx.topology.pieces.findIndex((poly) =>
      poly.some((r) =>
        r.some((a, i) => {
          const b = r[(i + 1) % r.length];
          const dx = b[0] - a[0],
            dy = b[1] - a[1],
            ll = dx * dx + dy * dy;
          if (!ll) return false;
          const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / ll;
          return (
            t >= -1e-7 &&
            t <= 1 + 1e-7 &&
            Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy) < 1e-5
          );
        }),
      ),
    );
    if (face < 0) throw Error("配对边无法定位到纸面");
    return v(p).applyMatrix4(state.pose[face].matrix);
  };
  for (const pair of target.edgePairs) {
    const a = edges.find((e) => e.id === pair.a)!,
      b = edges.find((e) => e.id === pair.b)!,
      A = [posePoint(a.a), posePoint(a.b)],
      B = [posePoint(b.a), posePoint(b.b)];
    if (
      A[0].distanceTo(B[1]) + A[1].distanceTo(B[0]) <
      A[0].distanceTo(B[0]) + A[1].distanceTo(B[1])
    )
      B.reverse();
    result.push(
      ...A[0].clone().sub(B[0]).toArray(),
      ...A[1].clone().sub(B[1]).toArray(),
    );
  }
  for (const pair of target.contacts) {
    const a = state.pose[+pair.a.slice(1) - 1],
      b = state.pose[+pair.b.slice(1) - 1],
      n = new T.Vector3(0, 1, 0).transformDirection(a.matrix),
      m = new T.Vector3(0, 1, 0).transformDirection(b.matrix),
      normal = n.clone().cross(m),
      delta = v(centroid(a.polygon))
        .applyMatrix4(a.matrix)
        .sub(v(centroid(b.polygon)).applyMatrix4(b.matrix));
    result.push(normal.x * 10, normal.y * 10, normal.z * 10, delta.dot(n));
  }
  if (target.dimensions.some((n) => n !== null)) {
    const box = new T.Box3();
    state.pose.forEach((p) =>
      p.polygon
        .flat()
        .forEach((point) => box.expandByPoint(v(point).applyMatrix4(p.matrix))),
    );
    const dims = box.getSize(new T.Vector3()).toArray();
    target.dimensions.forEach((n, i) => {
      if (n !== null) result.push(dims[i] - n);
    });
  }
  return result;
}
function objective(
  s: Sheet,
  c: FormationCandidate,
  target: FormationTarget,
  ctx: Context,
  seed: number[],
) {
  const state = closure(s, c, ctx),
    res = [...state.residual, ...pairResiduals(s, target, ctx, state)];
  c.hinges.forEach((h, i) => res.push((h.angle - seed[i]) * 0.0003));
  return res;
}
function validateCandidate(
  s: Sheet,
  c: FormationCandidate,
  target: FormationTarget,
) {
  const ids = new Set(s.creases.map((_, i) => "h" + (i + 1)));
  if (
    c.base !== target.base ||
    c.hinges.length !== ids.size ||
    new Set(c.hinges.map((h) => h.id)).size !== ids.size ||
    c.hinges.some(
      (h) =>
        !ids.has(h.id) || !Number.isFinite(h.angle) || Math.abs(h.angle) > 180,
    ) ||
    c.sequence.length !== ids.size ||
    new Set(c.sequence).size !== ids.size ||
    c.sequence.some((id) => !ids.has(id))
  )
    throw Error("候选固定面、折角或顺序无效");
  for (const h of c.hinges) {
    const i = +h.id.slice(1) - 1;
    if (
      s.folding?.lockedCreases.includes(s.creases[i].id) &&
      Math.abs(h.angle - signed(s, i)) > 1e-6
    )
      throw Error("候选修改了锁定折角");
  }
}
export function solveCandidate(
  s: Sheet,
  input: FormationCandidate,
  target: FormationTarget,
  settings: FormationSettings,
  deadline = performance.now() + 4000,
) {
  validateFormationInputs(s, target, settings);
  const normalized = structuredClone(input);
  normalized.hinges.sort((a, b) => +a.id.slice(1) - +b.id.slice(1));
  for (const h of normalized.hinges)
    if (target.angles[h.id] !== undefined) h.angle = target.angles[h.id];
  validateCandidate(s, normalized, target);
  const c = normalized,
    ctx = context(s, c),
    seed = c.hinges.map((h) => h.angle),
    free = c.hinges
      .map((h, i) => i)
      .filter(
        (i) =>
          !s.folding?.lockedCreases.includes(s.creases[i].id) &&
          target.angles["h" + (i + 1)] === undefined,
      );
  let damping = 0.005,
    iterations = 0;
  const norm = (a: number[]) => a.reduce((n, v) => n + v * v, 0);
  for (; iterations < 200 && performance.now() < deadline; iterations++) {
    const r = objective(s, c, target, ctx, seed);
    if (norm(r) < 1e-10 || !free.length) break;
    const columns = free.map((i) => {
      const old = c.hinges[i].angle;
      c.hinges[i].angle = Math.min(180, old + 0.01);
      const step = c.hinges[i].angle - old;
      if (step < 1e-8) c.hinges[i].angle = old - 0.01;
      const delta = c.hinges[i].angle - old,
        dr = objective(s, c, target, ctx, seed).map(
          (n, j) => (n - r[j]) / delta,
        );
      c.hinges[i].angle = old;
      return dr;
    });
    const A = r.map((_, j) => free.map((_, i) => columns[i][j])),
      rhs = r.map((v) => -v);
    free.forEach((_, i) => {
      A.push(free.map((_, j) => (j === i ? Math.sqrt(damping) : 0)));
      rhs.push(0);
    });
    const step = qrSolve(A, rhs).map((n) => T.MathUtils.clamp(n, -20, 20)),
      old = free.map((i) => c.hinges[i].angle);
    let accepted = false;
    for (const alpha of [1, 0.5, 0.25, 0.1]) {
      free.forEach(
        (i, k) =>
          (c.hinges[i].angle = T.MathUtils.clamp(
            old[k] + step[k] * alpha,
            -180,
            180,
          )),
      );
      if (norm(objective(s, c, target, ctx, seed)) < norm(r) - 1e-10) {
        accepted = true;
        damping = Math.max(1e-7, damping * 0.6);
        break;
      }
    }
    if (!accepted) {
      free.forEach((i, k) => (c.hinges[i].angle = old[k]));
      damping *= 8;
      if (damping > 1e7) break;
    }
  }
  return {
    candidate: c,
    iterations,
    limited: iterations === 200 || performance.now() >= deadline,
  };
}
function projectedArea(poly: number[][][]) {
  return (
    Math.abs(area(poly[0] as V2[])) -
    poly.slice(1).reduce((n, r) => n + Math.abs(area(r as V2[])), 0)
  );
}
function surfaceCertificate(
  parts: ReturnType<typeof worldParts>,
  target: FormationTarget,
  tolerance: number,
) {
  if (target.kind === "other") return false;
  const box = globalBounds(parts),
    min = box.min.toArray(),
    max = box.max.toArray();
  if (max.some((n, i) => n - min[i] < tolerance)) return false;
  const required =
    target.kind === "box"
      ? [
          [0, 0],
          [0, 1],
          [1, 0],
          [1, 1],
          [2, 0],
          [2, 1],
        ]
      : [
          [0, 0],
          [0, 1],
          [1, 0],
          [2, 0],
          [2, 1],
        ];
  for (const [axis, upper] of required) {
    const at = upper ? max[axis] : min[axis],
      others = [0, 1, 2].filter((i) => i !== axis);
    let joined: pc.MultiPolygon = [];
    for (const part of parts) {
      if (
        part.rings
          .flat()
          .every((p) => Math.abs(p.getComponent(axis) - at) <= tolerance)
      ) {
        const poly = part.rings.map((r) =>
          r.map(
            (p) => [p.getComponent(others[0]), p.getComponent(others[1])] as V2,
          ),
        );
        joined = pc.union(joined, poly);
      }
    }
    const [a, b] = others,
      rect: pc.Polygon = [
        [
          [min[a], min[b]],
          [max[a], min[b]],
          [max[a], max[b]],
          [min[a], max[b]],
        ],
      ],
      missing = pc
        .difference(rect, joined)
        .reduce((n, p) => n + projectedArea(p), 0);
    if (
      missing >
      Math.max(
        tolerance * tolerance,
        (max[a] - min[a]) * (max[b] - min[b]) * 1e-6,
      )
    )
      return false;
  }
  return true;
}
function coplanarOverlap(a: T.Triangle, b: T.Triangle, tolerance: number) {
  const n = a.getNormal(new T.Vector3());
  if (n.lengthSq() < 0.1) return false;
  const plane = a.getPlane(new T.Plane());
  if (
    [b.a, b.b, b.c].some((v) => Math.abs(plane.distanceToPoint(v)) > tolerance)
  )
    return false;
  const axis = [Math.abs(n.x), Math.abs(n.y), Math.abs(n.z)].indexOf(
      Math.max(Math.abs(n.x), Math.abs(n.y), Math.abs(n.z)),
    ),
    other = [0, 1, 2].filter((k) => k !== axis),
    project = (t: T.Triangle) => [
      [t.a, t.b, t.c].map(
        (p) => [p.getComponent(other[0]), p.getComponent(other[1])] as V2,
      ),
    ];
  return (
    pc
      .intersection(project(a), project(b))
      .reduce((n, p) => n + projectedArea(p), 0) >
    tolerance * tolerance * Math.max(0.01, Math.abs(n.getComponent(axis)))
  );
}
function crosses(a: T.Triangle, b: T.Triangle, tol: number) {
  const plane = b.getPlane(new T.Plane()),
    bary = new T.Vector3();
  for (const [p, q] of [
    [a.a, a.b],
    [a.b, a.c],
    [a.c, a.a],
  ]) {
    const d0 = plane.distanceToPoint(p),
      d1 = plane.distanceToPoint(q);
    if (d0 * d1 >= -tol * tol) continue;
    const t = d0 / (d0 - d1),
      at = p.clone().lerp(q, t);
    b.getBarycoord(at, bary);
    if (Math.min(bary.x, bary.y, bary.z) > 1e-8) return true;
  }
  return false;
}
function allowedContact(
  target: FormationTarget,
  i: number,
  j: number,
  parts: ReturnType<typeof worldParts>,
  tol: number,
) {
  if (
    !target.contacts.some(
      (p) =>
        (p.a === "p" + (i + 1) && p.b === "p" + (j + 1)) ||
        (p.b === "p" + (i + 1) && p.a === "p" + (j + 1)),
    )
  )
    return false;
  const tri = parts[i].triangles[0];
  if (!tri) return false;
  const plane = tri.getPlane(new T.Plane());
  return parts[j].rings
    .flat()
    .every((p) => Math.abs(plane.distanceToPoint(p)) <= tol);
}
function zeroThicknessContact(
  parts: ReturnType<typeof worldParts>,
  i: number,
  j: number,
  tol: number,
  angleTol: number,
) {
  const a = parts[i].triangles[0],
    b = parts[j].triangles[0];
  if (!a || !b) return false;
  const n = a.getNormal(new T.Vector3()),
    m = b.getNormal(new T.Vector3());
  if (
    n.lengthSq() < 0.5 ||
    m.lengthSq() < 0.5 ||
    Math.abs(n.dot(m)) < Math.cos(T.MathUtils.degToRad(angleTol))
  )
    return false;
  const plane = a.getPlane(new T.Plane());
  return parts[j].rings
    .flat()
    .every((p) => Math.abs(plane.distanceToPoint(p)) <= tol);
}
function collisionPair(
  parts: ReturnType<typeof worldParts>,
  i: number,
  j: number,
  target: FormationTarget,
  tol: number,
  settings?: FormationSettings,
) {
  if (!parts[i].box.intersectsBox(parts[j].box)) return false;
  const allow =
    allowedContact(target, i, j, parts, tol) ||
    (!!settings?.allowCoplanarContact &&
      zeroThicknessContact(parts, i, j, tol, settings.angleTolerance));
  return parts[i].triangles.some((a) =>
    parts[j].triangles.some(
      (b) =>
        crosses(a, b, tol) ||
        crosses(b, a, tol) ||
        (!allow && coplanarOverlap(a, b, tol)),
    ),
  );
}
function edgeDistance(a: T.Vector3, b: T.Vector3, c: T.Vector3, d: T.Vector3) {
  const u = b.clone().sub(a),
    v = d.clone().sub(c),
    w = a.clone().sub(c),
    A = u.dot(u),
    B = u.dot(v),
    C = v.dot(v),
    D = u.dot(w),
    E = v.dot(w),
    den = A * C - B * B;
  let s = den > 1e-16 ? T.MathUtils.clamp((B * E - C * D) / den, 0, 1) : 0;
  let t = C > 1e-16 ? T.MathUtils.clamp((B * s + E) / C, 0, 1) : 0;
  s = A > 1e-16 ? T.MathUtils.clamp((B * t - D) / A, 0, 1) : 0;
  t = C > 1e-16 ? T.MathUtils.clamp((B * s + E) / C, 0, 1) : 0;
  return a
    .clone()
    .addScaledVector(u, s)
    .distanceTo(c.clone().addScaledVector(v, t));
}
function triangleDistance(a: T.Triangle, b: T.Triangle) {
  let d = Infinity;
  for (const p of [a.a, a.b, a.c])
    d = Math.min(d, p.distanceTo(b.closestPointToPoint(p, new T.Vector3())));
  for (const p of [b.a, b.b, b.c])
    d = Math.min(d, p.distanceTo(a.closestPointToPoint(p, new T.Vector3())));
  for (const [p, q] of [
    [a.a, a.b],
    [a.b, a.c],
    [a.c, a.a],
  ])
    for (const [r, s] of [
      [b.a, b.b],
      [b.b, b.c],
      [b.c, b.a],
    ])
      d = Math.min(d, edgeDistance(p, q, r, s));
  return d;
}
function boxDistance(a: T.Box3, b: T.Box3) {
  return Math.hypot(
    ...[0, 1, 2].map((i) =>
      Math.max(
        0,
        a.min.getComponent(i) - b.max.getComponent(i),
        b.min.getComponent(i) - a.max.getComponent(i),
      ),
    ),
  );
}
function oneSidedRotation(
  moving: ReturnType<typeof worldParts>[number],
  fixed: ReturnType<typeof worldParts>[number],
  origin: T.Vector3,
  axis: T.Vector3,
  theta: number,
) {
  const triangle = fixed.triangles.find((t) => t.getArea() > 1e-12),
    own = moving.triangles.find((t) => t.getArea() > 1e-12);
  if (!triangle || !own) return false;
  const plane = triangle.getPlane(new T.Plane()),
    normal = plane.normal,
    ownNormal = own.getNormal(new T.Vector3());
  // An interval containing an interior coplanar alignment needs further
  // subdivision: one-sidedness alone cannot exclude coplanar area overlap.
  for (const sign of [1, -1]) {
    const desired = normal.clone().multiplyScalar(sign);
    if (Math.abs(ownNormal.dot(axis) - desired.dot(axis)) > 1e-8) continue;
    const a = ownNormal.clone().addScaledVector(axis, -ownNormal.dot(axis)),
      b = desired.clone().addScaledVector(axis, -desired.dot(axis));
    if (a.lengthSq() < 1e-16) return false;
    const angle = Math.atan2(axis.dot(a.clone().cross(b)), a.dot(b));
    if (angle > -theta + 1e-10 && angle < theta - 1e-10) return false;
  }
  let low = Infinity,
    high = -Infinity;
  for (const point of moving.rings.flat()) {
    const r = point.clone().sub(origin),
      parallel = axis.clone().multiplyScalar(r.dot(axis)),
      perp = r.clone().sub(parallel),
      offset = plane.distanceToPoint(origin.clone().add(parallel)),
      C = normal.dot(perp),
      S = normal.dot(axis.clone().cross(perp)),
      angles = [-theta, theta],
      phase = Math.atan2(S, C);
    for (let k = -2; k <= 2; k++) {
      const t = phase + k * Math.PI;
      if (t > -theta && t < theta) angles.push(t);
    }
    for (const t of angles) {
      const d = offset + C * Math.cos(t) + S * Math.sin(t);
      low = Math.min(low, d);
      high = Math.max(high, d);
    }
  }
  return (
    (low >= -1e-8 || high <= 1e-8) &&
    Math.max(Math.abs(low), Math.abs(high)) > 1e-7
  );
}
export function checkCandidate(
  s: Sheet,
  c: FormationCandidate,
  target: FormationTarget,
  settings: FormationSettings,
  iterations = 0,
  deadline = performance.now() + 6000,
): FormationReport {
  validateFormationInputs(s, target, settings);
  validateCandidate(s, c, target);
  const ctx = context(s, c),
    final = closure(s, c, ctx),
    parts = worldParts(final),
    messages: string[] = [],
    collisions: FormationReport["collisions"] = [],
    tol = settings.positionTolerance,
    angleTol = settings.angleTolerance;
  const box = globalBounds(parts),
    dimensions = box.getSize(new T.Vector3()).toArray(),
    targetResiduals = pairResiduals(s, target, ctx, final),
    targetError = Math.max(0, ...targetResiduals.map(Math.abs));
  let targetPosition = 0,
    targetAngle = 0;
  for (let i = 0; i < target.edgePairs.length * 2; i++)
    targetPosition = Math.max(
      targetPosition,
      Math.hypot(...targetResiduals.slice(i * 3, i * 3 + 3)),
    );
  let offset = target.edgePairs.length * 6;
  for (const contact of target.contacts) {
    const A = final.pose[+contact.a.slice(1) - 1],
      B = final.pose[+contact.b.slice(1) - 1],
      n = new T.Vector3(0, 1, 0).transformDirection(A.matrix),
      m = new T.Vector3(0, 1, 0).transformDirection(B.matrix);
    targetAngle = Math.max(
      targetAngle,
      T.MathUtils.radToDeg(
        Math.acos(T.MathUtils.clamp(Math.abs(n.dot(m)), -1, 1)),
      ),
    );
    targetPosition = Math.max(
      targetPosition,
      Math.abs(targetResiduals[offset + 3]),
    );
    offset += 4;
  }
  targetPosition = Math.max(
    targetPosition,
    0,
    ...targetResiduals.slice(offset).map(Math.abs),
  );
  for (const [id, angle] of Object.entries(target.angles))
    targetAngle = Math.max(
      targetAngle,
      Math.abs(c.hinges.find((h) => h.id === id)!.angle - angle),
    );
  const flatArea = ctx.topology.pieces.reduce(
      (n, p) =>
        n +
        Math.abs(area(p[0])) -
        p.slice(1).reduce((a, r) => a + Math.abs(area(r)), 0),
      0,
    ),
    sourceArea =
      Math.abs(area(s.polygon[0])) -
      s.polygon.slice(1).reduce((n, r) => n + Math.abs(area(r)), 0);
  let failed =
    final.maxPosition > tol ||
    final.maxAngle > angleTol ||
    targetPosition > tol ||
    targetAngle > angleTol ||
    Math.abs(flatArea - sourceArea) > Math.max(0.01, sourceArea * 1e-7) ||
    dimensions.some((n) => !Number.isFinite(n)) ||
    Math.min(...dimensions) < 0.05;
  if (final.maxPosition > tol || final.maxAngle > angleTol)
    messages.push("闭环未闭合：" + final.worstConnection);
  if (targetPosition > tol || targetAngle > angleTol)
    messages.push("目标尺寸、配对边或接触面残差超限");
  if (Math.min(...dimensions) < 0.05)
    messages.push("候选仍接近平面，尚未形成有效立体");
  for (let i = 0; i < parts.length; i++)
    for (let j = i + 1; j < parts.length; j++)
      if (collisionPair(parts, i, j, target, tol, settings))
        collisions.push({ a: "p" + (i + 1), b: "p" + (j + 1), progress: 1 });
  if (collisions.length) {
    failed = true;
    messages.push("最终姿态存在纸面穿插或未声明的共面重叠");
  }
  if (settings.allowCoplanarContact) {
    const contacts: string[] = [];
    for (let i = 0; i < parts.length; i++)
      for (let j = i + 1; j < parts.length; j++)
        if (
          zeroThicknessContact(parts, i, j, tol, angleTol) &&
          parts[i].triangles.some((a) =>
            parts[j].triangles.some((b) => coplanarOverlap(a, b, tol)),
          )
        )
          contacts.push("p" + (i + 1) + "/p" + (j + 1));
    messages.push(
      "零厚度模式：允许共面贴合，仍检查真正穿透；不包含纸厚与制造验证",
    );
    if (contacts.length) messages.push("共面贴合：" + contacts.join("、"));
  }
  const surfaceClosed = surfaceCertificate(parts, target, tol);
  if (target.kind !== "other" && !surfaceClosed)
    messages.push("尚未证明目标盒型所需的外表面完整围合");
  const process: FormationReport["process"] = {
    status: "passed",
    evaluations: 0,
    certified: 0,
    unresolved: 0,
  };
  // Each interval belongs to one sequential hinge stage. Motion bounds use a
  // rigid subtree rotating around that hinge, rather than sampled-frame claims.
  const cache = new Map<
    number,
    { state: ReturnType<typeof closure>; parts: ReturnType<typeof worldParts> }
  >();
  const sample = (t: number) => {
    let q = cache.get(t);
    if (!q) {
      q = { state: closure(s, c, ctx, t), parts: [] };
      q.parts = worldParts(q.state);
      if (cache.size >= 32) cache.delete(cache.keys().next().value!);
      cache.set(t, q);
      process.evaluations++;
    }
    return q;
  };
  const motion = (hinge: number) =>
    ctx.parents.map((_, i) => {
      let at = i;
      while (at !== ctx.root) {
        if (ctx.hinges[at] === hinge) return true;
        at = ctx.parents[at];
      }
      return false;
    });
  const interval = (
    a: number,
    b: number,
    stage: number,
    depth: number,
  ): void => {
    if (process.status === "failed") return;
    if (
      performance.now() > deadline ||
      process.evaluations >= settings.maxEvaluations
    ) {
      process.unresolved++;
      return;
    }
    const t = (a + b) / 2,
      q = sample(t),
      hIndex = +c.sequence[stage].slice(1) - 1,
      moving = motion(hIndex),
      h = s.creases[hIndex],
      movingChild = ctx.hinges.findIndex((i) => i === hIndex),
      parent = movingChild >= 0 ? ctx.parents[movingChild] : ctx.root,
      A = v(h.a).applyMatrix4(q.state.pose[parent].matrix),
      B = v(h.b).applyMatrix4(q.state.pose[parent].matrix),
      axis = B.clone().sub(A).normalize(),
      rate = s.folding?.lockedCreases.includes(h.id)
        ? 0
        : ((Math.abs(c.hinges.find((h) => h.id === "h" + (hIndex + 1))!.angle) *
            Math.PI) /
            180) *
          c.sequence.length,
      theta = (rate * (b - a)) / 2;
    const radius = q.parts.map((part) =>
        Math.max(
          0,
          ...part.rings
            .flat()
            .map((p) => p.clone().sub(A).cross(axis).length()),
        ),
      ),
      bound = radius.map((r, i) => (moving[i] ? r * theta : 0));
    let uncertain =
      rate > 0 && ctx.hinges.filter((i) => i === hIndex).length > 1;
    if (q.state.maxPosition > tol || q.state.maxAngle > angleTol) {
      process.status = "failed";
      messages.push("折叠过程破坏闭环连接，进度 " + (t * 100).toFixed(1) + "%");
      return;
    }
    if (
      (q.state.maxPosition + Math.max(...bound) * 2 > tol ||
        q.state.maxAngle + ((theta * 180) / Math.PI) * 2 > angleTol) &&
      ctx.topology.graph.reduce((n, e) => n + e.length, 0) / 2 >
        ctx.topology.pieces.length - 1
    )
      uncertain = true;
    for (let i = 0; i < q.parts.length; i++)
      for (let j = i + 1; j < q.parts.length; j++) {
        if (collisionPair(q.parts, i, j, target, tol, settings)) {
          collisions.push({ a: "p" + (i + 1), b: "p" + (j + 1), progress: t });
          process.status = "failed";
          return;
        }
        if (moving[i] === moving[j] || rate === 0) continue;
        const shared = ctx.topology.graph[i].find(
          (e) => e.to === j && ctx.byId.get(e.c.id) === hIndex,
        );
        if (shared) {
          const sides = [i, j].map((k) =>
            ctx.topology.pieces[k][0].map((p) => cross(h.a, h.b, p)),
          );
          if (
            sides.every(
              (xs) => xs.every((x) => x >= -1e-5) || xs.every((x) => x <= 1e-5),
            ) &&
            Math.max(
              Math.abs(q.state.angles[hIndex]) + (theta * 180) / Math.PI,
              0,
            ) <
              180 - 1e-6
          )
            continue;
        }
        const projectRange = (k: number) => {
          const vals = q.parts[k].rings.flat().map((p) => p.dot(axis));
          return [Math.min(...vals), Math.max(...vals)];
        };
        const ri = projectRange(i),
          rj = projectRange(j);
        // Projection along a fixed rotation axis is invariant for the moving
        // subtree. Boundary-only contact on that axis cannot become penetration.
        if (ri[1] <= rj[0] + 1e-9 || rj[1] <= ri[0] + 1e-9) continue;
        if (
          oneSidedRotation(
            q.parts[moving[i] ? i : j],
            q.parts[moving[i] ? j : i],
            A,
            axis,
            theta,
          )
        )
          continue;
        const limit = bound[i] + bound[j];
        if (boxDistance(q.parts[i].box, q.parts[j].box) > limit + tol) continue;
        let distance = Infinity;
        outer: for (const tx of q.parts[i].triangles)
          for (const ty of q.parts[j].triangles) {
            distance = Math.min(distance, triangleDistance(tx, ty));
            if (distance <= limit + tol) break outer;
          }
        if (distance <= limit + tol) uncertain = true;
      }
    if (!uncertain) {
      process.certified++;
      return;
    }
    if (depth >= settings.maxDepth) {
      process.unresolved++;
      return;
    }
    interval(a, t, stage, depth + 1);
    interval(t, b, stage, depth + 1);
  };
  if (!failed)
    for (let stage = 0; stage < c.sequence.length; stage++) {
      const a = stage / c.sequence.length,
        b = (stage + 1) / c.sequence.length;
      for (const at of [a, b]) {
        const q = sample(at);
        if (q.state.maxPosition > tol || q.state.maxAngle > angleTol) {
          process.status = "failed";
          break;
        }
        for (let i = 0; i < q.parts.length; i++)
          for (let j = i + 1; j < q.parts.length; j++)
            if (collisionPair(q.parts, i, j, target, tol, settings)) {
              collisions.push({
                a: "p" + (i + 1),
                b: "p" + (j + 1),
                progress: at,
              });
              process.status = "failed";
            }
      }
      if ((process.status as string) === "failed") break;
      interval(a, b, stage, 0);
      if (process.status === "failed") break;
    }
  if (failed) {
    process.status = "not_checked";
    messages.push("终态检查未通过，未继续过程检查");
  } else if (process.status !== "failed" && process.unresolved)
    process.status = "unknown";
  if (process.status === "failed") {
    failed = true;
    if (!messages.some((m) => m.includes("过程")))
      messages.push("折叠过程检测失败，请调整折叠顺序或角度");
  } else if (process.status === "unknown")
    messages.push(
      "过程检查达到计算或细分上限，未能排除所有碰撞，不能标记为通过",
    );
  const defined =
    target.kind !== "other"
      ? surfaceClosed
      : !!target.complete &&
        (target.edgePairs.length > 0 ||
          target.contacts.length > 0 ||
          Object.keys(target.angles).length > 0 ||
          target.dimensions.some((n) => n !== null));
  if (!defined) messages.push("缺少完整成型目标，只能作为候选");
  return {
    basis: formationSignature(s),
    candidateBasis: candidateBasis(c, target, settings),
    status: failed
      ? "failed"
      : defined && process.status === "passed"
        ? "satisfied"
        : "pending",
    maxPosition: Math.max(final.maxPosition, targetPosition),
    maxAngle: Math.max(final.maxAngle, targetAngle),
    worstConnection: final.worstConnection,
    collisions,
    process,
    messages,
    dimensions,
    surfaceClosed,
    iterations,
  };
}
export function localCandidates(
  s: Sheet,
  target: FormationTarget,
  settings: FormationSettings,
) {
  const topology = validateFormationInputs(s, target, settings),
    seeds = [90, -90, 0, 180],
    results: { candidate: FormationCandidate; report: FormationReport }[] = [];
  const baseIndex = +target.base.slice(1) - 1,
    baseEdges = new Set(topology.graph[baseIndex].map((e) => e.c.id));
  for (let seedIndex = 0; seedIndex < 4; seedIndex++) {
    const hinges = s.creases.map((h, i) => {
      const current = signed(s, i),
        locked = s.folding?.lockedCreases.includes(h.id);
      const angle = locked
        ? current
        : (target.angles["h" + (i + 1)] ??
          (seedIndex === 2
            ? Math.abs(current) > 1
              ? current
              : baseEdges.has(h.id)
                ? 90
                : 0
            : seedIndex === 3
              ? baseEdges.has(h.id)
                ? 90
                : 180
              : seeds[seedIndex]));
      return {
        id: "h" + (i + 1),
        angle,
        reason: locked
          ? "保留锁定角度"
          : target.angles["h" + (i + 1)] !== undefined
            ? "用户指定目标角度"
            : "本地几何候选，可手动修正",
      };
    });
    const c: FormationCandidate = {
      name: ["正向围合", "反向围合", "保留当前 / 开口", "盖舌翻折"][seedIndex],
      kind: seedIndex === 2 ? "open" : "closed",
      base: target.base,
      confidence: 0,
      summary: "固定面 " + target.base + "；以闭环、尺寸和配对条件优化折角",
      hinges,
      sequence: hinges.map((h) => h.id),
      assumptions: ["局部数值搜索不保证找到所有可行解；结果以检查报告为准"],
    };
    const depth = (id: string) => {
      const h = s.creases[+id.slice(1) - 1].id;
      const ctx = context(s, c);
      const child = ctx.hinges.findIndex((i) => s.creases[i]?.id === h);
      if (child < 0) return 999;
      let d = 0,
        at = child;
      while (at !== ctx.root) {
        at = ctx.parents[at];
        d++;
      }
      return d;
    };
    c.sequence.sort((a, b) => depth(a) - depth(b));
    const solved = solveCandidate(s, c, target, settings),
      report = checkCandidate(
        s,
        solved.candidate,
        target,
        settings,
        solved.iterations,
      );
    if (solved.limited) report.messages.push("求解达到迭代或时间上限");
    results.push({ candidate: solved.candidate, report });
  }
  const seenCandidates = new Set<string>();
  const distinct = results.filter((item) => {
    const key = JSON.stringify([
      item.candidate.hinges.map((h) => [h.id, Number(h.angle.toFixed(3))]),
      item.candidate.sequence,
    ]);
    if (seenCandidates.has(key)) return false;
    seenCandidates.add(key);
    return true;
  });
  return distinct.sort(
    (a, b) =>
      ({ satisfied: 0, pending: 1, failed: 2 })[a.report.status] -
        { satisfied: 0, pending: 1, failed: 2 }[b.report.status] ||
      a.report.maxPosition - b.report.maxPosition,
  );
}

/** Bounded local repair. Never changes source material or user locked angles. */
export function repairCandidate(
  s: Sheet,
  input: FormationCandidate,
  target: FormationTarget,
  settings: FormationSettings,
) {
  validateFormationInputs(s, target, settings);
  validateCandidate(s, input, target);
  const deadline = performance.now() + 5000;
  const quick = {
    ...settings,
    maxEvaluations: Math.min(settings.maxEvaluations, 80),
    maxDepth: Math.min(settings.maxDepth, 5),
  };
  const score = (r: FormationReport) => [
    r.status === "failed" ? 1 : 0,
    Math.max(0, r.maxPosition / settings.positionTolerance - 1) +
      Math.max(0, r.maxAngle / settings.angleTolerance - 1),
    r.collisions.filter((c) => c.progress === 1).length,
    r.process.status === "failed" ? 1 : 0,
    r.collisions.length,
    r.status === "satisfied" ? 0 : 1,
  ];
  const better = (a: FormationReport, b: FormationReport) => {
    const x = score(a),
      y = score(b);
    for (let i = 0; i < x.length; i++)
      if (Math.abs(x[i] - y[i]) > 1e-6) return x[i] < y[i];
    return false;
  };
  let candidate = structuredClone(input),
    report = checkCandidate(
      s,
      candidate,
      target,
      quick,
      0,
      performance.now() + 250,
    ),
    attempts = 0;
  const tryCandidate = (trial: FormationCandidate) => {
    if (performance.now() > deadline || attempts >= 40) return;
    attempts++;
    const solved = solveCandidate(
      s,
      trial,
      target,
      quick,
      Math.min(deadline, performance.now() + 120),
    );
    const next = checkCandidate(
      s,
      solved.candidate,
      target,
      quick,
      solved.iterations,
      Math.min(deadline, performance.now() + 200),
    );
    if (better(next, report)) {
      candidate = solved.candidate;
      report = next;
    }
  };
  for (const h of input.hinges) {
    const index = +h.id.slice(1) - 1;
    if (
      s.folding?.lockedCreases.includes(s.creases[index].id) ||
      target.angles[h.id] !== undefined
    )
      continue;
    for (const angle of [-h.angle, 90, -90, 0, 180]) {
      if (Math.abs(angle - h.angle) < 1e-6) continue;
      const trial = structuredClone(candidate);
      trial.hinges.find((x) => x.id === h.id)!.angle = angle;
      tryCandidate(trial);
    }
  }
  const reverse = structuredClone(candidate);
  reverse.sequence.reverse();
  tryCandidate(reverse);
  // Recheck with full user settings; search reports are never applied as certificates.
  report = checkCandidate(s, candidate, target, settings);
  report.messages.push(
    "自动修复尝试 " +
      attempts +
      " 个局部方案；保留材料、切口和锁角，未修改工程。未通过项仍需手动修正。",
  );
  candidate.hinges.forEach((h) => {
    const old = input.hinges.find((x) => x.id === h.id)!;
    if (Math.abs(h.angle - old.angle) > 1e-6)
      report.messages.push(
        h.id + "：" + old.angle.toFixed(2) + "° → " + h.angle.toFixed(2) + "°",
      );
  });
  return { candidate, report };
}
