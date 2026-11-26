import { it, expect } from "vitest";
import * as THREE from "three";
import {
  blankProject,
  createSheet,
  uid,
  validateProject,
  emptySelection,
  type Project,
} from "../src/model";
import {
  initProject,
  faceEntities,
  edgeEntity,
  hydrateProject,
  appendFeature,
  extrusionFeature,
} from "../src/cad";
import { angledExtrude } from "../src/extrusion";
import {
  applySpatialConstraints,
  spatialGeometry,
  type SpatialRef,
  type SpatialConstraint,
  type SpatialKind,
} from "../src/spatial";
import { rotateSelection3D } from "../src/editor";
import { rotateFoldedPaper } from "../src/folding";
import { materialPoint } from "../src/geometry";
import { solveProject } from "../src/solver";
it.each(["x", "y", "z"] as const)(
  "aligns a standalone edge to the world %s axis",
  (axis) => {
    const p = setup(),
      a = edge(p, 1, 0),
      c = add(p, "axisParallel", a, undefined, 0, axis);
    delete c.b;
    applySpatialConstraints(p);
    const d = dir(p, a);
    expect(Math.abs(d[axis])).toBeCloseTo(1, 5);
  },
);
it.each([0, 180])("solves an endpoint angle of %d degrees", (angle) => {
  const p = setup(),
    a = edge(p, 1, 0),
    b = edge(p, 0, 0);
  p.sheets[1].rotation = [15, 25, 35];
  add(p, "angle", a, b, angle);
  applySpatialConstraints(p);
  expect(dir(p, a).dot(dir(p, b))).toBeCloseTo(
    Math.cos((angle * Math.PI) / 180),
    6,
  );
});
function setup() {
  const p = blankProject();
  p.sheets = [createSheet(100, 80, "参考"), createSheet(60, 40, "目标")];
  p.sheets[1].position = [140, 20, 30];
  return initProject(p);
}
const edge = (p: Project, si: number, i: number): SpatialRef => ({
  sheetId: p.sheets[si].id,
  kind: "edge",
  entityId: edgeEntity(p.sheets[si], { kind: "boundary", ring: 0, index: i })
    .id,
});
const face = (p: Project, si: number, i = 0): SpatialRef => ({
  sheetId: p.sheets[si].id,
  kind: "face",
  entityId: faceEntities(p.sheets[si])[i].id,
});
const point = (p: Project, si: number, i = 0): SpatialRef => ({
  sheetId: p.sheets[si].id,
  kind: "vertex",
  entityId: p.sheets[si].topology!.vertices[i].id,
});
function add(
  p: Project,
  kind: SpatialKind,
  a = edge(p, 1, 0),
  b: SpatialRef | undefined = edge(p, 0, 0),
  value = 0,
  axis: "x" | "y" | "z" = "x",
) {
  const c: SpatialConstraint = {
    id: uid(),
    name: kind + "测试",
    kind,
    a,
    b,
    value,
    axis,
    enabled: true,
  };
  (p.spatialConstraints ??= []).push(c);
  return c;
}
const dir = (p: Project, r: SpatialRef) => spatialGeometry(p, r).direction!;
const center = (p: Project, r: SpatialRef) => spatialGeometry(p, r).point;
it.each(["x", "y", "z"] as const)(
  "supports signed %s world-axis distance without scaling material",
  (axis) => {
    const p = setup(),
      a = edge(p, 1, 0),
      b = edge(p, 0, 0),
      before = structuredClone(p.sheets[1]);
    add(p, "axisDistance", a, b, -5, axis);
    applySpatialConstraints(p);
    expect(center(p, a).sub(center(p, b))[axis]).toBeCloseTo(-5, 4);
    expect(p.sheets[1].polygon).toEqual(before.polygon);
    expect(p.sheets[1].netPosition).toEqual(before.netPosition);
    expect(p.sheets[0].position).toEqual([0, 0, 0]);
  },
);
it("centers edge midpoints on one axis and keeps other translation degrees free", () => {
  const p = setup(),
    a = edge(p, 1, 0),
    b = edge(p, 0, 0),
    before = center(p, a);
  add(p, "center", a, b);
  applySpatialConstraints(p);
  const after = center(p, a);
  expect(after.x).toBeCloseTo(center(p, b).x, 4);
  expect(after.y).toBeCloseTo(before.y, 3);
  expect(after.z).toBeCloseTo(before.z, 3);
});
it.each(["parallel", "perpendicular"] as const)(
  "constrains line-line %s",
  (kind) => {
    const p = setup(),
      a = edge(p, 1, 0),
      b = edge(p, 0, 0);
    p.sheets[1].rotation = [20, 35, 18];
    add(p, kind, a, b);
    applySpatialConstraints(p);
    expect(
      kind === "parallel"
        ? dir(p, a).cross(dir(p, b)).length()
        : Math.abs(dir(p, a).dot(dir(p, b))),
    ).toBeLessThan(1e-5);
  },
);
it.each(["parallel", "perpendicular"] as const)(
  "constrains face-face %s, including flat singularity",
  (kind) => {
    const p = setup(),
      a = face(p, 1),
      b = face(p, 0);
    add(p, kind, a, b);
    applySpatialConstraints(p);
    expect(
      kind === "parallel"
        ? dir(p, a).cross(dir(p, b)).length()
        : Math.abs(dir(p, a).dot(dir(p, b))),
    ).toBeLessThan(1e-5);
  },
);
it.each(["parallel", "perpendicular"] as const)(
  "uses correct line-plane meaning for %s",
  (kind) => {
    const p = setup(),
      a = edge(p, 1, 0),
      b = face(p, 0);
    add(p, kind, a, b);
    applySpatialConstraints(p);
    expect(
      kind === "perpendicular"
        ? dir(p, a).cross(dir(p, b)).length()
        : Math.abs(dir(p, a).dot(dir(p, b))),
    ).toBeLessThan(1e-5);
  },
);
it("sets a specified unsigned edge angle", () => {
  const p = setup(),
    a = edge(p, 1, 0),
    b = edge(p, 0, 0);
  add(p, "angle", a, b, 35);
  applySpatialConstraints(p);
  expect(THREE.MathUtils.radToDeg(dir(p, a).angleTo(dir(p, b)))).toBeCloseTo(
    35,
    3,
  );
});
it("solves coincident points", () => {
  const p = setup(),
    a = point(p, 1),
    b = point(p, 0);
  add(p, "coincident", a, b);
  applySpatialConstraints(p);
  expect(center(p, a).distanceTo(center(p, b))).toBeLessThan(0.001);
});
it("solves point-on-line and point-on-plane", () => {
  for (const bkind of ["edge", "face"] as const) {
    const p = setup(),
      a = point(p, 1),
      b = bkind === "edge" ? edge(p, 0, 0) : face(p, 0);
    add(p, "coincident", a, b);
    applySpatialConstraints(p);
    const off = center(p, a).sub(center(p, b)),
      d = dir(p, b);
    expect(
      bkind === "edge" ? off.cross(d).length() : Math.abs(off.dot(d)),
    ).toBeLessThan(0.001);
  }
});
it("makes edges collinear", () => {
  const p = setup(),
    a = edge(p, 1, 0),
    b = edge(p, 0, 0);
  p.sheets[1].rotation = [0, 40, 0];
  add(p, "coincident", a, b);
  applySpatialConstraints(p);
  expect(dir(p, a).cross(dir(p, b)).length()).toBeLessThan(1e-5);
  expect(center(p, a).sub(center(p, b)).cross(dir(p, b)).length()).toBeLessThan(
    0.001,
  );
});
it("sets signed face offset and parallel normals", () => {
  const p = setup(),
    a = face(p, 1),
    b = face(p, 0);
  p.sheets[1].rotation = [25, 20, 12];
  add(p, "coplanar", a, b, -8);
  applySpatialConstraints(p);
  expect(center(p, a).sub(center(p, b)).dot(dir(p, b))).toBeCloseTo(-8, 4);
  expect(dir(p, a).cross(dir(p, b)).length()).toBeLessThan(1e-5);
});
it("supports measured center distance", () => {
  const p = setup(),
    a = point(p, 1),
    b = point(p, 0);
  add(p, "distance", a, b, 12);
  applySpatialConstraints(p);
  expect(center(p, a).distanceTo(center(p, b))).toBeCloseTo(12, 4);
});
it("persists parallelism after reference rotates and dimensions rebuild", () => {
  const p = setup(),
    a = edge(p, 1, 0),
    b = edge(p, 0, 0);
  add(p, "parallel", a, b);
  applySpatialConstraints(p);
  p.sheets[0].rotation = [10, 45, 25];
  const solved = solveProject(p);
  expect(dir(solved, a).cross(dir(solved, b)).length()).toBeLessThan(1e-5);
});
it("keeps fixed points, edge endpoints and faces pinned or rejects impossible edits atomically", () => {
  for (const pick of [point, edge, face]) {
    const p = setup(),
      a = pick(p, 1, 0),
      c = add(p, "fixed", a, undefined);
    c.b = undefined;
    c.fixedPoints = spatialGeometry(p, a).points.map((p) => p.toArray());
    applySpatialConstraints(p);
    p.sheets[1].position[1] += 10;
    const snapshot = JSON.stringify(p);
    expect(() => applySpatialConstraints(p)).toThrow("冲突");
    expect(JSON.stringify(p)).toBe(snapshot);
  }
});
it("simultaneously satisfies perpendicular and axis centering", () => {
  const p = setup(),
    a = edge(p, 1, 0),
    b = edge(p, 0, 0);
  add(p, "perpendicular", a, b);
  add(p, "center", a, b, 0, "z");
  applySpatialConstraints(p);
  expect(Math.abs(dir(p, a).dot(dir(p, b)))).toBeLessThan(1e-5);
  expect(center(p, a).z).toBeCloseTo(center(p, b).z, 4);
});
it("reports overconstraint by name without applying partial changes", () => {
  const p = setup(),
    a = edge(p, 1, 0),
    b = edge(p, 0, 0);
  add(p, "parallel", a, b);
  add(p, "perpendicular", a, b);
  const snapshot = JSON.stringify(p);
  expect(() => applySpatialConstraints(p)).toThrow(
    /parallel测试|perpendicular测试/,
  );
  expect(JSON.stringify(p)).toBe(snapshot);
});
it("rejects directional constraints on points", () => {
  const p = setup();
  add(p, "perpendicular", point(p, 1), point(p, 0));
  expect(() => applySpatialConstraints(p)).toThrow("点没有方向");
});
it("reports missing stable references; disabled broken relationships can be removed", () => {
  const p = setup(),
    c = add(p, "parallel");
  c.a.entityId = "deleted";
  expect(() => applySpatialConstraints(p)).toThrow();
  c.enabled = false;
  expect(() => applySpatialConstraints(p)).not.toThrow();
});
it("round trips version 6 relationships and rejects malformed data", () => {
  const p = setup();
  add(p, "center");
  applySpatialConstraints(p);
  const out = hydrateProject(validateProject(JSON.parse(JSON.stringify(p))));
  expect(out.version).toBe(8);
  expect(out.spatialConstraints).toEqual(p.spatialConstraints);
  out.spatialConstraints![0].axis = "bad" as never;
  expect(() => validateProject(out)).toThrow("三维约束");
});
it("aligns a folded flap through hinge angles, preserving the original root face and net", () => {
  const p = setup();
  let s = p.sheets[0];
  const r = angledExtrude(s, { kind: "boundary", ring: 0, index: 1 }, 40, 30);
  s = appendFeature(s, extrusionFeature(s, r));
  p.sheets = [s];
  const a = face(p, 0, 1),
    b = face(p, 0, 0),
    before = structuredClone(s);
  add(p, "perpendicular", a, b);
  applySpatialConstraints(p);
  expect(Math.abs(dir(p, a).dot(dir(p, b)))).toBeLessThan(1e-5);
  expect(p.sheets[0].polygon).toEqual(before.polygon);
  expect(p.sheets[0].position).toEqual(before.position);
  expect(p.sheets[0].creases[0].angle).toBeCloseTo(90, 3);
  expect(
    hydrateProject(validateProject(p)).sheets[0].creases[0].angle,
  ).toBeCloseTo(90, 3);
});
it("honors hinge locks when applying same-paper constraints", () => {
  const p = setup();
  let s = p.sheets[0];
  const r = angledExtrude(s, { kind: "boundary", ring: 0, index: 1 }, 40, 30);
  s = appendFeature(s, extrusionFeature(s, r));
  p.sheets = [s];
  s.folding = { lockedCreases: [s.creases[0].id] };
  add(p, "perpendicular", face(p, 0, 1), face(p, 0, 0));
  expect(() => applySpatialConstraints(p)).toThrow("冲突");
});
it.each([
  { degrees: [30, 0, 0] },
  { degrees: [0, -40, 0] },
  { degrees: [0, 0, 65] },
] as { degrees: [number, number, number] }[])(
  "rotates an entire object around every world axis %j without editing the net",
  ({ degrees }) => {
    const p = setup(),
      s = p.sheets[1],
      before = structuredClone(s),
      a = materialPoint(s, [10, 12], 1),
      center = materialPoint(s, [30, 20], 1),
      q = new THREE.Quaternion().setFromEuler(
        new THREE.Euler(
          ...(degrees.map(THREE.MathUtils.degToRad) as [
            number,
            number,
            number,
          ]),
        ),
      );
    const out = rotateSelection3D(
      s,
      emptySelection("object"),
      degrees,
      1,
    ).sheet;
    expect(
      materialPoint(out, [10, 12], 1).distanceTo(
        a.sub(center).applyQuaternion(q).add(center),
      ),
    ).toBeLessThan(1e-8);
    expect(out.polygon).toEqual(before.polygon);
    expect(out.netPosition).toEqual(before.netPosition);
  },
);
it("rotates selected material via available hinges without stretching", () => {
  const p = setup();
  let s = p.sheets[0];
  const r = angledExtrude(s, { kind: "boundary", ring: 0, index: 1 }, 40, 30);
  s = appendFeature(s, extrusionFeature(s, r));
  const points: [number, number][] = [
    [140, 0],
    [140, 80],
  ];
  const center = materialPoint(s, [100, 40], 1);
  const q = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 0, 1),
    THREE.MathUtils.degToRad(20),
  );
  const result = rotateFoldedPaper(s, points, q, center, 1);
  expect(result.remaining).toBeLessThan(0.001);
  expect(result.sheet.polygon).toEqual(s.polygon);
  expect(
    materialPoint(result.sheet, points[0], 1).distanceTo(
      materialPoint(result.sheet, points[1], 1),
    ),
  ).toBeCloseTo(80, 8);
});
it("refuses to rotate a single point as if it were a directed edge", () => {
  const s = setup().sheets[0];
  expect(() =>
    rotateFoldedPaper(
      s,
      [[0, 0]],
      new THREE.Quaternion(),
      new THREE.Vector3(),
      1,
    ),
  ).toThrow("单个点");
});
