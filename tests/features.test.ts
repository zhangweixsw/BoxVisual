import { it, expect } from "vitest";
import {
  blankProject,
  createSheet,
  uid,
  validateProject,
  bounds,
} from "../src/model";
import {
  initProject,
  faceEntities,
  holeFeature,
  appendFeature,
  edgeLength,
  hydrateProject,
  createCut,
  edgeEntity,
  captureCadChanges,
} from "../src/cad";
import { solveProject } from "../src/solver";
import { penDraft, resizeHoleProfile } from "../src/holeSketch";
import { pathSheet } from "../src/shapes";
import { edgeList } from "../src/editor";
import { projectBytes } from "../src/files";
function setup() {
  const p = initProject(blankProject());
  p.sheets = [createSheet(150, 100)];
  initProject(p);
  return p;
}
it("drives a rectangular-hole derived edge through profile reconstruction", () => {
  const p = setup(),
    s = p.sheets[0],
    f = holeFeature(s, {
      sheetId: s.id,
      faceId: faceEntities(s)[0].id,
      closed: true,
      center: [70, 50],
      profile: { kind: "rectangle", width: 30, height: 20, radius: 0 },
    });
  p.sheets[0] = appendFeature(s, f);
  const edge = p.sheets[0].topology!.edges.find(
    (e) => e.featureId === f.id && Math.abs(e.a[1] - e.b[1]) < 1e-5,
  )!;
  p.parameters = [
    {
      id: uid(),
      name: "孔宽",
      value: 0,
      unit: "mm",
      expression: "45",
      binding: { sheetId: s.id, edgeId: edge.id, stage: f.id },
    },
  ];
  const out = solveProject(p);
  expect(edgeLength(out.sheets[0], edge.id)).toBeCloseTo(45, 4);
  expect(bounds(out.sheets[0].polygon.slice(1)).h).toBeCloseTo(20, 4);
});
it("drives a straight pen-hole edge while keeping its corners perpendicular", () => {
  const p = setup(),
    s = p.sheets[0],
    d = penDraft(
      s.id,
      faceEntities(s)[0].id,
      [
        { point: [40, 30] },
        { point: [70, 30] },
        { point: [70, 60] },
        { point: [40, 60] },
      ],
      true,
    ),
    f = holeFeature(s, d);
  p.sheets[0] = appendFeature(s, f);
  const edge = p.sheets[0].topology!.edges.find(
    (e) => e.featureId === f.id && Math.abs(e.a[1] - e.b[1]) < 1e-5,
  )!;
  p.parameters = [
    {
      id: uid(),
      name: "钢笔边",
      value: 0,
      unit: "mm",
      expression: "40",
      binding: { sheetId: s.id, edgeId: edge.id, stage: f.id },
    },
  ];
  const out = solveProject(p);
  expect(edgeLength(out.sheets[0], edge.id)).toBeCloseTo(40, 3);
});
it("keeps IDs when cutting an already folded sheet and round trips version 2", () => {
  const p = setup();
  p.sheets[0].creases = [
    {
      id: uid(),
      a: [75, 0],
      b: [75, 100],
      angle: 90,
      direction: "valley",
      side: 1,
    },
  ];
  delete p.sheets[0].cad;
  delete p.sheets[0].topology;
  initProject(p);
  p.sheets = createCut(p.sheets[0], [
    [0, 40],
    [150, 40],
  ]);
  const decoded = JSON.parse(new TextDecoder().decode(projectBytes(p)));
  expect(hydrateProject(validateProject(decoded)).sheets.length).toBe(2);
  expect(edgeList(p.sheets[0]).every((e) => e.ref.id)).toBe(true);
});
it("migrates legacy base geometry without inventing features and rejects corrupt CAD", () => {
  const p = blankProject(),
    s = p.sheets[0],
    before = structuredClone(s.polygon);
  const migrated = hydrateProject(validateProject(p));
  expect(migrated.sheets[0].cad!.features).toEqual([]);
  expect(migrated.sheets[0].polygon).toEqual(before);
  migrated.sheets[0].cad!.fixedVertex = 99999;
  expect(() => validateProject(migrated)).toThrow("建模历史");
});
it("checks diameter parameters and atomic rollback when a hole becomes invalid", () => {
  const p = setup(),
    s = p.sheets[0],
    f = holeFeature(s, {
      sheetId: s.id,
      faceId: faceEntities(s)[0].id,
      closed: true,
      center: [75, 50],
      profile: { kind: "circle", width: 10, height: 10, radius: 0 },
    });
  p.sheets[0] = appendFeature(s, f);
  p.parameters = [
    {
      id: uid(),
      name: "直径",
      unit: "mm",
      expression: "24",
      value: 0,
      binding: {
        sheetId: s.id,
        featureId: f.id,
        property: "width",
        stage: f.id,
      },
    },
  ];
  const result = solveProject(p);
  expect(bounds(result.sheets[0].polygon.slice(1)).w).toBeCloseTo(24, 4);
  p.parameters[0].expression = "200";
  delete p.parameters[0].ast;
  const before = JSON.stringify(p);
  expect(() => solveProject(p)).toThrow();
  expect(JSON.stringify(p)).toBe(before);
});
it("resizes pen previews in millimeters and splits highlight segments at folds", () => {
  const s = setup().sheets[0],
    d = penDraft(
      s.id,
      faceEntities(s)[0].id,
      [
        { point: [10, 10] },
        { point: [30, 10] },
        { point: [30, 30] },
        { point: [10, 30] },
      ],
      true,
    ),
    profile = resizeHoleProfile(d.profile, "width", 40);
  expect(profile.nodes![1].point[0] - profile.nodes![0].point[0]).toBe(40);
  s.creases = [
    {
      id: uid(),
      a: [75, 0],
      b: [75, 100],
      angle: 90,
      direction: "valley",
      side: 1,
    },
  ];
  const top = edgeEntity(s, { kind: "boundary", ring: 0, index: 0 });
  expect(edgeList(s).filter((e) => e.ref.id === top.id)).toHaveLength(2);
});

it("replays downstream contour edits without freezing upstream crease anchors", () => {
  const p = setup(),
    s = p.sheets[0],
    f = {
      id: uid(),
      kind: "crease" as const,
      a: {
        edgeId: s.cad!.baseEdgeIds[0][0],
        t: 0.5,
        uv: [0.5, 0] as [number, number],
      },
      b: {
        edgeId: s.cad!.baseEdgeIds[0][2],
        t: 0.5,
        uv: [0.5, 1] as [number, number],
      },
      crease: {
        id: uid(),
        a: [75, 0] as [number, number],
        b: [75, 100] as [number, number],
        angle: 90,
        direction: "valley" as const,
        side: 1 as const,
      },
    };
  p.sheets[0] = appendFeature(s, f);
  const next = structuredClone(p);
  next.sheets[0].polygon[0][1][0] += 10;
  next.sheets[0].polygon[0][2][0] += 10;
  captureCadChanges(p, next);
  next.parameters = [
    {
      id: uid(),
      name: "基础宽",
      value: 0,
      expression: "180",
      unit: "mm",
      binding: {
        sheetId: s.id,
        stage: "base",
        edgeId: s.cad!.baseEdgeIds[0][0],
      },
    },
  ];
  const out = solveProject(next);
  expect(out.sheets[0].creases[0].a[0]).toBeCloseTo(90, 3);
  expect(bounds(out.sheets[0].polygon).w).toBeCloseTo(190, 3);
});

it("keeps curve identity and curved flags after adding crease features", () => {
  const p = setup();
  const s = pathSheet([
    { point: [0, 0], out: [40, -10] },
    { point: [100, 0], in: [80, 20] },
    { point: [100, 100] },
    { point: [0, 100] },
  ]);
  initProject({ ...p, sheets: [s] });
  const out = appendFeature(s, {
    id: uid(),
    kind: "crease",
    a: { uv: [0, 0.6] },
    b: { uv: [1, 0.6] },
    crease: {
      id: uid(),
      a: [0, 60],
      b: [100, 60],
      angle: 30,
      direction: "valley",
      side: 1,
    },
  });
  expect(out.topology!.edges[0].id).toBe(s.cad!.baseEdgeIds[0][0]);
  expect(out.topology!.edges[0].curved).toBe(true);
  expect(() => edgeLength(out, out.topology!.edges[0].id)).toThrow("曲线");
});
