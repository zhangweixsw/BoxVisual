import { it, expect } from "vitest";
import {
  blankProject,
  createSheet,
  validateProject,
  type Project,
} from "../src/model";
import {
  initProject,
  edgeLength,
  appendFeature,
  extrusionFeature,
  extrusionEndEdge,
  hydrateProject,
} from "../src/cad";
import { angledExtrude } from "../src/extrusion";
import { solveProject } from "../src/solver";
import { otherEdgeLengths, canonicalBinding } from "../src/dimensionRules";
function paper() {
  const p = initProject(blankProject());
  return p;
}
function chain() {
  const p = paper();
  let s = p.sheets[0],
    edge = { kind: "boundary" as const, ring: 0, index: 1 };
  for (const len of [100, 75]) {
    const r = angledExtrude(s, edge, len, 45);
    s = appendFeature(s, extrusionFeature(s, r));
    edge = extrusionEndEdge(s, r.hingeId);
  }
  p.sheets = [s];
  return p;
}
function driver(p: Project, id: string, value: number) {
  const s = p.sheets[0],
    binding = canonicalBinding(s, {
      sheetId: s.id,
      edgeId: id,
      mode: "local",
      stage: s.cad!.features.at(-1)?.id || "base",
    });
  if (!binding.extrusionId) binding.preservedLengths = otherEdgeLengths(s, id);
  p.parameters = [
    {
      id: "driver",
      name: "A",
      unit: "mm",
      expression: value + " mm",
      value,
      binding,
    },
  ];
  return p;
}
function checkOthers(before: Project, after: Project, target: string) {
  const s = before.sheets[0],
    out = after.sheets[0];
  for (const [id, length] of Object.entries(otherEdgeLengths(s, target)))
    expect(edgeLength(out, id), id).toBeCloseTo(length, 3);
}
it("repeated edits preserve the complete length of an edge containing crease junctions", () => {
  let p = blankProject();
  p.sheets = [createSheet(240, 180)];
  p.sheets[0].creases = [80, 160].map((x, i) => ({
    id: "fold" + i,
    a: [x, 0] as [number, number],
    b: [x, 180] as [number, number],
    angle: 0,
    direction: "valley" as const,
    side: 1 as const,
  }));
  initProject(p);
  const first = p.sheets[0].cad!.baseEdgeIds[0][0],
    second = p.sheets[0].cad!.baseEdgeIds[0][2],
    before = structuredClone(p);
  p = solveProject(driver(p, first, 235));
  checkOthers(before, p, first);
  const s = p.sheets[0],
    holds = otherEdgeLengths(s, second);
  expect(holds[first]).toBeCloseTo(235, 4);
  p.parameters!.push({
    id: "second",
    name: "C",
    unit: "mm",
    expression: "238 mm",
    value: 238,
    binding: {
      sheetId: s.id,
      edgeId: second,
      mode: "local",
      stage: "base",
      preservedLengths: holds,
    },
  });
  p = solveProject(p);
  expect(edgeLength(p.sheets[0], first)).toBeCloseTo(235, 4);
  expect(edgeLength(p.sheets[0], second)).toBeCloseTo(238, 4);
  expect(edgeLength(p.sheets[0], "fold0")).toBeCloseTo(180, 4);
});
it("a manual base-edge edit holds every other independent length and the fixed datum", () => {
  const p = paper(),
    id = p.sheets[0].cad!.baseEdgeIds[0][0],
    before = structuredClone(p),
    out = solveProject(driver(p, id, 235));
  expect(edgeLength(out.sheets[0], id)).toBeCloseTo(235, 4);
  checkOthers(before, out, id);
  expect(out.sheets[0].polygon[0][0]).toEqual([0, 0]);
});
it("a longer base edge is possible without secretly resizing the other three sides", () => {
  const p = paper(),
    id = p.sheets[0].cad!.baseEdgeIds[0][0],
    before = structuredClone(p),
    out = solveProject(driver(p, id, 250));
  checkOthers(before, out, id);
  expect(edgeLength(out.sheets[0], id)).toBeCloseTo(250, 4);
});
it("the illustrated 240 / 100 / 75 strip keeps all unedited contour and crease lengths", () => {
  const p = chain(),
    id = p.sheets[0].cad!.baseEdgeIds[0][0],
    before = structuredClone(p),
    out = solveProject(driver(p, id, 235));
  checkOthers(before, out, id);
  expect(edgeLength(out.sheets[0], id)).toBeCloseTo(235, 4);
});
it.each(["side0", "side1"])(
  "editing extrusion %s changes the shared feature length and both actual sides",
  (side) => {
    const p = chain(),
      f = p.sheets[0].cad!.features[0];
    if (f.kind !== "extrude") throw Error();
    const out = solveProject(driver(p, f.id + ":" + side, 120)),
      s = out.sheets[0],
      feature = s.cad!.features[0];
    expect(feature.kind === "extrude" && feature.length).toBe(120);
    expect(edgeLength(s, f.id + ":side0")).toBeCloseTo(120, 5);
    expect(edgeLength(s, f.id + ":side1")).toBeCloseTo(120, 5);
    const second = s.cad!.features[1];
    expect(second.kind === "extrude" && second.length).toBe(75);
  },
);
it("repeated canonical length changes do not leave an obsolete side constraint", () => {
  let p = chain(),
    f = p.sheets[0].cad!.features[0];
  p = solveProject(driver(p, f.id + ":side0", 120));
  p.parameters![0].expression = "130 mm";
  p.parameters![0].ast = undefined;
  p = solveProject(p);
  expect(edgeLength(p.sheets[0], f.id + ":side1")).toBeCloseTo(130, 5);
  expect(p.parameters![0].binding!.extrusionId).toBe(f.id);
});
it("an outer edge can shorten while both generated sides retain the extrusion length", () => {
  const p = chain(),
    f = p.sheets[0].cad!.features.at(-1)!,
    id = f.id + ":outer",
    before = structuredClone(p),
    out = solveProject(driver(p, id, 175));
  checkOthers(before, out, id);
  expect(edgeLength(out.sheets[0], id)).toBeCloseTo(175, 4);
});
it("later extrusion changes use its current length instead of frozen old side measurements", () => {
  let p = chain(),
    f = p.sheets[0].cad!.features.at(-1)!;
  p = solveProject(driver(p, f.id + ":outer", 175));
  const feature = p.sheets[0].cad!.features.at(-1)!;
  if (feature.kind !== "extrude") throw Error();
  feature.length = 90;
  const out = solveProject(p);
  expect(edgeLength(out.sheets[0], f.id + ":side0")).toBeCloseTo(90, 3);
  expect(edgeLength(out.sheets[0], f.id + ":side1")).toBeCloseTo(90, 3);
  expect(edgeLength(out.sheets[0], f.id + ":outer")).toBeCloseTo(175, 3);
});
it("infeasible isolated edits reject atomically rather than stretching other edges", () => {
  const p = paper(),
    id = p.sheets[0].cad!.baseEdgeIds[0][0];
  driver(p, id, 2000);
  const before = JSON.stringify(p);
  expect(() => solveProject(p)).toThrow(/无法|冲突/);
  expect(JSON.stringify(p)).toBe(before);
});
it("saved dimension holds, topology IDs and shared extrusion drivers survive hydration", () => {
  let p = chain(),
    id = p.sheets[0].cad!.baseEdgeIds[0][0];
  p = solveProject(driver(p, id, 235));
  const out = hydrateProject(validateProject(JSON.parse(JSON.stringify(p))));
  expect(out.sheets[0].polygon).toEqual(p.sheets[0].polygon);
  expect(solveProject(out).sheets[0].polygon).toEqual(p.sheets[0].polygon);
  expect(out.parameters![0].binding!.preservedLengths).toEqual(
    p.parameters![0].binding!.preservedLengths,
  );
});
it("migrates an old one-sided local edit to the shared extrusion feature on reopen", () => {
  const p = chain(),
    s = p.sheets[0],
    f = s.cad!.features[0];
  s.cad!.localDimensions = [
    {
      parameterId: "legacy",
      edgeId: f.id + ":side0",
      stage: s.cad!.features.at(-1)!.id,
      length: 90,
    },
  ];
  p.parameters = [
    {
      id: "legacy",
      name: "旧侧边",
      expression: "90 mm",
      value: 90,
      unit: "mm",
      binding: {
        sheetId: s.id,
        edgeId: f.id + ":side0",
        mode: "local",
        stage: s.cad!.features.at(-1)!.id,
      },
    },
  ];
  const out = hydrateProject(validateProject(JSON.parse(JSON.stringify(p))));
  expect(edgeLength(out.sheets[0], f.id + ":side0")).toBeCloseTo(90, 4);
  expect(edgeLength(out.sheets[0], f.id + ":side1")).toBeCloseTo(90, 4);
  expect(out.parameters![0].binding!.extrusionId).toBe(f.id);
});
it("a feature-length formula without an edge reference survives validation and drives both sides", () => {
  const p = chain(),
    s = p.sheets[0],
    f = s.cad!.features[0];
  p.parameters = [
    { id: "source", name: "B", unit: "mm", expression: "120 mm", value: 120 },
    {
      id: "driver",
      name: "A",
      unit: "mm",
      expression: "B-5 mm",
      value: 115,
      binding: { sheetId: s.id, extrusionId: f.id, mode: "local" },
    },
  ];
  const out = solveProject(validateProject(JSON.parse(JSON.stringify(p))));
  expect(edgeLength(out.sheets[0], f.id + ":side0")).toBeCloseTo(115, 4);
  expect(edgeLength(out.sheets[0], f.id + ":side1")).toBeCloseTo(115, 4);
});
