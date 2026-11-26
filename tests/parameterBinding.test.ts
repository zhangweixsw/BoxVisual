import { hasDrivingDependents } from "../src/expressions";
import { createSheet } from "../src/model";
import { it, expect } from "vitest";
import { blankProject, validateProject } from "../src/model";
import { initProject, edgeLength, hydrateProject } from "../src/cad";
import { solveProject } from "../src/solver";
import { meshData } from "../src/geometry";
import { svgSheet } from "../src/export";
function initial() {
  const p = initProject(blankProject()),
    s = p.sheets[0];
  p.parameters = [
    {
      id: "b",
      name: "B",
      expression: "180",
      value: 180,
      unit: "mm",
      binding: {
        sheetId: s.id,
        edgeId: s.cad!.baseEdgeIds[0][1],
        stage: "base",
      },
    },
    { id: "a", name: "A", expression: "B-2", value: 178, unit: "mm" },
  ];
  return p;
}
it("unbound formulas only compute values, while binding the same parameter drives both representations", () => {
  const before = initial(),
    unbound = solveProject(before);
  expect(unbound.parameters![1].value).toBe(178);
  expect(unbound.sheets[0].polygon).toEqual(before.sheets[0].polygon);
  const s = unbound.sheets[0];
  s.cad!.preserveAngles = false;
  unbound.parameters![1].binding = {
    sheetId: s.id,
    edgeId: s.cad!.baseEdgeIds[0][3],
    stage: "base",
  };
  const driven = solveProject(unbound),
    out = driven.sheets[0];
  expect(edgeLength(out, s.cad!.baseEdgeIds[0][3])).toBeCloseTo(178, 3);
  expect(edgeLength(out, s.cad!.baseEdgeIds[0][1])).toBeCloseTo(180, 3);
  expect(out.polygon[0][0]).toEqual([0, 0]);
  expect(svgSheet(out)).not.toEqual(svgSheet(s));
  expect(meshData(out, 1).data.positions).not.toEqual(
    meshData(s, 1).data.positions,
  );
});
it("retains default shape protection, free-shape preference, bindings and IDs through saving", () => {
  const p = initial(),
    s = p.sheets[0];
  p.parameters![1].binding = {
    sheetId: s.id,
    edgeId: s.cad!.baseEdgeIds[0][3],
    stage: "base",
  };
  expect(() => solveProject(p)).toThrow("保持直角与平行");
  s.cad!.preserveAngles = false;
  const out = solveProject(p);
  const loaded = hydrateProject(
    validateProject(JSON.parse(JSON.stringify(out))),
  );
  expect(loaded.sheets[0].cad!.preserveAngles).toBe(false);
  expect(loaded.parameters![1].binding).toEqual(p.parameters![1].binding);
  expect(solveProject(loaded).sheets[0].polygon).toEqual(out.sheets[0].polygon);
});
it("rejects malformed shape constraint preferences", () => {
  const p = initial();
  (p.sheets[0].cad as any).preserveAngles = "false";
  expect(() => validateProject(p)).toThrow("建模历史");
});

it("recognizes value parameters that drive other dimensions indirectly", () => {
  const p = initial(),
    other = createSheet(100, 60);
  p.sheets.push(other);
  initProject(p);
  p.parameters!.push({
    id: "c",
    name: "C",
    value: 0,
    expression: "A",
    unit: "mm",
    binding: {
      sheetId: other.id,
      stage: "base",
      edgeId: other.cad!.baseEdgeIds[0][0],
    },
  });
  const out = solveProject(p);
  expect(hasDrivingDependents("a", out.parameters!)).toBe(true);
  expect(hasDrivingDependents("missing", out.parameters!)).toBe(false);
  expect(edgeLength(out.sheets[1], other.cad!.baseEdgeIds[0][0])).toBeCloseTo(
    178,
    3,
  );
});
