import { resolveBatch, batchBefore } from "./holeBatch";
import { applySpatialConstraints } from "./spatial";
import type { Project, Sheet, V2 } from "./model";
import type { Parameter, DimensionBinding } from "./cadTypes";
import { initProject, replaySheet, edgeLength } from "./cad";
import { validateSheet } from "./editor";
import { parameterValues } from "./expressions";
import { bounds } from "./model";
import { resizeHoleProfile } from "./holeSketch";
import { flattenPath } from "./shapes";
import { qrSolve } from "./qr";
import { canonicalBinding } from "./dimensionRules";
export { qrSolve } from "./qr";
export function measureBinding(s: Sheet, b: DimensionBinding): number {
  if (b.extrusionId) {
    const f = s.cad?.features.find((f) => f.id === b.extrusionId);
    if (f?.kind !== "extrude") throw Error("拉伸尺寸引用已失效");
    return f.length;
  }
  const at = b.stage ? replaySheet(structuredClone(s), b.stage) : s;
  if (b.edgeId) return edgeLength(at, b.edgeId);
  const f = at.cad?.features.find((f) => f.id === b.featureId);
  if (f?.kind === "holeBatch" && b.property) {
    const h = f.holes.find((h) => h.id === (b.holeId || f.holes[0]?.id));
    if (!h) throw Error("孔尺寸引用失效");
    return resolveBatch(batchBefore(at, f.id), f).find(
      (r) => r.item.id === h.id,
    )!.profile[b.property];
  }
  if (f?.kind !== "hole" || !b.property) throw Error("参数目标已失效");
  if (f.profile.kind === "pen" && f.profile.nodes && b.property !== "radius") {
    const box = bounds([flattenPath(f.profile.nodes)]);
    return b.property === "width" ? box.w : box.h;
  }
  return f.profile[b.property];
}
function solveShape(raw: Project, deadlineMs = 5000): Project {
  const original = initProject(structuredClone(raw)),
    parameters = parameterValues(original.parameters || []);
  original.parameters = parameters;
  for (const p of parameters)
    if (p.binding?.extrusionId) {
      const s = original.sheets.find((s) => s.id === p.binding!.sheetId),
        f = s?.cad?.features.find((f) => f.id === p.binding!.extrusionId);
      if (f?.kind !== "extrude") throw Error("拉伸尺寸引用已失效：" + p.name);
      f.length = p.value;
    }
  for (const p of parameters)
    if (p.binding?.featureId && p.binding.property) {
      const s = original.sheets.find((s) => s.id === p.binding!.sheetId),
        f = s?.cad?.features.find((f) => f.id === p.binding!.featureId);
      if (f?.kind === "holeBatch") {
        const h = f.holes.find(
          (h) => h.id === (p.binding!.holeId || f.holes[0]?.id),
        );
        if (!h) throw Error("孔参数引用失效");
        const inherited = f.patterns.find(
          (p) => p.sourceId !== h.id && p.members.includes(h.id),
        );
        if (inherited && !h.independent) {
          const source = f.holes.find((v) => v.id === inherited.sourceId)!;
          h.profile = structuredClone(source.profile);
          h.rotation = source.rotation;
        }
        h.profile = resizeHoleProfile(h.profile, p.binding!.property!, p.value);
        if (inherited) h.independent = true;
        continue;
      }
      if (f?.kind !== "hole") throw Error("孔参数引用失效");
      f.profile = resizeHoleProfile(f.profile, p.binding.property, p.value);
      if (f.profile.kind === "circle") f.profile.height = f.profile.width;
    }
  const targets = parameters.filter(
    (p) => p.binding && !p.binding.extrusionId && p.binding.mode !== "local",
  );
  if (!targets.length) {
    original.sheets = original.sheets.map((s) => replaySheet(s));
    original.sheets.forEach(validateSheet);
    return original;
  }
  interface Variable {
    sheet: number;
    ring?: number;
    vertex?: number;
    axis?: 0 | 1;
    feature?: number;
    point?: number;
    initial: number;
    property?: "width" | "height";
    node?: number;
    type: "vertex" | "length" | "cut" | "hole" | "pen";
  }
  const vars: Variable[] = [],
    local: {
      value: (x: number[]) => number;
      jacobian: (x: number[]) => number[];
    }[] = [];
  original.sheets.forEach((s, si) => {
    if (!targets.some((t) => t.binding?.sheetId === s.id)) return;
    const cad = s.cad!;
    const constrainRing = (
      points: V2[],
      indices: number[][],
      preserveAngles = true,
    ) => {
      const get = (x: number[], vi: number, axis: number) =>
        indices[vi][axis] < 0 ? points[vi][axis] : x[indices[vi][axis]];
      const vec = (x: number[], i: number): V2 => [
        get(x, (i + 1) % points.length, 0) - get(x, i, 0),
        get(x, (i + 1) % points.length, 1) - get(x, i, 1),
      ];
      const terms = (i: number, axis: number) => [
        { v: indices[(i + 1) % points.length][axis], sign: 1 },
        { v: indices[i][axis], sign: -1 },
      ];
      const add = (i: number, j: number, kind: "cross" | "dot", fixed?: V2) => {
        const a0: [number, number] = [
            points[(i + 1) % points.length][0] - points[i][0],
            points[(i + 1) % points.length][1] - points[i][1],
          ],
          b0 = fixed || [
            points[(j + 1) % points.length][0] - points[j][0],
            points[(j + 1) % points.length][1] - points[j][1],
          ],
          scale = 100 / Math.max(1, Math.hypot(...a0) * Math.hypot(...b0));
        local.push({
          value: (x) => {
            const a = vec(x, i),
              b = fixed || vec(x, j);
            return (
              (kind === "cross"
                ? a[0] * b[1] - a[1] * b[0]
                : a[0] * b[0] + a[1] * b[1]) * scale
            );
          },
          jacobian: (x) => {
            const a = vec(x, i),
              b = fixed || vec(x, j),
              out = Array(vars.length).fill(0),
              da = kind === "cross" ? [b[1], -b[0]] : b,
              db = kind === "cross" ? [-a[1], a[0]] : a;
            for (let axis = 0; axis < 2; axis++) {
              for (const t of terms(i, axis))
                if (t.v >= 0) out[t.v] += t.sign * da[axis] * scale;
              if (!fixed)
                for (const t of terms(j, axis))
                  if (t.v >= 0) out[t.v] += t.sign * db[axis] * scale;
            }
            return out;
          },
        });
      };
      if (points.length > 1)
        add(0, 0, "cross", [
          points[1][0] - points[0][0],
          points[1][1] - points[0][1],
        ]);
      if (!preserveAngles) return;
      for (let i = 0; i < points.length; i++)
        for (let j = i + 1; j < points.length; j++) {
          const a: V2 = [
              points[(i + 1) % points.length][0] - points[i][0],
              points[(i + 1) % points.length][1] - points[i][1],
            ],
            b: V2 = [
              points[(j + 1) % points.length][0] - points[j][0],
              points[(j + 1) % points.length][1] - points[j][1],
            ],
            den = Math.hypot(...a) * Math.hypot(...b);
          if (den < 1e-8) continue;
          if (Math.abs(a[0] * b[1] - a[1] * b[0]) / den < 1e-6)
            add(i, j, "cross");
          else if (Math.abs(a[0] * b[0] + a[1] * b[1]) / den < 1e-6)
            add(i, j, "dot");
        }
    };
    cad.base.polygon.forEach((ring, ri) => {
      const points =
        ri === 0 && cad.base.outlinePath
          ? cad.base.outlinePath.map((n) => n.point)
          : ring;
      const indices = points.map((p, vi) =>
        [0, 1].map((axis) => {
          if (ri === 0 && vi === cad.fixedVertex) return -1;
          vars.push({
            sheet: si,
            ring: ri,
            vertex: vi,
            axis: axis as 0 | 1,
            initial: p[axis],
            type: "vertex",
          });
          return vars.length - 1;
        }),
      );
      constrainRing(points, indices, ri > 0 || cad.preserveAngles !== false);
    });
    cad.features.forEach((f, fi) => {
      if (f.kind === "hole") {
        const bound = (prop: string) =>
          parameters.some(
            (p) =>
              p.binding?.sheetId === s.id &&
              p.binding.featureId === f.id &&
              p.binding.property === prop,
          );
        if (f.profile.kind === "pen" && f.profile.nodes) {
          const nodes = f.profile.nodes,
            indices = nodes.map((n, ni) =>
              [0, 1].map((axis) => {
                vars.push({
                  sheet: si,
                  feature: fi,
                  node: ni,
                  axis: axis as 0 | 1,
                  type: "pen",
                  initial: n.point[axis],
                });
                return vars.length - 1;
              }),
            );
          constrainRing(
            nodes.map((n) => n.point),
            indices,
          );
          for (let axis = 0; axis < 2; axis++) {
            const avg =
              nodes.reduce((a, n) => a + n.point[axis], 0) / nodes.length;
            local.push({
              value: (x) =>
                indices.reduce((a, r) => a + x[r[axis]], 0) / nodes.length -
                avg,
              jacobian: () => {
                const j = Array(vars.length).fill(0);
                indices.forEach((r) => (j[r[axis]] = 1 / nodes.length));
                return j;
              },
            });
          }
        } else
          for (const property of ["width", "height"] as const) {
            if (
              (property === "height" && f.profile.kind === "circle") ||
              bound(property)
            )
              continue;
            vars.push({
              sheet: si,
              feature: fi,
              type: "hole",
              property,
              initial: f.profile[property],
            });
          }
      }
      if (f.kind === "extrude")
        vars.push({
          sheet: si,
          feature: fi,
          type: "length",
          initial: f.length,
        });
      if (f.kind === "cut")
        f.points.forEach((a, pi) => {
          if (a.edgeId)
            vars.push({
              sheet: si,
              feature: fi,
              point: pi,
              type: "cut",
              initial: a.t ?? 0,
            });
        });
    });
  });
  const initial = vars.map((v) => v.initial);
  const build = (x: number[]) => {
    const p = structuredClone(original);
    vars.forEach((v, i) => {
      const cad = p.sheets[v.sheet].cad!;
      if (v.type === "vertex") {
        const pt = v.ring === 0 ? cad.base.outlinePath?.[v.vertex!] : undefined;
        const old = pt
          ? ([...pt.point] as V2)
          : cad.base.polygon[v.ring!][v.vertex!];
        if (pt) {
          const d = x[i] - pt.point[v.axis!];
          pt.point[v.axis!] = x[i];
          if (pt.in) pt.in[v.axis!] += d;
          if (pt.out) pt.out[v.axis!] += d;
        } else cad.base.polygon[0][v.vertex!][v.axis!] = x[i];
        void old;
      } else {
        const f = cad.features[v.feature!];
        if (v.type === "length" && f.kind === "extrude") f.length = x[i];
        if (v.type === "cut" && f.kind === "cut") f.points[v.point!].t = x[i];
        if (v.type === "hole" && f.kind === "hole") {
          f.profile[v.property!] = x[i];
          if (f.profile.kind === "circle") f.profile.height = f.profile.width;
        }
        if (v.type === "pen" && f.kind === "hole") {
          const n = f.profile.nodes![v.node!],
            d = x[i] - n.point[v.axis!];
          n.point[v.axis!] = x[i];
          if (n.in) n.in[v.axis!] += d;
          if (n.out) n.out[v.axis!] += d;
        }
      }
    });
    p.sheets.forEach((s, si) => {
      if (!targets.some((t) => t.binding?.sheetId === s.id)) return;
      const cad = s.cad!,
        old = original.sheets[si].cad!.base,
        b0 = bounds(old.polygon);
      if (cad.base.outlinePath) {
        const nodes = cad.base.outlinePath;
        cad.base.polygon[0] = nodes.map(
          (n) => n.point,
        ); /* replay restores adaptive curves below */
      }
      const b = bounds(cad.base.polygon);
      cad.base.anchor = [
        b.x + ((old.anchor[0] - b0.x) / b0.w) * b.w,
        b.y + ((old.anchor[1] - b0.y) / b0.h) * b.h,
      ];
      for (const c of cad.base.creases) {
        const originalCrease = old.creases.find((v) => v.id === c.id)!;
        c.a = [
          b.x + ((originalCrease.a[0] - b0.x) / b0.w) * b.w,
          b.y + ((originalCrease.a[1] - b0.y) / b0.h) * b.h,
        ];
        c.b = [
          b.x + ((originalCrease.b[0] - b0.x) / b0.w) * b.w,
          b.y + ((originalCrease.b[1] - b0.y) / b0.h) * b.h,
        ];
      }
    });
    for (const s of p.sheets)
      if (targets.some((t) => t.binding?.sheetId === s.id))
        for (const f of s.cad!.features)
          if (
            f.kind === "hole" &&
            f.profile.kind === "pen" &&
            f.profile.nodes
          ) {
            const b = bounds([flattenPath(f.profile.nodes)]);
            f.profile.width = b.w;
            f.profile.height = b.h;
          }
    p.sheets = p.sheets.map((s) => replaySheet(s));
    return p;
  };
  const measure = (x: number[]) => {
    const p = build(x);
    return {
      project: p,
      residual: targets.map((t) => {
        const s = p.sheets.find((s) => s.id === t.binding!.sheetId);
        if (!s) throw Error("参数对象已删除");
        return measureBinding(s, t.binding!) - t.value;
      }),
    };
  };
  let x = [...initial],
    lambda = 0.001,
    start = performance.now(),
    current = measure(x);
  const hard = (x: number[], m: number[]) => [
      ...m,
      ...local.map((c) => c.value(x)),
    ],
    cost = (r: number[]) => r.reduce((s, v) => s + v * v, 0);
  let r = hard(x, current.residual);
  for (let iteration = 0; iteration < 80; iteration++) {
    if (performance.now() - start > deadlineMs)
      throw Error("参数求解超时，请减少同时驱动的尺寸");
    if (Math.max(...r.map(Math.abs)) < 0.000001) break;
    const j = Array.from({ length: r.length }, () =>
      Array(vars.length).fill(0),
    );
    for (let col = 0; col < x.length; col++) {
      const h = 1e-4 * Math.max(1, Math.abs(x[col]) * 0.01),
        probe = [...x];
      probe[col] += h;
      let m;
      try {
        m = measure(probe).residual;
      } catch {
        probe[col] = x[col] - h;
        m = measure(probe).residual;
        for (let row = 0; row < targets.length; row++)
          j[row][col] = (current.residual[row] - m[row]) / h;
        continue;
      }
      for (let row = 0; row < targets.length; row++)
        j[row][col] = (m[row] - current.residual[row]) / h;
    }
    local.forEach((c, i) => (j[targets.length + i] = c.jacobian(x)));
    const weight = 1e-9,
      aug = [...j],
      rhs = r.map((v) => -v);
    for (let i = 0; i < x.length; i++) {
      const row = Array(x.length).fill(0);
      row[i] = Math.sqrt(lambda + weight);
      aug.push(row);
      rhs.push((-weight * (x[i] - initial[i])) / Math.sqrt(lambda + weight));
    }
    const delta = qrSolve(aug, rhs),
      candidate = x.map((v, i) => v + delta[i]);
    try {
      const next = measure(candidate),
        nr = hard(candidate, next.residual);
      if (cost(nr) < cost(r)) {
        x = candidate;
        current = next;
        r = nr;
        lambda = Math.max(1e-10, lambda / 4);
      } else lambda *= 10;
    } catch {
      lambda *= 10;
    }
    if (lambda > 1e12) break;
  }
  if (Math.max(...r.map(Math.abs)) > 0.001)
    throw Error(
      "尺寸约束冲突：" +
        targets.map((p) => p.name).join("、") +
        "；请检查重复尺寸绑定。若需对边不等长，请关闭该纸样的“保持直角与平行”再应用",
    );
  current.project.sheets.forEach(validateSheet);
  return current.project;
}

/** Legacy shape constraints solve first; local dimensions are material edits at their recorded stage. */
export function solveProject(raw: Project, deadlineMs = 5000): Project {
  const input = initProject(structuredClone(raw));
  for (const p of input.parameters || [])
    if (p.binding) {
      const s = input.sheets.find((s) => s.id === p.binding!.sheetId);
      if (s) p.binding = canonicalBinding(s, p.binding);
    }
  input.parameters = parameterValues(input.parameters || []);
  // Removing a driver releases the constraint, not the material already made.
  // Keep its last valid local edit as a fixed modeling step until rebound.
  const frozen = input.sheets.map((s) =>
    (s.cad?.localDimensions || [])
      .filter((d) => {
        const p = input.parameters?.find((p) => p.id === d.parameterId);
        if (p?.binding?.extrusionId) return false;
        if (p?.binding && p.binding.mode !== "local") return false;
        return (
          !p?.binding ||
          p.binding.sheetId !== s.id ||
          p.binding.edgeId !== d.edgeId ||
          d.stage !== (p.binding.stage || s.cad!.features.at(-1)?.id || "base")
        );
      })
      .map((d) => ({ ...d, frozen: true })),
  );
  for (const [i, s] of input.sheets.entries()) {
    s.cad!.localDimensions = [
      ...frozen[i],
      ...input
        .parameters!.filter(
          (p) =>
            p.binding?.sheetId === s.id &&
            !p.binding.extrusionId &&
            p.binding.mode === "local" &&
            p.binding.edgeId,
        )
        .map((p) => ({
          parameterId: p.id,
          edgeId: p.binding!.edgeId!,
          stage: p.binding!.stage || s.cad!.features.at(-1)?.id || "base",
          length: p.value,
          preservedLengths: p.binding!.preservedLengths,
        })),
    ];
  }
  const solved = solveShape(input, deadlineMs);
  solved.sheets = solved.sheets.map((s) => replaySheet(s));
  solved.sheets.forEach(validateSheet);
  for (const p of solved.parameters || [])
    if (p.binding) {
      const s = solved.sheets.find((s) => s.id === p.binding!.sheetId)!;
      if (Math.abs(measureBinding(s, p.binding) - p.value) > 0.001)
        throw Error(
          "局部尺寸冲突：" +
            p.name +
            "；连接边上存在其他驱动尺寸，请调整公式或解除对应尺寸绑定",
        );
    }
  return applySpatialConstraints(applyPlacementConstraints(solved));
}
import { applyPlacementConstraints } from "./placement";
