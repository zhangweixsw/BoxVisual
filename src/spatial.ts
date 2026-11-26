import * as THREE from "three";
import type { Project, Sheet, Selection, V2, V3 } from "./model";
import {
  compilePanels,
  panels,
  sheetMatrix,
  contains,
  nearestEdge,
  centroid,
} from "./geometry";
import { edgeEntity, faceEntities } from "./cad";
import { vertices } from "./editor";
import { qrSolve } from "./qr";

export type SpatialKind =
  | "fixed"
  | "parallel"
  | "perpendicular"
  | "angle"
  | "coincident"
  | "center"
  | "distance"
  | "axisDistance"
  | "axisParallel"
  | "coplanar";
export interface SpatialRef {
  sheetId: string;
  kind: "vertex" | "edge" | "face";
  entityId: string;
}
export interface SpatialConstraint {
  id: string;
  name: string;
  kind: SpatialKind;
  a: SpatialRef;
  b?: SpatialRef;
  axis: "x" | "y" | "z";
  value: number;
  enabled: boolean;
  fixedPoints?: V3[];
}
export const spatialLabels: Record<SpatialKind, string> = {
  fixed: "固定 / 锁定",
  parallel: "平行",
  perpendicular: "垂直",
  angle: "夹角",
  coincident: "重合 / 共线",
  center: "轴向居中",
  distance: "中心距离",
  axisDistance: "轴向距离",
  axisParallel: "沿世界轴",
  coplanar: "共面 / 面间距",
};
export function selectedSpatialRef(
  s: Sheet,
  sel: Selection,
): SpatialRef | undefined {
  if (sel.mode === "edge" && sel.edges[0])
    return {
      sheetId: s.id,
      kind: "edge",
      entityId: edgeEntity(s, sel.edges[0]).id,
    };
  if (sel.mode === "point" && sel.points[0]?.id)
    return { sheetId: s.id, kind: "vertex", entityId: sel.points[0].id };
  if (sel.mode === "face" && sel.faceId)
    return { sheetId: s.id, kind: "face", entityId: sel.faceId };
}
export function spatialOptions(s: Sheet): { label: string; ref: SpatialRef }[] {
  const r = (kind: SpatialRef["kind"], entityId: string): SpatialRef => ({
    sheetId: s.id,
    kind,
    entityId,
  });
  return [
    ...vertices(s)
      .filter((v) => v.ref.id)
      .map((v, i) => ({ label: `点 P${i + 1}`, ref: r("vertex", v.ref.id!) })),
    ...[
      ...(s.topology?.edges || [])
        .filter((e) => !e.curved)
        .map((e, i) => ({ label: `边 E${i + 1}`, ref: r("edge", e.id) })),
      ...s.creases.map((c, i) => ({
        label: `折痕 C${i + 1}`,
        ref: r("edge", c.id),
      })),
    ],
    ...faceEntities(s).map((f) => ({
      label: `面 F${f.index + 1}`,
      ref: r("face", f.id),
    })),
  ];
}
interface EntityGeometry {
  point: THREE.Vector3;
  points: THREE.Vector3[];
  direction?: THREE.Vector3;
}
type Compiled = ReturnType<typeof compilePanels>;
function descriptor(s: Sheet, ref: SpatialRef, compiled: Compiled) {
  const indexOf = (p: V2) =>
    compiled.pieces.findIndex(
      (poly) =>
        contains(p, poly) ||
        poly.some((r) => nearestEdge(p, r).distance < 1e-5),
    );
  if (ref.kind === "face") {
    const f = faceEntities(s).find((f) => f.id === ref.entityId);
    if (!f) throw Error("引用面已分裂或消失，请重新拾取");
    return {
      index: f.index,
      points: f.polygon[0],
      center: centroid(f.polygon),
      face: true,
    };
  }
  let points: V2[];
  if (ref.kind === "edge") {
    const e = edgeEntity(
      s,
      s.creases.some((c) => c.id === ref.entityId)
        ? { kind: "crease", id: ref.entityId }
        : { kind: "boundary", ring: 0, index: 0, id: ref.entityId },
    );
    if (e.curved) throw Error("方向约束需要直边；曲线请使用其中心或直线参考");
    points = [e.a, e.b];
  } else {
    const v = vertices(s).find((v) => v.ref.id === ref.entityId);
    if (!v) throw Error("引用点已消失，请重新拾取");
    points = [v.point];
  }
  const center: V2 = [
    points.reduce((a, p) => a + p[0], 0) / points.length,
    points.reduce((a, p) => a + p[1], 0) / points.length,
  ];
  const index = indexOf(center);
  if (index < 0) throw Error("引用已失效，请重新拾取");
  return { index, points, center, face: false };
}
function entity(
  s: Sheet,
  d: ReturnType<typeof descriptor>,
  matrices: THREE.Matrix4[],
): EntityGeometry {
  const m = sheetMatrix(s).multiply(matrices[d.index]);
  const transform = (p: V2) => new THREE.Vector3(p[0], 0, p[1]).applyMatrix4(m);
  const points = d.points.map(transform),
    point = transform(d.center);
  const direction = d.face
    ? new THREE.Vector3(0, 1, 0).transformDirection(m)
    : points.length === 2
      ? points[1].clone().sub(points[0]).normalize()
      : undefined;
  return { points, point, direction };
}
export function spatialGeometry(p: Project, r: SpatialRef): EntityGeometry {
  const s = p.sheets.find((s) => s.id === r.sheetId);
  if (!s) throw Error("约束对象已删除，请先解除引用");
  const compiled = compilePanels(s);
  return entity(
    s,
    descriptor(s, r, compiled),
    panels(s, 1, compiled).panels.map((p) => p.matrix),
  );
}
function validatePair(c: SpatialConstraint) {
  if (["fixed", "axisParallel"].includes(c.kind) && c.b)
    throw Error("固定和世界轴约束不需要第二个参考实体");
  const directional = [
    "parallel",
    "perpendicular",
    "angle",
    "axisParallel",
  ].includes(c.kind);
  if (
    directional &&
    (c.a.kind === "vertex" ||
      (c.b?.kind === "vertex" && c.kind !== "axisParallel"))
  )
    throw Error("点没有方向；请改用重合、居中或距离约束");
  if (c.kind !== "fixed" && c.kind !== "axisParallel" && !c.b)
    throw Error("请选择参考点、边或面");
  if (
    c.b &&
    c.a.sheetId === c.b.sheetId &&
    c.a.kind === c.b.kind &&
    c.a.entityId === c.b.entityId
  )
    throw Error("目标与参考不能是同一实体");
  if (c.kind === "angle" && c.a.kind !== c.b?.kind)
    throw Error("夹角请选择两条直边或两个面；线面可使用平行或垂直");
  if (c.kind === "coplanar" && (c.a.kind !== "face" || c.b?.kind !== "face"))
    throw Error("共面和面间距需要两个面");
  if (!Number.isFinite(c.value) || Math.abs(c.value) > 100000)
    throw Error("约束数值无效");
  if (c.kind === "angle" && (c.value < 0 || c.value > 180))
    throw Error("夹角范围为 0–180°");
  if (c.kind === "distance" && c.value < 0) throw Error("中心距离不能为负数");
}
function rows(c: SpatialConstraint, a: EntityGeometry, b?: EntityGeometry) {
  const v = (q: THREE.Vector3) => q.toArray();
  const axis = new THREE.Vector3(
    ...((c.axis === "x"
      ? [1, 0, 0]
      : c.axis === "y"
        ? [0, 1, 0]
        : [0, 0, 1]) as V3),
  );
  if (c.kind === "fixed") {
    if (!c.fixedPoints || c.fixedPoints.length !== a.points.length)
      throw Error("固定实体的拓扑已变化，请解除并重新固定");
    return a.points.flatMap((p, i) =>
      v(p.clone().sub(new THREE.Vector3(...c.fixedPoints![i]))),
    );
  }
  if (c.kind === "axisParallel")
    return v(a.direction!.clone().cross(axis).multiplyScalar(100));
  const offset = a.point.clone().sub(b!.point),
    da = a.direction,
    db = b!.direction;
  if (c.kind === "center" || c.kind === "axisDistance")
    return [offset.dot(axis) - (c.kind === "center" ? 0 : c.value)];
  if (c.kind === "distance") return [offset.length() - c.value];
  const mixed = c.a.kind !== c.b!.kind;
  if (c.kind === "parallel" || c.kind === "perpendicular") {
    const cross = (c.kind === "parallel") !== mixed;
    return cross
      ? v(da!.clone().cross(db!).multiplyScalar(100))
      : [da!.dot(db!) * 100];
  }
  if (c.kind === "angle")
    return [(da!.dot(db!) - Math.cos(THREE.MathUtils.degToRad(c.value))) * 100];
  if (c.kind === "coplanar")
    return [
      ...v(da!.clone().cross(db!).multiplyScalar(100)),
      offset.dot(db!) - c.value,
    ];
  // Coincidence follows the entity's geometry: point/point, point/line,
  // point/plane, line/line, line/plane or plane/plane.
  if (!da && !db) return v(offset);
  if (!da || !db) {
    const d = (da || db)!,
      kind = da ? c.a.kind : c.b!.kind;
    return kind === "face" ? [offset.dot(d)] : v(offset.clone().cross(d));
  }
  if (c.a.kind === "face" && c.b!.kind === "face")
    return [...v(da.clone().cross(db).multiplyScalar(100)), offset.dot(db)];
  if (mixed) {
    const n = c.a.kind === "face" ? da : db,
      l = c.a.kind === "edge" ? da : db;
    return [n.dot(l) * 100, offset.dot(n)];
  }
  return [
    ...v(da.clone().cross(db).multiplyScalar(100)),
    ...v(offset.clone().cross(db)),
  ];
}

/** Solve rigid poses and hinges together. Material coordinates never change.
 * Same-sheet relationships keep the current root face; cross-sheet targets can
 * move as rigid objects. References move only if they are also explicit targets.
 * Mutations are staged on a clone and applied only after all checks pass. */
export function applySpatialConstraints(project: Project): Project {
  const cs = (project.spatialConstraints || []).filter((c) => c.enabled);
  if (!cs.length) return project;
  if (cs.length > 128) throw Error("最多支持 128 个活动三维约束");
  const work = structuredClone(project),
    cache = new Map<string, { s: Sheet; c: Compiled }>();
  for (const c of cs) {
    try {
      validatePair(c);
    } catch (e) {
      throw Error(c.name + "：" + (e as Error).message);
    }
    for (const ref of [c.a, c.b].filter(Boolean) as SpatialRef[]) {
      const s = work.sheets.find((s) => s.id === ref.sheetId);
      if (!s) throw Error(c.name + "：引用对象已删除，请先解除约束");
      if (work.attachments.some((a) => a.a === s.id || a.b === s.id))
        throw Error(
          c.name + "：请先解除该对象的旧粘接/插接装配，再使用三维约束",
        );
      if (!cache.has(s.id)) cache.set(s.id, { s, c: compilePanels(s) });
    }
  }
  const refs = new Map<string, ReturnType<typeof descriptor>>(),
    key = (r: SpatialRef) => [r.sheetId, r.kind, r.entityId].join("|");
  for (const c of cs)
    for (const r of [c.a, c.b].filter(Boolean) as SpatialRef[]) {
      const at = cache.get(r.sheetId)!;
      try {
        refs.set(key(r), descriptor(at.s, r, at.c));
      } catch (e) {
        throw Error(c.name + "：" + (e as Error).message);
      }
    }
  const targets = new Set(cs.map((c) => c.a.sheetId)),
    poseTargets = new Set(
      cs
        .filter(
          (c) =>
            (c.b && c.a.sheetId !== c.b.sheetId) ||
            (c.kind === "axisParallel" &&
              !cache.get(c.a.sheetId)!.s.creases.length),
        )
        .map((c) => c.a.sheetId),
    );
  const hingeTargets = new Set(
    cs
      .filter((c) => !c.b || c.a.sheetId === c.b.sheetId)
      .map((c) => c.a.sheetId),
  );
  const rotates = new Set(
    cs
      .filter(
        (c) =>
          [
            "parallel",
            "perpendicular",
            "angle",
            "coplanar",
            "axisParallel",
          ].includes(c.kind) ||
          (c.kind === "coincident" &&
            c.a.kind !== "vertex" &&
            c.b?.kind !== "vertex"),
      )
      .map((c) => c.a.sheetId),
  );
  const vars: {
    initial: number;
    set: (n: number) => void;
    angular: boolean;
    crease?: boolean;
  }[] = [];
  for (const { s } of cache.values())
    if (targets.has(s.id)) {
      if (hingeTargets.has(s.id))
        for (const c of s.creases)
          if (!s.folding?.lockedCreases.includes(c.id))
            vars.push({
              initial:
                THREE.MathUtils.degToRad(c.angle) *
                (c.direction === "valley" ? 1 : -1),
              angular: true,
              crease: true,
              set: (n) => {
                c.angle = THREE.MathUtils.radToDeg(Math.abs(n));
                c.direction = n < 0 ? "mountain" : "valley";
              },
            });
      if (poseTargets.has(s.id))
        for (let i = 0; i < 3; i++) {
          vars.push({
            initial: s.position[i],
            angular: false,
            set: (n) => {
              s.position[i] = n;
            },
          });
          if (rotates.has(s.id))
            vars.push({
              initial: THREE.MathUtils.degToRad(s.rotation[i]),
              angular: true,
              set: (n) => {
                s.rotation[i] = THREE.MathUtils.radToDeg(n);
              },
            });
        }
    }
  if (vars.length > 96)
    throw Error("约束求解自由度超过 96，请分组约束或锁定部分折痕");
  const rest = vars.map((v) => v.initial);
  const evaluate = (x: number[]) => {
    vars.forEach((v, i) => v.set(x[i]));
    const matrices = new Map(
      [...cache].map(([id, { s, c }]) => [
        id,
        panels(s, 1, c).panels.map((p) => p.matrix),
      ]),
    );
    const get = (r: SpatialRef) =>
      entity(
        cache.get(r.sheetId)!.s,
        refs.get(key(r))!,
        matrices.get(r.sheetId)!,
      );
    const groups = cs.map((c) => rows(c, get(c.a), c.b ? get(c.b) : undefined));
    const closure: number[] = [];
    for (const [id, { c }] of cache)
      for (let a = 0; a < c.graph.length; a++)
        for (const link of c.graph[a])
          if (a < link.to) {
            for (const p of [link.c.a, link.c.b])
              closure.push(
                ...new THREE.Vector3(p[0], 0, p[1])
                  .applyMatrix4(matrices.get(id)![a])
                  .sub(
                    new THREE.Vector3(p[0], 0, p[1]).applyMatrix4(
                      matrices.get(id)![link.to],
                    ),
                  )
                  .toArray(),
              );
          }
    return {
      groups,
      closure,
      r: [
        ...groups.flat(),
        ...closure.map((v) => v * 100),
        ...x.map((v, i) => (v - rest[i]) * 1e-6),
      ],
    };
  };
  const valid = (e: ReturnType<typeof evaluate>) =>
    e.groups.every((r) => r.every((v) => Math.abs(v) < 1e-5)) &&
    e.closure.every((v) => Math.abs(v) < 1e-6);
  const cost = (r: number[]) => r.reduce((v, n) => v + n * n, 0);
  let best = [...rest],
    bestCost = cost(evaluate(rest).r),
    solved = evaluate(rest);
  const deadline = performance.now() + 4000;
  // Small angular starts handle parallel/flat singular configurations.
  const seeds = [
    rest,
    rest.map((v, i) => v + (vars[i].angular ? 0.05 : 0)),
    rest.map((v, i) => v - (vars[i].angular ? 0.05 : 0)),
  ];
  for (const seed of seeds) {
    if (valid(solved)) break;
    let x = [...seed],
      e = evaluate(x),
      value = cost(e.r),
      damping = 0.01;
    for (let iteration = 0; iteration < 90 && vars.length; iteration++) {
      if (performance.now() > deadline)
        throw Error(
          "三维约束求解超时；请减少活动约束或锁定部分折痕，模型未改变",
        );
      const columns = x.map((_, j) => {
        const y = [...x];
        const h = vars[j].angular ? 1e-5 : 1e-3;
        y[j] += h;
        const next = evaluate(y).r;
        return next.map((v, i) => (v - e.r[i]) / h);
      });
      const matrix = e.r.map((_, i) => columns.map((c) => c[i]));
      for (let j = 0; j < x.length; j++)
        matrix.push(x.map((_, k) => (j === k ? Math.sqrt(damping) : 0)));
      const step = qrSolve(matrix, [...e.r.map((v) => -v), ...x.map(() => 0)]);
      const trial = x.map(
        (v, i) =>
          v +
          Math.max(
            vars[i].angular ? -0.3 : -100,
            Math.min(vars[i].angular ? 0.3 : 100, step[i]),
          ),
      );
      // Creases stay within one full fold. Object orientation may wrap freely.
      for (let i = 0; i < vars.length; i++)
        if (vars[i].crease)
          trial[i] = THREE.MathUtils.clamp(trial[i], -Math.PI, Math.PI);
      const ne = evaluate(trial),
        nv = cost(ne.r);
      if (nv < value) {
        x = trial;
        e = ne;
        value = nv;
        damping = Math.max(1e-9, damping * 0.4);
      } else damping = Math.min(1e9, damping * 8);
      if (value < bestCost) {
        best = [...x];
        bestCost = value;
        solved = e;
      }
      if (valid(solved) || damping >= 1e9) break;
    }
  }
  solved = evaluate(best);
  if (!valid(solved)) {
    const names = cs
      .filter((_, i) => solved.groups[i].some((v) => Math.abs(v) >= 1e-5))
      .map((c) => c.name);
    throw Error(
      "三维约束冲突或当前折痕无法达到：" +
        (names.join("、") || "纸面连接闭合") +
        "；请更换固定面、解除角度锁定或停用冲突约束。已保留原模型",
    );
  }
  // Persist evaluated angles in history, including parameter-worker rebuilds.
  for (const { s } of cache.values()) {
    if (s.cad)
      for (const c of s.creases) {
        const f = s.cad.features.find(
          (f) =>
            (f.kind === "extrude" && f.hingeId === c.id) ||
            (f.kind === "crease" && f.crease.id === c.id),
        );
        if (f?.kind === "extrude")
          f.angle = c.angle * (c.direction === "valley" ? 1 : -1);
        else if (f?.kind === "crease") f.crease = structuredClone(c);
        else {
          const base = s.cad.base.creases.find((v) => v.id === c.id);
          if (base) Object.assign(base, c);
        }
      }
    const target = project.sheets.find((v) => v.id === s.id)!;
    Object.assign(target, s);
  }
  return project;
}
