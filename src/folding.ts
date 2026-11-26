import * as THREE from "three";
import type { Sheet, V2, V3, Polygon, Selection } from "./model";
import {
  compilePanels,
  panels,
  contains,
  nearestEdge,
  centroid,
  sheetMatrix,
  materialPoint,
} from "./geometry";
import { qrSolve } from "./qr";

export interface FoldMoveResult {
  sheet: Sheet;
  actual: V3;
  remaining: number;
  limited: boolean;
}
export function fixedPanel(s: Sheet) {
  const c = compilePanels(s);
  return { ...panels(s, 1, c).panels[c.root], index: c.root };
}
export function paperFacePoint(poly: Polygon): V2 {
  const center = centroid(poly);
  if (contains(center, poly)) return center;
  for (let i = 0; i < poly[0].length; i++) {
    const a = poly[0][i],
      b = poly[0][(i + 1) % poly[0].length],
      d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (const sign of [-1, 1]) {
      const p: V2 = [
        (a[0] + b[0]) / 2 - ((sign * (b[1] - a[1])) / d) * 0.001,
        (a[1] + b[1]) / 2 + ((sign * (b[0] - a[0])) / d) * 0.001,
      ];
      if (contains(p, poly)) return p;
    }
  }
  throw Error("该面没有可用的固定区域");
}
/** Change the fixed face without changing the current pose or unfolded pattern. */
export function fixPaperFace(s: Sheet, point: V2, fold: number): Sheet {
  if (Math.abs(fold - 1) > 1e-6)
    throw Error("请先将折叠进度设为 100%，再更换固定面");
  const face = panels(s, fold).panels.find((p) => contains(point, p.polygon));
  if (!face) throw Error("请在纸面的实心区域选择固定面");
  const out = structuredClone(s),
    world = sheetMatrix(s).multiply(face.matrix);
  const position = new THREE.Vector3(),
    rotation = new THREE.Quaternion(),
    scale = new THREE.Vector3();
  world.decompose(position, rotation, scale);
  const angles = new THREE.Euler().setFromQuaternion(rotation);
  out.anchor = paperFacePoint(face.polygon);
  out.position = position.toArray();
  out.rotation = [angles.x, angles.y, angles.z].map(
    THREE.MathUtils.radToDeg,
  ) as V3;
  return out;
}

/** Rigid paper inverse kinematics. Only crease angles may change. */
export function moveFoldedPaper(
  s: Sheet,
  points: V2[],
  delta: V3,
  fold: number,
): FoldMoveResult {
  if (!delta.every(Number.isFinite)) throw Error("位移必须是有效数字");
  return fitFoldedPaper(
    s,
    points,
    points.map((p) =>
      materialPoint(s, p, fold)
        .add(new THREE.Vector3(...delta))
        .toArray(),
    ),
    fold,
  );
}
/** Rotate a material selection in world space by changing hinges only. */
export function rotateFoldedPaper(
  s: Sheet,
  points: V2[],
  rotation: THREE.Quaternion,
  center: THREE.Vector3,
  fold: number,
): FoldMoveResult {
  if (
    ![
      rotation.x,
      rotation.y,
      rotation.z,
      rotation.w,
      ...center.toArray(),
    ].every(Number.isFinite)
  )
    throw Error("旋转参数无效");
  if (points.length < 2) throw Error("请选边或面旋转；单个点没有旋转方向");
  return fitFoldedPaper(
    s,
    points,
    points.map((p) =>
      materialPoint(s, p, fold)
        .sub(center)
        .applyQuaternion(rotation)
        .add(center)
        .toArray(),
    ),
    fold,
  );
}
function fitFoldedPaper(
  s: Sheet,
  points: V2[],
  desiredWorld: V3[],
  fold: number,
): FoldMoveResult {
  return createFoldSession(s, points, fold).fit(desiredWorld);
}
export interface FoldOptions {
  preview?: boolean;
}
/** Immutable material topology for one gesture. Warm poses never accumulate the
 * requested delta: every goal is evaluated against the original paper. */
export function createFoldSession(s: Sheet, points: V2[], fold: number) {
  if (Math.abs(fold - 1) > 1e-6)
    throw Error("折纸联动前请将底部折叠进度设为 100%");
  if (!s.creases.length)
    throw Error("这张纸没有折痕；请先加折痕，或切换对象模式移动整张纸");
  if (!points.length) throw Error("请先选择需要移动的边、点或面");
  const work = structuredClone(s),
    compiled = compilePanels(work);
  const locks = new Set(s.folding?.lockedCreases || []);
  if (work.creases.every((c) => locks.has(c.id)))
    throw Error("所有折痕角度均已锁定，请先解除需要联动的折痕锁定");
  const parents = new Map<number, { from: number; id: string }>(),
    seen = new Set([compiled.root]),
    todo = [compiled.root];
  while (todo.length) {
    const at = todo.shift()!;
    for (const link of compiled.graph[at])
      if (!seen.has(link.to)) {
        seen.add(link.to);
        parents.set(link.to, { from: at, id: link.c.id });
        todo.push(link.to);
      }
  }
  const count = compiled.graph.reduce((n, ls) => n + ls.length, 0) / 2,
    influencing = new Set<string>();
  for (const p of points) {
    let at = compiled.pieces.findIndex(
      (poly) =>
        contains(p, poly) ||
        poly.some((r) => nearestEdge(p, r).distance < 1e-5),
    );
    while (parents.has(at)) {
      const parent = parents.get(at)!;
      influencing.add(parent.id);
      at = parent.from;
    }
  }
  const variables = work.creases.filter(
    (c) =>
      !locks.has(c.id) &&
      (count >= compiled.pieces.length || influencing.has(c.id)),
  );
  if (!variables.length)
    throw Error("选区属于固定面，或连接的折痕已锁定；请更换固定面或解除锁定");
  const rest = variables.map(
    (c) =>
      THREE.MathUtils.degToRad(c.angle) * (c.direction === "valley" ? 1 : -1),
  );
  const world = sheetMatrix(work),
    localPoint = (p: V2) => new THREE.Vector3(p[0], 0, p[1]);
  const targets = points.map((p) => {
    const index = compiled.pieces.findIndex(
      (poly) =>
        contains(p, poly) ||
        poly.some((r) => nearestEdge(p, r).distance < 1e-5),
    );
    if (index < 0) throw Error("选择引用已失效，请重新选边");
    return { p, index };
  });
  const links: { a: number; b: number; point: V2 }[] = [];
  for (let a = 0; a < compiled.graph.length; a++)
    for (const { to: b, c } of compiled.graph[a]) {
      if (a < b) for (const point of [c.a, c.b]) links.push({ a, b, point });
    }
  const evaluate = (angles: number[]) => {
    variables.forEach((c, i) => {
      c.angle = (Math.abs(angles[i]) * 180) / Math.PI;
      c.direction = angles[i] < 0 ? "mountain" : "valley";
    });
    const matrices = panels(work, 1, compiled).panels.map((p) => p.matrix);
    const samples = targets.map(({ p, index }) =>
      localPoint(p).applyMatrix4(matrices[index]).applyMatrix4(world),
    );
    const closure = links.flatMap(({ a, b, point }) =>
      localPoint(point)
        .applyMatrix4(matrices[a])
        .sub(localPoint(point).applyMatrix4(matrices[b]))
        .toArray(),
    );
    return { samples, closure };
  };
  const initial = evaluate(rest);
  if (initial.closure.some((v) => Math.abs(v) > 0.001))
    throw Error("当前闭环折痕没有闭合，请先修复连接关系再拖动");
  let warm = [...rest];
  const fit = (desiredWorld: V3[], options: FoldOptions = {}) => {
    if (
      desiredWorld.length !== points.length ||
      desiredWorld.some((p) => p.length !== 3 || !p.every(Number.isFinite))
    )
      throw Error("折叠目标无效");
    const started = performance.now(),
      deadline = started + (options.preview ? 8 : 1000);
    const desired = desiredWorld.map((p) => new THREE.Vector3(...p));
    const residual = (angles: number[]) => {
      const v = evaluate(angles);
      return [
        ...v.samples.flatMap((p, i) => p.clone().sub(desired[i]).toArray()),
        ...v.closure.map((x) => x * 100),
        ...angles.map((a, i) => (a - rest[i]) * 0.001),
      ];
    };
    const cost = (r: number[]) => r.reduce((v, x) => v + x * x, 0);
    let best = [...rest],
      bestCost = cost(residual(best));
    // Deterministic small starts escape a straight-chain singularity. The previous
    // pose remains a candidate, so an unreachable drag never makes the pose worse.
    const starts = [
      warm,
      rest,
      rest.map((a) => Math.max(-Math.PI, Math.min(Math.PI, a + 0.025))),
      rest.map((a) => Math.max(-Math.PI, Math.min(Math.PI, a - 0.025))),
    ];
    for (const seed of starts) {
      let x = [...seed],
        r = residual(x),
        value = cost(r),
        damping = 0.1;
      if (
        value < bestCost &&
        evaluate(x).closure.every((v) => Math.abs(v) < 1e-5)
      ) {
        best = [...x];
        bestCost = value;
      }
      for (
        let iteration = 0;
        iteration < (options.preview ? 12 : 55);
        iteration++
      ) {
        if (performance.now() > deadline) break;
        const h = 1e-5,
          columns = x.map((_, j) => {
            const v = [...x];
            v[j] += h;
            const next = residual(v);
            return next.map((n, i) => (n - r[i]) / h);
          });
        const matrix = r.map((_, i) => columns.map((c) => c[i]));
        for (let j = 0; j < x.length; j++)
          matrix.push(x.map((_, k) => (j === k ? Math.sqrt(damping) : 0)));
        const step = qrSolve(matrix, [...r.map((v) => -v), ...x.map(() => 0)]);
        const trial = x.map((v, i) =>
          Math.max(
            -Math.PI,
            Math.min(Math.PI, v + Math.max(-0.3, Math.min(0.3, step[i]))),
          ),
        );
        const nr = residual(trial),
          nc = cost(nr);
        if (nc < value - 1e-12) {
          x = trial;
          r = nr;
          value = nc;
          damping = Math.max(1e-7, damping * 0.4);
        } else damping = Math.min(1e8, damping * 8);
        if (value < bestCost) {
          const check = evaluate(x);
          if (check.closure.every((v) => Math.abs(v) < 1e-5)) {
            best = [...x];
            bestCost = value;
          }
        }
        if (Math.hypot(...step) < 1e-7 || damping >= 1e8) break;
      }
      if (bestCost < 1e-7) break;
    }
    const solved = evaluate(best);
    warm = [...best];
    const actual = solved.samples
      .reduce(
        (v, p, i) => v.add(p.clone().sub(initial.samples[i])),
        new THREE.Vector3(),
      )
      .multiplyScalar(1 / points.length);
    const remaining = Math.sqrt(
      solved.samples.reduce(
        (v, p, i) => v + p.distanceToSquared(desired[i]),
        0,
      ) / points.length,
    );
    if (
      solved.samples.every((p, i) => p.distanceTo(initial.samples[i]) < 1e-6) &&
      desired.some((p, i) => p.distanceTo(initial.samples[i]) > 0.001)
    )
      throw Error(
        "该方向已到达纸张可移动范围，或选区属于固定面；请换方向、固定面或解除折痕锁定",
      );
    return {
      sheet: structuredClone(work),
      actual: actual.toArray(),
      remaining,
      limited: remaining > 0.05,
    };
  };
  return {
    fit,
    pose: () => panels(work, 1, compiled).panels,
    point: (p: V2) => {
      const at = compiled.pieces.findIndex(
        (poly) =>
          contains(p, poly) ||
          poly.some((r) => nearestEdge(p, r).distance < 1e-5),
      );
      if (at < 0) throw Error("选择引用失效");
      return localPoint(p)
        .applyMatrix4(panels(work, 1, compiled).panels[at].matrix)
        .applyMatrix4(world);
    },
    move: (delta: V3, options?: FoldOptions) =>
      fit(
        initial.samples.map((p) =>
          p
            .clone()
            .add(new THREE.Vector3(...delta))
            .toArray(),
        ),
        options,
      ),
    rotate: (
      q: THREE.Quaternion,
      center: THREE.Vector3,
      options?: FoldOptions,
    ) =>
      fit(
        initial.samples.map((p) =>
          p.clone().sub(center).applyQuaternion(q).add(center).toArray(),
        ),
        options,
      ),
  };
}
export type FoldSession = ReturnType<typeof createFoldSession>;

/** Choose the moving face on the far side of a selected hinge. Three material
 * samples carry orientation as well as position, so rotating about the hinge
 * itself still folds the face instead of leaving its endpoints unchanged. */
export function foldControl(s: Sheet, selection: Selection, fold: number) {
  if (Math.abs(fold - 1) > 1e-6) throw Error("请先将折叠进度设为 100%");
  const c = compilePanels(s),
    parents = new Map<number, { from: number; id: string }>(),
    seen = new Set([c.root]),
    queue = [c.root];
  while (queue.length) {
    const at = queue.shift()!;
    for (const l of c.graph[at])
      if (!seen.has(l.to)) {
        seen.add(l.to);
        parents.set(l.to, { from: at, id: l.c.id });
        queue.push(l.to);
      }
  }
  let face = -1,
    hinge: string | undefined;
  const edge = selection.edges[0];
  if (selection.mode === "face" && selection.face !== null)
    face = selection.face;
  else if (selection.mode === "edge" && selection.edges.length === 1 && edge) {
    if (edge.kind === "crease") {
      hinge = edge.id;
      face = [...parents].find(([, v]) => v.id === hinge)?.[0] ?? -1;
    } else {
      const ring = s.polygon[edge.ring],
        a = ring?.[edge.index],
        b = ring?.[(edge.index + 1) % ring.length];
      if (a && b) {
        const p: V2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        face = c.pieces.findIndex(
          (poly) =>
            contains(p, poly) ||
            poly.some((r) => nearestEdge(p, r).distance < 1e-5),
        );
      }
    }
  } else throw Error("多轴折叠请选择一条边或一个面；整对象旋转请按 R");
  if (face < 0 || !c.pieces[face])
    throw Error("这条边没有可折叠的连接面，请先加折痕");
  if (face === c.root)
    throw Error("当前选区属于固定面，请选活动面或更换固定面");
  hinge ??= parents.get(face)?.id;
  const crease = s.creases.find((v) => v.id === hinge);
  if (!crease) throw Error("纸面没有有效连接折痕");
  const points = c.pieces[face][0].map((p) => [...p] as V2),
    mid: V2 = [
      (crease.a[0] + crease.b[0]) / 2,
      (crease.a[1] + crease.b[1]) / 2,
    ],
    matrix = panels(s, fold, c).panels[face].matrix,
    pivot = new THREE.Vector3(mid[0], 0, mid[1])
      .applyMatrix4(matrix)
      .applyMatrix4(sheetMatrix(s));
  return {
    points,
    pivot,
    creaseId: crease.id,
    activeFace: face,
    fixedFace: c.root,
  };
}
