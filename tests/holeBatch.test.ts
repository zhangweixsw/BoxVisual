import { it, expect } from "vitest";
import {
  blankProject,
  createSheet,
  validateProject,
  uid,
  bounds,
} from "../src/model";
import {
  initProject,
  faceEntities,
  appendFeature,
  holeFeature,
  hydrateProject,
  edgeLength,
} from "../src/cad";
import {
  newBatch,
  itemFromDraft,
  resolveBatch,
  resizePattern,
  batchErrors,
  actualGaps,
  asBatch,
  batchBefore,
  detachHoles,
} from "../src/holeBatch";
import { solveProject } from "../src/solver";
import { svgSheet } from "../src/export";
import type { HolePattern } from "../src/cadTypes";
function setup() {
  const p = initProject(blankProject()),
    s = p.sheets[0],
    faceId = faceEntities(s)[0].id,
    b = newBatch(faceId);
  b.holes = [
    itemFromDraft(s, {
      sheetId: s.id,
      faceId,
      profile: { kind: "rectangle", width: 20, height: 10, radius: 0 },
      center: [30, 30],
      closed: true,
    }),
  ];
  return { p, s, b };
}
function pattern(
  b: ReturnType<typeof newBatch>,
  kind: HolePattern["kind"] = "horizontal",
): HolePattern {
  return {
    id: uid(),
    sourceId: b.holes[0].id,
    members: [],
    kind,
    count: 3,
    rows: 2,
    columns: 3,
    spacing: "gap",
    gapX: 5,
    gapY: 8,
  };
}
it("cuts multiple profiles atomically and restores the full support face for editing", () => {
  const { p, s, b } = setup();
  b.holes.push({
    ...structuredClone(b.holes[0]),
    id: uid(),
    uv: [0.6, 0.5],
    profile: { kind: "circle", width: 12, height: 12, radius: 0 },
  });
  p.sheets[0] = appendFeature(s, b);
  expect(p.sheets[0].polygon.length).toBe(3);
  expect(s.polygon.length).toBe(1);
  expect(batchBefore(p.sheets[0], b.id).polygon).toEqual(s.polygon);
  expect(
    hydrateProject(validateProject(JSON.parse(JSON.stringify(p)))).sheets[0]
      .topology,
  ).toEqual(p.sheets[0].topology);
});
it("keeps true projected gaps for rotated, mixed-size line members and records independent offsets", () => {
  const { p, s, b } = setup();
  let out = resizePattern(b, pattern(b), p);
  out.holes[1].independent = true;
  out.holes[1].profile = {
    kind: "rectangle",
    width: 30,
    height: 10,
    radius: 0,
  };
  out.holes[1].rotation = 45;
  let r = resolveBatch(s, out);
  expect(
    actualGaps(r, out.patterns[0]).every((g) => Math.abs(g.gap - 5) < 0.001),
  ).toBe(true);
  out.holes[1].offset = [3, 0];
  r = resolveBatch(s, out);
  expect(actualGaps(r, out.patterns[0])[0].gap).toBeCloseTo(8, 5);
  expect(r[2].center[0]).toBeCloseTo(
    30 + 10 + 5 + Math.SQRT1_2 * 40 + 5 + 10,
    5,
  );
});
it("preserves grid row and column centers after a single member exception", () => {
  const { p, s, b } = setup();
  const out = resizePattern(b, pattern(b, "grid"), p),
    before = resolveBatch(s, out).map((h) => h.center);
  out.holes[4].independent = true;
  out.holes[4].profile.width = 24;
  expect(resolveBatch(s, out).map((h) => h.center)).toEqual(before);
  expect(
    actualGaps(resolveBatch(s, out), out.patterns[0]).some(
      (g) => Math.abs(g.gap - (g.axis ? 8 : 5)) > 0.001,
    ),
  ).toBe(true);
});
it("preserves member IDs while changing count and protects adjusted or referenced members", () => {
  const { p, b } = setup();
  let out = resizePattern(b, pattern(b), p),
    ids = out.holes.map((h) => h.id);
  out = resizePattern(out, { ...out.patterns[0], count: 4 }, p);
  expect(out.holes.slice(0, 3).map((h) => h.id)).toEqual(ids);
  out.holes[3].independent = true;
  expect(() => resizePattern(out, { ...out.patterns[0], count: 2 }, p)).toThrow(
    "孔 4",
  );
  out.holes[3].independent = false;
  p.parameters = [
    {
      id: "d",
      name: "孔宽",
      expression: "20",
      value: 20,
      unit: "mm",
      binding: {
        sheetId: p.sheets[0].id,
        featureId: out.id,
        holeId: out.holes[3].id,
        property: "width",
      },
    },
  ];
  expect(() => resizePattern(out, { ...out.patterns[0], count: 2 }, p)).toThrow(
    "引用",
  );
});
it("detaches selected members at their effective locations without moving the remaining material", () => {
  const { p, s, b } = setup();
  const arranged = resizePattern(b, pattern(b), p),
    before = resolveBatch(s, arranged),
    out = detachHoles(s, arranged, [arranged.holes[1].id]);
  expect(
    resolveBatch(s, out).find((h) => h.item.id === arranged.holes[1].id)!
      .center,
  ).toEqual(before[1].center);
  expect(out.patterns[0].members.length).toBe(2);
  expect(out.patterns[0].count).toBe(3);
  expect(out.patterns[0].slots).toEqual([0, 2]);
  expect(resolveBatch(s, out)[2].center).toEqual(before[2].center);
});
it("rejects overlapping, touching and non-overlapping members, permits edge notches and ignores disabled holes", () => {
  const { s, b } = setup();
  b.holes.push({ ...structuredClone(b.holes[0]), id: uid() });
  expect(Object.keys(batchErrors(s, b)).length).toBe(2);
  b.holes[1].enabled = false;
  expect(batchErrors(s, b)).toEqual({});
  b.holes[0].uv = [0, 0];
  expect(batchErrors(s, b)).toEqual({});
  b.holes[0].uv = [-1, -1];
  expect(Object.keys(batchErrors(s, b)).length).toBe(1);
});
it("binds formulas to a specific member and rebuilds the inherited layout", () => {
  const { p, s, b } = setup();
  const out = resizePattern(b, pattern(b), p);
  p.sheets[0] = appendFeature(s, out);
  p.parameters = [
    {
      id: "d",
      name: "孔宽",
      expression: "16",
      value: 16,
      unit: "mm",
      binding: {
        sheetId: s.id,
        featureId: out.id,
        holeId: out.holes[1].id,
        property: "width",
        stage: out.id,
      },
    },
  ];
  const solved = solveProject(p),
    f = solved.sheets[0].cad!.features[0];
  expect(f.kind).toBe("holeBatch");
  if (f.kind === "holeBatch") {
    expect(f.holes[1].independent).toBe(true);
    expect(resolveBatch(s, f)[1].profile.width).toBe(16);
    expect(actualGaps(resolveBatch(s, f), f.patterns[0])[0].gap).toBeCloseTo(
      5,
      5,
    );
  }
});
it("migrates a legacy single hole without changing its edge sources or dimension binding", () => {
  const { p, s, b } = setup(),
    d = {
      sheetId: s.id,
      faceId: b.faceId,
      center: [30, 30] as [number, number],
      profile: b.holes[0].profile,
      closed: true,
    },
    f = holeFeature(s, d);
  const old = appendFeature(s, f),
    batch = asBatch(f),
    newer = appendFeature(s, batch);
  expect(newer.topology!.edges.map((e) => e.id)).toEqual(
    old.topology!.edges.map((e) => e.id),
  );
  expect(batch.id).toBe(f.id);
  p.sheets[0] = newer;
  p.parameters = [
    {
      id: "w",
      name: "旧孔宽",
      expression: "15",
      value: 15,
      unit: "mm",
      binding: {
        sheetId: s.id,
        featureId: f.id,
        property: "width",
        stage: f.id,
      },
    },
  ];
  expect(solveProject(p).parameters![0].value).toBe(15);
});
it("keeps local paper deformation when a batch is created in newly extended material", () => {
  const { p, s } = setup();
  p.parameters = [
    {
      id: "a",
      name: "A",
      expression: "220",
      value: 220,
      unit: "mm",
      binding: {
        sheetId: s.id,
        edgeId: s.cad!.baseEdgeIds[0][1],
        stage: "base",
        mode: "local",
      },
    },
  ];
  const changed = solveProject(p),
    paper = changed.sheets[0],
    faceId = faceEntities(paper)[0].id,
    batch = newBatch(faceId);
  batch.holes = [
    itemFromDraft(paper, {
      sheetId: s.id,
      faceId,
      center: [230, 195],
      profile: { kind: "circle", width: 4, height: 4, radius: 0 },
      closed: true,
    }),
  ];
  changed.sheets[0] = appendFeature(paper, batch);
  const solved = solveProject(changed);
  expect(solved.sheets[0].polygon.length).toBe(2);
  expect(svgSheet(solved.sheets[0])).toContain("CUT");
  expect(edgeLength(solved.sheets[0], s.cad!.baseEdgeIds[0][1])).toBeCloseTo(
    220,
    3,
  );
});
it("moves a face-relative pattern anchor while preserving physical hole sizes and gaps", () => {
  const { p, s, b } = setup(),
    arranged = resizePattern(b, pattern(b), p);
  p.sheets[0] = appendFeature(s, arranged);
  p.parameters = [
    {
      id: "w",
      name: "纸宽",
      expression: "300",
      value: 300,
      unit: "mm",
      binding: {
        sheetId: s.id,
        edgeId: s.cad!.baseEdgeIds[0][0],
        stage: "base",
      },
    },
  ];
  const out = solveProject(p).sheets[0],
    r = resolveBatch(
      batchBefore(out, arranged.id),
      out.cad!.features[0] as typeof arranged,
    );
  expect(r[0].center[0]).toBeCloseTo(37.5, 3);
  expect(r[0].profile.width).toBe(20);
  expect(actualGaps(r, arranged.patterns[0])[0].gap).toBeCloseTo(5, 3);
});
it("keeps detached grid slots and serialization valid without moving the remaining members", () => {
  const { p, s, b } = setup(),
    arranged = resizePattern(b, pattern(b, "grid"), p),
    before = resolveBatch(s, arranged),
    out = detachHoles(s, arranged, [arranged.holes[4].id]);
  p.sheets[0] = appendFeature(s, out);
  expect(() => validateProject(JSON.parse(JSON.stringify(p)))).not.toThrow();
  const r = resolveBatch(s, out);
  expect(r.map((h) => h.center)).toEqual(before.map((h) => h.center));
  expect(actualGaps(r, out.patterns[0]).length).toBeGreaterThan(0);
});
