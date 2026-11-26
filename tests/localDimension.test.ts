import { it, expect } from "vitest";
import { blankProject, createSheet, validateProject } from "../src/model";
import {
  initProject,
  replaySheet,
  hydrateProject,
  edgeLength,
  appendFeature,
  anchorPoint,
  createCut,
  extrusionFeature,
} from "../src/cad";
import { angledExtrude } from "../src/extrusion";
import { solveProject, measureBinding } from "../src/solver";
import { svgSheet } from "../src/export";
import { meshData } from "../src/geometry";

function strip(history = false) {
  const p = blankProject(),
    s = createSheet(300, 100);
  const creases = [100, 200].map((x, i) => ({
    id: "fold" + i,
    a: [x, 0] as [number, number],
    b: [x, 100] as [number, number],
    angle: 90,
    direction: "valley" as const,
    side: 1 as const,
  }));
  if (!history) s.creases = creases;
  p.sheets = [s];
  initProject(p);
  if (history)
    for (const c of creases)
      p.sheets[0] = appendFeature(p.sheets[0], {
        id: "feature" + c.id,
        kind: "crease",
        a: anchorPoint(p.sheets[0], c.a),
        b: anchorPoint(p.sheets[0], c.b),
        crease: c,
      });
  const at = p.sheets[0];
  p.parameters = [
    { id: "b", name: "B", expression: "100", value: 100, unit: "mm" },
    {
      id: "a",
      name: "A",
      expression: "B-5",
      value: 95,
      unit: "mm",
      binding: {
        sheetId: s.id,
        edgeId: "fold1",
        stage: at.cad!.features.at(-1)?.id || "base",
        mode: "local",
      },
    },
  ];
  return p;
}
for (const history of [false, true])
  it(`shortens only the target crease and connected contour in the three-panel strip (${history ? "feature" : "base"} creases)`, () => {
    const p = strip(history),
      out = solveProject(p),
      s = out.sheets[0];
    expect(s.creases[1].a[0]).toBeCloseTo(200, 6);
    expect(s.creases[1].a[1]).toBeCloseTo(2.5, 6);
    expect(s.creases[1].b[1]).toBeCloseTo(97.5, 6);
    expect(s.creases[0]).toEqual(p.sheets[0].creases[0]);
    for (const v of [
      [0, 0],
      [100, 0],
      [100, 100],
      [300, 0],
      [300, 100],
      [0, 100],
    ])
      expect(s.polygon[0]).toContainEqual(v);
    expect(
      s.polygon[0].some((v) => Math.hypot(v[0] - 200, v[1] - 2.5) < 1e-6),
    ).toBe(true);
    expect(
      s.polygon[0].some((v) => Math.hypot(v[0] - 200, v[1] - 97.5) < 1e-6),
    ).toBe(true);
    expect(measureBinding(s, p.parameters![1].binding!)).toBeCloseTo(95, 6);
    expect(svgSheet(s)).not.toEqual(svgSheet(p.sheets[0]));
    expect(meshData(s, 1).data.positions).not.toEqual(
      meshData(p.sheets[0], 1).data.positions,
    );
    const loaded = hydrateProject(
      validateProject(JSON.parse(JSON.stringify(out))),
    );
    expect(loaded.sheets[0].polygon).toEqual(s.polygon);
    expect(solveProject(loaded).sheets[0].polygon).toEqual(s.polygon);
    expect(replaySheet(s).topology).toEqual(s.topology);
  });
it("reapplies without accumulating deformation and keeps the material shape when unbinding", () => {
  let p = solveProject(strip(true));
  p.parameters![0].expression = "90";
  p.parameters![0].ast = undefined;
  p = solveProject(p);
  expect(p.sheets[0].creases[1].a[1]).toBeCloseTo(7.5, 6);
  p.parameters![1].expression = "B";
  p.parameters![1].ast = undefined;
  p = solveProject(p);
  expect(p.sheets[0].creases[1].a[1]).toBeCloseTo(5, 6);
  p.parameters![1].binding = undefined;
  p = solveProject(p);
  expect(p.sheets[0].creases[1].a[1]).toBeCloseTo(5, 6);
  expect(p.sheets[0].cad!.localDimensions![0].frozen).toBe(true);
  expect(
    hydrateProject(validateProject(JSON.parse(JSON.stringify(p)))).sheets[0]
      .polygon,
  ).toEqual(p.sheets[0].polygon);
});
it("edits a cut-derived edge locally while holding remote material vertices fixed", () => {
  const p = initProject(blankProject());
  p.sheets = [
    createCut(p.sheets[0], [
      [120, 0],
      [120, 180],
    ])[0],
  ];
  const s = p.sheets[0],
    edge = s.topology!.edges.find((e) => e.featureId)!;
  p.parameters = [
    {
      id: "a",
      name: "A",
      expression: "170",
      value: 170,
      unit: "mm",
      binding: {
        sheetId: s.id,
        edgeId: edge.id,
        stage: s.cad!.features.at(-1)!.id,
        mode: "local",
      },
    },
  ];
  const out = solveProject(p).sheets[0];
  expect(edgeLength(out, edge.id)).toBeCloseTo(170, 6);
  for (const v of s.polygon[0].filter((v) => v[0] !== 120))
    expect(out.polygon[0]).toContainEqual(v);
});
it("rejects incompatible dimensions on a shared edge without mutating the project", () => {
  const p = strip();
  p.parameters!.push({
    ...p.parameters![1],
    id: "c",
    name: "C",
    expression: "80",
    value: 80,
  });
  const raw = JSON.stringify(p);
  expect(() => solveProject(p)).toThrow("冲突");
  expect(JSON.stringify(p)).toBe(raw);
});
it("preserves the crease identities and angles of a paper strip made by consecutive extrusions", () => {
  const p = blankProject();
  p.sheets = [createSheet(100, 100)];
  initProject(p);
  for (let i = 0; i < 2; i++) {
    const s = p.sheets[0],
      e = s.topology!.edges.find(
        (e) => e.a[0] === 100 * (i + 1) && e.b[0] === 100 * (i + 1),
      )!;
    const result = angledExtrude(
      s,
      { kind: "boundary", ring: 0, index: e.index },
      100,
      60,
      [1, 0],
      "hinge" + i,
    );
    p.sheets[0] = appendFeature(s, extrusionFeature(s, result));
  }
  const s = p.sheets[0];
  p.parameters = [
    {
      id: "a",
      name: "A",
      unit: "mm",
      expression: "95",
      value: 95,
      binding: {
        sheetId: s.id,
        edgeId: "hinge1",
        stage: s.cad!.features.at(-1)!.id,
        mode: "local",
      },
    },
  ];
  const out = solveProject(p).sheets[0];
  expect(edgeLength(out, "hinge1")).toBeCloseTo(95, 6);
  expect(out.creases[0]).toEqual(s.creases[0]);
  expect(out.creases[1].angle).toBe(60);
  for (const v of [
    [0, 0],
    [100, 0],
    [100, 100],
    [300, 0],
    [300, 100],
    [0, 100],
  ])
    expect(out.polygon[0]).toContainEqual(v);
});
it("can dimension an adjacent contour segment created by a previous local edit", () => {
  const p = solveProject(strip(true)),
    s = p.sheets[0],
    e = s.topology!.edges.find(
      (e) =>
        e.id.includes(":local-segment:") &&
        Math.min(e.a[0], e.b[0]) === 100 &&
        Math.max(e.a[0], e.b[0]) === 200,
    )!;
  p.parameters!.push({
    id: "c",
    name: "C",
    expression: String(Math.hypot(e.a[0] - e.b[0], e.a[1] - e.b[1])),
    value: 0,
    unit: "mm",
    binding: {
      sheetId: s.id,
      edgeId: e.id,
      stage: s.cad!.features.at(-1)!.id,
      mode: "local",
    },
  });
  const out = solveProject(p).sheets[0];
  expect(edgeLength(out, "fold1")).toBeCloseTo(95, 6);
  expect(edgeLength(out, e.id)).toBeCloseTo(
    p.parameters![2].value || Math.hypot(e.a[0] - e.b[0], e.a[1] - e.b[1]),
    3,
  );
});

it("holds the fixed material datum when resizing its incident edge", () => {
  const p = initProject(blankProject()), s = p.sheets[0];
  p.parameters = [{ id: "a", name: "A", expression: "235", value: 235, unit: "mm", binding: { sheetId: s.id, edgeId: s.cad!.baseEdgeIds[0][0], stage: "base", mode: "local" } }];
  const out = solveProject(p).sheets[0];
  expect(out.polygon[0][0]).toEqual([0, 0]);
  expect(out.polygon[0][1][0]).toBeCloseTo(235, 6);
  expect(out.polygon[0].slice(2)).toEqual(s.polygon[0].slice(2));
});
