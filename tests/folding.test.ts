import { it, expect } from "vitest";
import {
  createSheet,
  blankProject,
  validateProject,
  type V2,
} from "../src/model";
import {
  initCad,
  appendFeature,
  extrusionFeature,
  extrusionEndEdge,
  edgeEntity,
  captureCadChanges,
  hydrateProject,
  initProject,
} from "../src/cad";
import { angledExtrude } from "../src/extrusion";
import { moveFoldedPaper, fixPaperFace, paperFacePoint } from "../src/folding";
import { materialPoint, panels, compilePanels } from "../src/geometry";
import { duplicateSheet } from "../src/duplicate";
import { circle } from "../src/model";
import { contains } from "../src/geometry";
function chain(angles = [30, 60, 20]) {
  let s = createSheet(100, 80);
  initCad(s);
  let edge = { kind: "boundary" as const, ring: 0, index: 1 };
  for (const angle of angles) {
    const r = angledExtrude(s, edge, 40, angle);
    s = appendFeature(s, extrusionFeature(s, r));
    edge = extrusionEndEdge(s, r.hingeId);
  }
  return s;
}
const distance = (s: ReturnType<typeof chain>, a: V2, b: V2) =>
  materialPoint(s, a, 1).distanceTo(materialPoint(s, b, 1));
it("moves a middle hinge through adjacent angles without changing material or the root", () => {
  const s = chain(),
    raw = JSON.stringify(s),
    points: V2[] = [
      [180, 0],
      [180, 80],
    ],
    before = materialPoint(s, [180, 40], 1),
    r = moveFoldedPaper(s, points, [-10, 12, 0], 1);
  expect(
    materialPoint(r.sheet, [180, 40], 1).distanceTo(before),
  ).toBeGreaterThan(5);
  expect(r.sheet.polygon).toEqual(s.polygon);
  expect(r.sheet.position).toEqual(s.position);
  expect(r.sheet.anchor).toEqual(s.anchor);
  expect(
    materialPoint(r.sheet, [20, 20], 1).distanceTo(
      materialPoint(s, [20, 20], 1),
    ),
  ).toBeLessThan(1e-8);
  expect(distance(r.sheet, [100, 0], [140, 80])).toBeCloseTo(
    Math.hypot(40, 80),
    7,
  );
  expect(
    materialPoint(r.sheet, [220, 40], 1).distanceTo(
      materialPoint(s, [220, 40], 1),
    ),
  ).toBeGreaterThan(1);
  expect(JSON.stringify(s)).toBe(raw);
});
it("follows reachable exact positions and preserves the length of the moved edge", () => {
  const s = chain([35]),
    target = structuredClone(s);
  target.creases[0].angle = 70;
  const a = materialPoint(s, [140, 40], 1),
    b = materialPoint(target, [140, 40], 1);
  const r = moveFoldedPaper(
    s,
    [
      [140, 0],
      [140, 80],
    ],
    b.sub(a).toArray(),
    1,
  );
  expect(r.remaining).toBeLessThan(0.001);
  expect(r.sheet.creases[0].angle).toBeCloseTo(70, 3);
  expect(distance(r.sheet, [140, 0], [140, 80])).toBeCloseTo(80, 7);
});
it("holds locked angles while unlocked upstream hinges move", () => {
  const s = chain();
  s.folding = { lockedCreases: [s.creases[1].id, s.creases[2].id] };
  const r = moveFoldedPaper(
    s,
    [
      [180, 0],
      [180, 80],
    ],
    [0, 8, 0],
    1,
  );
  expect(r.sheet.creases[1]).toEqual(s.creases[1]);
  expect(r.sheet.creases[2]).toEqual(s.creases[2]);
  expect(r.sheet.creases[0].angle).not.toBe(s.creases[0].angle);
});
it("refuses a completely locked paper and a root edge without moving the complete object", () => {
  const s = chain();
  s.folding = { lockedCreases: s.creases.map((c) => c.id) };
  expect(() =>
    moveFoldedPaper(
      s,
      [
        [220, 0],
        [220, 80],
      ],
      [0, 10, 0],
      1,
    ),
  ).toThrow("锁定");
  delete s.folding;
  expect(() =>
    moveFoldedPaper(
      s,
      [
        [0, 0],
        [0, 80],
      ],
      [0, 10, 0],
      1,
    ),
  ).toThrow("固定面");
});
it("limits unreachable movement without stretching a paper panel", () => {
  const s = chain([20]);
  const r = moveFoldedPaper(
    s,
    [
      [140, 0],
      [140, 80],
    ],
    [0, 500, 0],
    1,
  );
  expect(r.limited).toBe(true);
  expect(r.remaining).toBeGreaterThan(400);
  expect(distance(r.sheet, [100, 0], [140, 80])).toBeCloseTo(
    Math.hypot(40, 80),
    6,
  );
  expect(r.sheet.polygon).toEqual(s.polygon);
});
it("escapes a straight-chain singularity without changing the material", () => {
  const s = chain([0, 0]);
  const r = moveFoldedPaper(
    s,
    [
      [180, 0],
      [180, 80],
    ],
    [-10, 0, 0],
    1,
  );
  expect(Math.abs(r.actual[0])).toBeGreaterThan(5);
  expect(r.sheet.polygon).toEqual(s.polygon);
});
it("changes the fixed face without a pose jump and then holds the new fixed face", () => {
  const s = chain(),
    r = fixPaperFace(s, [160, 40], 1);
  for (const p of [
    [20, 20],
    [120, 20],
    [160, 40],
    [200, 60],
  ] as V2[])
    expect(
      materialPoint(s, p, 1).distanceTo(materialPoint(r, p, 1)),
    ).toBeLessThan(1e-6);
  const next = moveFoldedPaper(
    r,
    [
      [220, 0],
      [220, 80],
    ],
    [0, 10, 0],
    1,
  );
  expect(
    materialPoint(r, [160, 40], 1).distanceTo(
      materialPoint(next.sheet, [160, 40], 1),
    ),
  ).toBeLessThan(1e-8);
  expect(r.polygon).toEqual(s.polygon);
});
it("persists solved folds, locks and fixed faces through modeling history replay", () => {
  const p = initProject(blankProject());
  p.sheets = [chain()];
  p.sheets[0].folding = { lockedCreases: [p.sheets[0].creases[2].id] };
  const next = structuredClone(p);
  next.sheets[0] = moveFoldedPaper(
    p.sheets[0],
    [
      [180, 0],
      [180, 80],
    ],
    [0, 10, 0],
    1,
  ).sheet;
  captureCadChanges(p, next);
  const loaded = hydrateProject(JSON.parse(JSON.stringify(next)));
  expect(loaded.sheets[0].polygon).toEqual(p.sheets[0].polygon);
  expect(loaded.sheets[0].folding).toEqual(next.sheets[0].folding);
  for (const point of [
    [20, 20],
    [180, 40],
    [220, 40],
  ] as V2[])
    expect(
      materialPoint(loaded.sheets[0], point, 1).distanceTo(
        materialPoint(next.sheets[0], point, 1),
      ),
    ).toBeLessThan(1e-6);
});
it("preserves hinge continuity for every adjacent panel after movement", () => {
  const s = moveFoldedPaper(
      chain(),
      [
        [180, 0],
        [180, 80],
      ],
      [0, 10, 0],
      1,
    ).sheet,
    c = compilePanels(s),
    v = panels(s, 1, c).panels;
  for (let i = 0; i < c.graph.length; i++)
    for (const link of c.graph[i])
      for (const p of [link.c.a, link.c.b]) {
        const a = materialPoint(
          { ...s, polygon: v[i].polygon, creases: [] },
          p,
          0,
        );
        void a;
        const elementsA = v[i].matrix.elements,
          elementsB = v[link.to].matrix.elements;
        for (const point of [p]) {
          const apply = (e: number[]) => [
            e[0] * point[0] + e[8] * point[1] + e[12],
            e[1] * point[0] + e[9] * point[1] + e[13],
            e[2] * point[0] + e[10] * point[1] + e[14],
          ];
          const x = apply(elementsA),
            y = apply(elementsB);
          expect(Math.hypot(...x.map((n, k) => n - y[k]))).toBeLessThan(1e-6);
        }
      }
});
it("holds a rotated and translated fixed face while moving a folded edge", () => {
  const s = chain([35]);
  s.rotation = [30, 20, 55];
  s.position = [45, 72, -16];
  const target = structuredClone(s);
  target.creases[0].angle = 65;
  const delta = materialPoint(target, [140, 40], 1)
    .sub(materialPoint(s, [140, 40], 1))
    .toArray();
  const r = moveFoldedPaper(
    s,
    [
      [140, 0],
      [140, 80],
    ],
    delta,
    1,
  );
  expect(r.remaining).toBeLessThan(0.001);
  expect(
    materialPoint(r.sheet, [20, 20], 1).distanceTo(
      materialPoint(s, [20, 20], 1),
    ),
  ).toBeLessThan(1e-7);
});
it("requires a full folding view and explicit creases for material movement", () => {
  expect(() => moveFoldedPaper(chain(), [[180, 0]], [0, 10, 0], 0.5)).toThrow(
    "100%",
  );
  expect(() =>
    moveFoldedPaper(createSheet(100, 80), [[100, 0]], [0, 10, 0], 1),
  ).toThrow("没有折痕");
});
it("saves and restores a new fixed face with the same folded world pose", () => {
  const p = initProject(blankProject());
  p.sheets = [chain()];
  p.sheets[0].netPosition = [25, 30];
  const n = structuredClone(p);
  n.sheets[0] = fixPaperFace(p.sheets[0], [160, 40], 1);
  captureCadChanges(p, n);
  const restored = hydrateProject(JSON.parse(JSON.stringify(n)));
  expect(restored.sheets[0].netPosition).toEqual([25, 30]);
  for (const point of [
    [20, 20],
    [160, 40],
    [220, 40],
  ] as V2[])
    expect(
      materialPoint(p.sheets[0], point, 1).distanceTo(
        materialPoint(restored.sheets[0], point, 1),
      ),
    ).toBeLessThan(1e-6);
});
it("keeps fold locks on independently duplicated objects without referencing the source", () => {
  const s = chain();
  s.folding = { lockedCreases: [s.creases[1].id] };
  const out = duplicateSheet(s);
  expect(out.folding?.lockedCreases[0]).toBe(out.creases[1].id);
  expect(out.folding?.lockedCreases[0]).not.toBe(s.creases[1].id);
});
it("rejects broken persisted fold-lock references", () => {
  const p = initProject(blankProject());
  p.sheets = [chain()];
  p.sheets[0].folding = { lockedCreases: ["missing"] };
  expect(() => validateProject(p)).toThrow("锁定引用");
});
it("chooses a solid fixed-face reference when a hole occupies the face center",()=>{
 const s=chain();s.polygon.push(circle([50,40],15));
 const face=panels(s,1).panels.find(p=>contains([20,20],p.polygon))!;
 const point=paperFacePoint(face.polygon);expect(contains(point,face.polygon)).toBe(true);
 const out=fixPaperFace(s,point,1);expect(contains(out.anchor,face.polygon)).toBe(true);
 expect(materialPoint(out,[220,40],1).distanceTo(materialPoint(s,[220,40],1))).toBeLessThan(1e-6);
});
it("keeps the original face fixed when its reference point is a hole and a flap is larger",()=>{
 const base=createSheet(40,40);base.polygon.push(circle([20,20],6));initCad(base);
 const r=angledExtrude(base,{kind:"boundary",ring:0,index:1},100,45),s=appendFeature(base,extrusionFeature(base,r));
 const out=moveFoldedPaper(s,[[140,0],[140,40]],[0,10,0],1).sheet;
 expect(materialPoint(s,[5,5],1).toArray()).toEqual([5,0,5]);
 expect(materialPoint(out,[5,5],1).distanceTo(materialPoint(s,[5,5],1))).toBeLessThan(1e-7);
});
it("refuses an already disconnected closed-loop pose instead of tearing its panels",()=>{
 const s=createSheet(100,100);s.anchor=[25,25];s.creases=[
 {id:"a",a:[50,0],b:[50,100],angle:90,direction:"valley",side:1},
 {id:"b",a:[0,50],b:[100,50],angle:90,direction:"valley",side:1}];
 const before=JSON.stringify(s);expect(()=>moveFoldedPaper(s,[[100,100]],[0,10,0],1)).toThrow("闭环");expect(JSON.stringify(s)).toBe(before);
});
