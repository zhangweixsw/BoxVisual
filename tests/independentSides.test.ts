import { it, expect } from "vitest";
import { blankProject, validateProject, type Project } from "../src/model";
import {
  initProject,
  appendFeature,
  extrusionFeature,
  edgeLength,
  hydrateProject,
} from "../src/cad";
import { angledExtrude } from "../src/extrusion";
import { solveProject } from "../src/solver";
import {
  canonicalBinding,
  otherEdgeLengths,
  setExtrusionSideLink,
} from "../src/dimensionRules";
import { paperDimensions } from "../src/netDimensions";

function paper(sharedDriver = false) {
  const p = initProject(blankProject());
  const s = p.sheets[0];
  const r = angledExtrude(s, { kind: "boundary", ring: 0, index: 1 }, 65, 90);
  p.sheets[0] = appendFeature(s, extrusionFeature(s, r));
  const f = p.sheets[0].cad!.features[0];
  if (sharedDriver)
    p.parameters = [
      {
        id: "a",
        name: "A",
        expression: "65 mm",
        value: 65,
        unit: "mm",
        binding: canonicalBinding(p.sheets[0], {
          sheetId: s.id,
          edgeId: f.id + ":side0",
          mode: "local",
        }),
      },
    ];
  return p;
}
function edit(p: Project, side: string, value: number) {
  const s = p.sheets[0],
    id = s.cad!.features[0].id + ":" + side;
  let parameter = p.parameters?.find((v) => v.binding?.edgeId === id);
  const binding = {
    sheetId: s.id,
    edgeId: id,
    mode: "local" as const,
    stage: s.cad!.features.at(-1)!.id,
    preservedLengths: otherEdgeLengths(s, id),
  };
  if (parameter)
    Object.assign(parameter, {
      expression: value + " mm",
      ast: undefined,
      binding,
    });
  else
    (p.parameters ??= []).push({
      id: side,
      name: side,
      unit: "mm",
      expression: value + " mm",
      value,
      binding,
    });
  return solveProject(p);
}
function unlock(p: Project) {
  const s = p.sheets[0],
    f = s.cad!.features[0];
  setExtrusionSideLink(p, s.id, f.id, false, f.id + ":side0");
  return p;
}
it.each(["side0", "side1"])(
  "unlocked %s changes independently and preserves all other lengths",
  (side) => {
    const p = unlock(paper()),
      s = p.sheets[0],
      f = s.cad!.features[0],
      id = f.id + ":" + side,
      holds = otherEdgeLengths(s, id),
      out = edit(p, side, 60);
    expect(edgeLength(out.sheets[0], id)).toBeCloseTo(60, 4);
    for (const [ref, length] of Object.entries(holds))
      expect(edgeLength(out.sheets[0], ref), ref).toBeCloseTo(length, 3);
    expect(out.parameters![0].binding!.extrusionId).toBeUndefined();
  },
);
it("converts an existing shared parameter without changing its ID or references", () => {
  let p = unlock(paper(true));
  expect(p.parameters![0].id).toBe("a");
  expect(p.parameters![0].binding!.extrusionId).toBeUndefined();
  p = edit(p, "side0", 60);
  const f = p.sheets[0].cad!.features[0];
  expect(edgeLength(p.sheets[0], f.id + ":side1")).toBeCloseTo(65, 4);
  expect(p.parameters!.length).toBe(1);
});
it("independent formulas and reopen retain unequal sides, IDs and folded geometry", () => {
  let p = edit(unlock(paper(true)), "side0", 60);
  p.parameters!.push({
    id: "source",
    name: "源",
    unit: "mm",
    expression: "63 mm",
    value: 63,
  });
  p.parameters![0].expression = "源 - 5 mm";
  p.parameters![0].ast = undefined;
  p = solveProject(p);
  const out = hydrateProject(validateProject(JSON.parse(JSON.stringify(p)))),
    f = out.sheets[0].cad!.features[0];
  expect(out.version).toBe(8);
  expect(edgeLength(out.sheets[0], f.id + ":side0")).toBeCloseTo(58, 4);
  expect(edgeLength(out.sheets[0], f.id + ":side1")).toBeCloseTo(65, 4);
  expect(out.sheets[0].creases[0].angle).toBe(90);
  const ds = paperDimensions(out, out.sheets[0]);
  expect(ds.some((d) => d.kind === "extrusion")).toBe(false);
  expect(
    ds
      .filter((d) => d.extrusionId === f.id)
      .every((d) => d.linkedSides === false),
  ).toBe(true);
});
it("relocking one independent driver restores two equal sides without an obsolete frozen edit", () => {
  let p = edit(unlock(paper(true)), "side0", 60);
  const s = p.sheets[0],
    f = s.cad!.features[0];
  setExtrusionSideLink(p, s.id, f.id, true, f.id + ":side0");
  p = solveProject(p);
  expect(p.parameters![0].id).toBe("a");
  for (const side of ["side0", "side1"])
    expect(edgeLength(p.sheets[0], f.id + ":" + side)).toBeCloseTo(60, 4);
  expect(p.sheets[0].cad!.localDimensions?.length).toBe(0);
});
it("multiple independent side drivers reject relinking without losing either parameter", () => {
  const p = edit(edit(unlock(paper()), "side0", 60), "side1", 62),
    before = JSON.stringify(p),
    s = p.sheets[0],
    f = s.cad!.features[0];
  expect(() =>
    setExtrusionSideLink(p, s.id, f.id, true, f.id + ":side0"),
  ).toThrow(/多个驱动/);
  expect(JSON.stringify(p)).toBe(before);
});
it("infeasible independent edits fail without mutating the source", () => {
  const p = unlock(paper()),
    raw = structuredClone(p);
  expect(() => edit(structuredClone(p), "side0", 2000)).toThrow(/无法|冲突/);
  expect(p).toEqual(raw);
});
it("recovery refreshes independent local edits from evaluated formula values", () => {
  const p = edit(unlock(paper(true)), "side0", 60);
  p.parameters!.push({
    id: "source",
    name: "源",
    unit: "mm",
    expression: "62 mm",
    value: 62,
  });
  p.parameters![0].expression = "源 - 5 mm";
  p.parameters![0].ast = undefined;
  const out = hydrateProject(validateProject(JSON.parse(JSON.stringify(p)))),
    f = out.sheets[0].cad!.features[0];
  expect(edgeLength(out.sheets[0], f.id + ":side0")).toBeCloseTo(57, 4);
  expect(edgeLength(out.sheets[0], f.id + ":side1")).toBeCloseTo(65, 4);
});
