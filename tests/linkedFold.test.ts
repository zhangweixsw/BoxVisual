import { it, expect } from "vitest";
import * as THREE from "three";
import { createSheet, emptySelection, type V2 } from "../src/model";
import {
  initCad,
  appendFeature,
  extrusionFeature,
  extrusionEndEdge,
} from "../src/cad";
import { angledExtrude } from "../src/extrusion";
import { createFoldSession, foldControl, fixPaperFace } from "../src/folding";
import { compilePanels, panels, materialPoint } from "../src/geometry";
import { createFoldMesh } from "../src/foldPreview";
function chain(angles = [30, 60]) {
  let s = initCad(createSheet(100, 80)),
    edge = { kind: "boundary" as const, ring: 0, index: 1 };
  for (const angle of angles) {
    const r = angledExtrude(s, edge, 40, angle);
    s = appendFeature(s, extrusionFeature(s, r));
    edge = extrusionEndEdge(s, r.hingeId);
  }
  return s;
}
const creaseSelection = (s: ReturnType<typeof chain>, i = 0) => ({
  ...emptySelection("edge"),
  edges: [{ kind: "crease" as const, id: s.creases[i].id }],
});
const q = (axis: THREE.Vector3, angle: number) =>
  new THREE.Quaternion().setFromAxisAngle(
    axis,
    THREE.MathUtils.degToRad(angle),
  );
it.each([-45, 45])(
  "folding around a selected hinge by %s degrees moves the face despite stationary hinge endpoints",
  (angle) => {
    const s = chain([90]),
      c = foldControl(s, creaseSelection(s), 1),
      session = createFoldSession(s, c.points, 1),
      r = session.rotate(q(new THREE.Vector3(0, 0, 1), angle), c.pivot);
    expect(r.remaining).toBeLessThan(0.001);
    expect(Math.abs(r.sheet.creases[0].angle - 90)).toBeGreaterThan(40);
    expect(r.sheet.polygon).toEqual(s.polygon);
    expect(r.sheet.position).toEqual(s.position);
    expect(
      materialPoint(r.sheet, [20, 20], 1).distanceTo(
        materialPoint(s, [20, 20], 1),
      ),
    ).toBeLessThan(1e-8);
    expect(
      materialPoint(r.sheet, [100, 40], 1).distanceTo(
        materialPoint(s, [100, 40], 1),
      ),
    ).toBeLessThan(1e-8);
  },
);
it("selected faces and outer edges resolve to the same connected hinge", () => {
  const s = chain([45]),
    c = foldControl(s, creaseSelection(s), 1),
    face = { ...emptySelection("face"), face: c.activeFace };
  expect(foldControl(s, face, 1).creaseId).toBe(c.creaseId);
  const edge = extrusionEndEdge(s, s.creases[0].id);
  expect(
    foldControl(s, { ...emptySelection("edge"), edges: [edge] }, 1).creaseId,
  ).toBe(c.creaseId);
});
it("fixed faces and unsupported point or object selections give actionable reasons", () => {
  const s = chain();
  expect(() =>
    foldControl(
      s,
      { ...emptySelection("face"), face: compilePanels(s).root },
      1,
    ),
  ).toThrow("固定面");
  expect(() => foldControl(s, emptySelection("point"), 1)).toThrow("请选择");
  expect(() => foldControl(s, emptySelection("object"), 1)).toThrow("对象");
  expect(() => foldControl(s, creaseSelection(s), 0.5)).toThrow("100%");
});
it("a cached session does not compound deltas or mutate previous results", () => {
  const s = chain([30]),
    c = foldControl(s, creaseSelection(s), 1),
    session = createFoldSession(s, c.points, 1),
    first = session.rotate(q(new THREE.Vector3(0, 0, 1), 20), c.pivot),
    snapshot = structuredClone(first);
  const second = session.rotate(q(new THREE.Vector3(0, 0, 1), 40), c.pivot);
  expect(second.remaining).toBeLessThan(0.001);
  expect(
    Math.abs(second.sheet.creases[0].angle - first.sheet.creases[0].angle),
  ).toBeCloseTo(20, 3);
  expect(first).toEqual(snapshot);
  expect(s.creases[0].angle).toBe(30);
});
it("a nonparallel L-shaped paper reaches a pose using both real crease axes", () => {
  const s = createSheet();
  s.polygon = [
    [
      [0, 0],
      [100, 0],
      [100, -40],
      [140, -40],
      [140, 80],
      [0, 80],
    ],
  ];
  s.anchor = [40, 40];
  s.creases = [
    {
      id: "vertical",
      a: [100, 0],
      b: [100, 80],
      angle: 25,
      direction: "valley",
      side: 1,
    },
    {
      id: "horizontal",
      a: [100, 0],
      b: [140, 0],
      angle: 20,
      direction: "valley",
      side: 1,
    },
  ];
  const c = foldControl(
      s,
      {
        ...emptySelection("edge"),
        edges: [{ kind: "crease", id: "horizontal" }],
      },
      1,
    ),
    target = structuredClone(s);
  target.creases[0].angle = 50;
  target.creases[1].angle = 65;
  const session = createFoldSession(s, c.points, 1),
    r = session.fit(c.points.map((p) => materialPoint(target, p, 1).toArray()));
  expect(r.remaining).toBeLessThan(0.001);
  expect(r.sheet.creases[0].angle).toBeCloseTo(50, 2);
  expect(r.sheet.creases[1].angle).toBeCloseTo(65, 2);
  expect(r.sheet.polygon).toEqual(s.polygon);
});
it("downstream joints remain unchanged when moving an upstream crease", () => {
  const s = chain([35, 45, 20]),
    pts: V2[] = [
      [140, 0],
      [140, 80],
    ],
    target = structuredClone(s);
  target.creases[0].angle = 65;
  const r = createFoldSession(s, pts, 1).fit(
    pts.map((p) => materialPoint(target, p, 1).toArray()),
  );
  expect(r.remaining).toBeLessThan(0.001);
  expect(r.sheet.creases[1]).toEqual(s.creases[1]);
  expect(r.sheet.creases[2]).toEqual(s.creases[2]);
});
it("warm preview solves preserve lock angles and all shared hinge endpoints", () => {
  const s = chain([30, 50, 20]);
  s.folding = { lockedCreases: [s.creases[1].id] };
  const c = foldControl(s, creaseSelection(s, 2), 1),
    session = createFoldSession(s, c.points, 1);
  for (const angle of [5, 15, -8, 35]) {
    const r = session.rotate(q(new THREE.Vector3(0, 0, 1), angle), c.pivot, {
      preview: true,
    });
    expect(r.sheet.creases[1]).toEqual(s.creases[1]);
    expect(r.sheet.polygon).toEqual(s.polygon);
    const compiled = compilePanels(r.sheet),
      ps = panels(r.sheet, 1, compiled).panels;
    compiled.graph.forEach((ls, i) =>
      ls.forEach((l) => {
        for (const p of [l.c.a, l.c.b])
          expect(
            new THREE.Vector3(p[0], 0, p[1])
              .applyMatrix4(ps[i].matrix)
              .distanceTo(
                new THREE.Vector3(p[0], 0, p[1]).applyMatrix4(ps[l.to].matrix),
              ),
          ).toBeLessThan(1e-5);
      }),
    );
  }
});
it("cached fold mesh reuses GPU buffers and preserves material UVs and triangle indices", () => {
  const s = chain([30]),
    c = foldControl(s, creaseSelection(s), 1),
    session = createFoldSession(s, c.points, 1),
    cache = createFoldMesh(session, s),
    buffer = cache.geometry.getAttribute("position").array,
    uv = Array.from(cache.geometry.getAttribute("uv").array),
    indices = Array.from(cache.geometry.index!.array),
    before = Array.from(buffer);
  session.rotate(q(new THREE.Vector3(0, 0, 1), 25), c.pivot);
  cache.update();
  expect(cache.geometry.getAttribute("position").array).toBe(buffer);
  expect(Array.from(buffer)).not.toEqual(before);
  expect(Array.from(cache.geometry.getAttribute("uv").array)).toEqual(uv);
  expect(Array.from(cache.geometry.index!.array)).toEqual(indices);
  cache.geometry.dispose();
});
it("changing the fixed face preserves a later multi-axis fold root", () => {
  let s = chain([45, 40]);
  const p = panels(s, 1).panels.at(-1)!.polygon[0],
    point: V2 = [(p[0][0] + p[2][0]) / 2, (p[0][1] + p[2][1]) / 2];
  s = fixPaperFace(s, point, 1);
  const c = foldControl(s, creaseSelection(s, 0), 1),
    before = materialPoint(s, point, 1),
    r = createFoldSession(s, c.points, 1).rotate(
      q(new THREE.Vector3(0, 0, 1), 10),
      c.pivot,
    );
  expect(materialPoint(r.sheet, point, 1).distanceTo(before)).toBeLessThan(
    1e-7,
  );
});
