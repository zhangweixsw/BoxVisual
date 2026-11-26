import { it, expect } from "vitest";
import { blankProject, emptySelection, createSheet } from "../src/model";
import {
  initProject,
  appendFeature,
  extrusionFeature,
  hydrateProject,
  captureCadChanges,
} from "../src/cad";
import { angledExtrude } from "../src/extrusion";
import { contains } from "../src/geometry";
import {
  paperDimensions,
  dimensionSpans,
  layoutDimensions,
  editFeatureDimension,
  selectionPosition,
} from "../src/netDimensions";
function fixture() {
  const p = initProject(blankProject()),
    s = p.sheets[0];
  const r = angledExtrude(s, { kind: "boundary", ring: 0, index: 1 }, 30, 45);
  p.sheets[0] = appendFeature(s, extrusionFeature(s, r));
  return p;
}
it("boundary labels stay outside the material even when the paper is small on screen", () => {
  const p = initProject(blankProject()),
    s = p.sheets[0];
  const labels = layoutDimensions(paperDimensions(p, s), 3, true, false);
  expect(labels.length).toBe(4);
  expect(labels.every((l) => !contains([l.x, l.y], s.polygon))).toBe(true);
});
it("collects editable material lengths and feature length without projecting folded edges", () => {
  const p = fixture(),
    s = p.sheets[0],
    before = structuredClone(p),
    dims = paperDimensions(p, s);
  expect(dims.find((d) => d.kind === "extrusion")?.value).toBe(30);
  expect(dims.find((d) => d.kind === "fold")?.value).toBe(45);
  expect(dims.filter((d) => d.kind === "edge").every((d) => d.value > 0)).toBe(
    true,
  );
  expect(p).toEqual(before);
});
it("lengths can be visible with every angle hidden, and angles can be enabled separately", () => {
  const p = fixture(),
    dims = paperDimensions(p, p.sheets[0]);
  expect(
    layoutDimensions(dims, 0.2, true, false).some((l) => l.d.unit === "°"),
  ).toBe(false);
  expect(
    layoutDimensions(dims, 0.2, false, true).every((l) => l.d.unit === "°"),
  ).toBe(true);
  expect(layoutDimensions(dims, 0.2, false, false)).toEqual([]);
});
it("editing an earlier extrusion rebuilds its downstream feature and preserves stable IDs", () => {
  const p = fixture(),
    s = p.sheets[0],
    last = s.cad!.features[0];
  if (last.kind !== "extrude") throw Error();
  const edge = s.topology!.edges.find((e) => e.id === last.id + ":outer")!;
  const r = angledExtrude(
      s,
      { kind: "boundary", ring: edge.ring, index: edge.index },
      20,
      30,
    ),
    next = appendFeature(s, extrusionFeature(s, r)),
    d = paperDimensions(p, next).find((d) => d.kind === "extrusion")!,
    out = editFeatureDimension(next, d, 40);
  expect(out.cad!.features.map((f) => f.id)).toEqual(
    next.cad!.features.map((f) => f.id),
  );
  expect(Math.max(...out.polygon[0].map((p) => p[0]))).toBe(300);
  expect(next.cad!.features[0]).toEqual(last);
});
it("signed fold angle edits preserve material and survive saved-history replay", () => {
  const p = fixture(),
    d = paperDimensions(p, p.sheets[0]).find((d) => d.kind === "fold")!;
  const beforeProject = structuredClone(p),
    before = structuredClone(p.sheets[0].polygon);
  p.sheets[0] = editFeatureDimension(p.sheets[0], d, -35);
  captureCadChanges(beforeProject, p);
  const reopened = hydrateProject(JSON.parse(JSON.stringify(p)));
  expect(p.sheets[0].creases[0].angle).toBe(35);
  expect(p.sheets[0].creases[0].direction).toBe("mountain");
  expect(p.sheets[0].polygon).toEqual(before);
  expect(reopened.sheets[0].creases[0]).toEqual(p.sheets[0].creases[0]);
});
it("invalid dimensions and locked folds reject without mutating the source", () => {
  const p = fixture(),
    s = p.sheets[0],
    dims = paperDimensions(p, s),
    d = dims.find((d) => d.kind === "fold")!;
  s.folding = { lockedCreases: [d.id] };
  const before = structuredClone(s);
  expect(() => editFeatureDimension(s, d, 20)).toThrow("锁定");
  expect(() => editFeatureDimension(s, d, 181)).toThrow("范围");
  expect(() =>
    editFeatureDimension(
      s,
      dims.find((d) => d.kind === "extrusion")!,
      0,
    ),
  ).toThrow("至少");
  expect(s).toEqual(before);
});
it("object coordinates use its world placement rather than its net layout", () => {
  const p = fixture(),
    s = p.sheets[0];
  s.position = [20, 15, 30];
  s.netPosition = [500, 400];
  expect(selectionPosition(s, emptySelection("object"), 1)).toEqual([
    20, 15, 30,
  ]);
});
it("zoomed-out short edges are suppressed and layout never emits non-finite positions", () => {
  const p = fixture(),
    dims = paperDimensions(p, p.sheets[0]);
  expect(layoutDimensions(dims, 10, true, false).length).toBeLessThan(
    layoutDimensions(dims, 0.2, true, false).length,
  );
  expect(
    layoutDimensions(dims, 0.5, true, true).every((l) =>
      Number.isFinite(l.x + l.y + l.angle),
    ),
  ).toBe(true);
});

it("shows three independent lengths for both horizontal hinges at crossing folds", () => {
  const p = initProject(blankProject()),
    s = createSheet(300, 200);
  p.sheets = [s];
  s.creases = [
    { id: "top", a: [0, 50], b: [300, 50] },
    { id: "bottom", a: [0, 150], b: [300, 150] },
    { id: "v1", a: [100, 0], b: [100, 200] },
    { id: "v2", a: [200, 0], b: [200, 200] },
  ].map((c) => ({
    ...c,
    a: c.a as [number, number],
    b: c.b as [number, number],
    angle: 0,
    direction: "valley" as const,
    side: 1 as const,
  }));
  initProject(p);
  const before = JSON.stringify(s),
    dims = paperDimensions(p, s);
  for (const id of ["top", "bottom"]) {
    const parts = dims.filter(
      (d) => d.kind === "edge" && d.id.startsWith(id + ":measurement:"),
    );
    expect(parts.map((d) => d.value)).toEqual([100, 100, 100]);
    expect(parts.every((d) => d.readOnly)).toBe(true);
    expect(dims.some((d) => d.kind === "edge" && d.id === id)).toBe(false);
    expect(layoutDimensions(parts, 1, true, false)).toHaveLength(3);
  }
  expect(JSON.stringify(s)).toBe(before);
});
it("deduplicates junctions, clips intersections to finite spans and handles collinear nodes", () => {
  const a: [number, number] = [0, 0],
    b: [number, number] = [120, 0];
  expect(
    dimensionSpans(a, b, [
      [
        [40, -1],
        [40, 1],
      ],
      [
        [40, 0],
        [40, 10],
      ],
      [
        [80, 0],
        [90, 0],
      ],
      [
        [110, 2],
        [110, 5],
      ],
    ]).map(([a, b]) => b[0] - a[0]),
  ).toEqual([40, 40, 10, 30]);
  expect(
    dimensionSpans(b, a, [
      [
        [40, -1],
        [40, 1],
      ],
      [
        [80, -1],
        [80, 1],
      ],
    ]).map(([a, b]) => a[0] - b[0]),
  ).toEqual([40, 40, 40]);
});
