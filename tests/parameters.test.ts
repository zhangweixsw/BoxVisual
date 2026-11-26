import { describe, it, expect } from "vitest";
import { blankProject, createSheet, uid, type V2 } from "../src/model";
import {
  initProject,
  edgeEntity,
  faceEntities,
  appendFeature,
  holeFeature,
  holeShape,
  validateHole,
  createCut,
  replaySheet,
} from "../src/cad";
import { solveProject, measureBinding, qrSolve } from "../src/solver";
import { parameterValues } from "../src/expressions";
import { bounds } from "../src/model";
import { materialPoint } from "../src/geometry";
import type { Parameter } from "../src/cadTypes";
function setup() {
  const p = initProject(blankProject());
  p.sheets = [createSheet(100, 60, "外盒"), createSheet(97, 40, "内衬")];
  initProject(p);
  return p;
}
function dimension(
  p: ReturnType<typeof setup>,
  sheet: number,
  index: number,
  name: string,
  expression: string,
): Parameter {
  const s = p.sheets[sheet];
  return {
    id: uid(),
    name,
    expression,
    value: 0,
    unit: "mm",
    binding: {
      sheetId: s.id,
      edgeId: edgeEntity(s, { kind: "boundary", ring: 0, index }).id,
      stage: s.cad!.features.at(-1)?.id || "base",
    },
  };
}
describe("v5 parameter geometry", () => {
  it("evaluates units, references, renaming AST and rejects cycles", () => {
    const b: Parameter = {
        id: "b",
        name: "B",
        unit: "mm",
        expression: "100",
        value: 0,
      },
      a: Parameter = {
        id: "a",
        name: "A",
        unit: "mm",
        expression: "B - 3 mm",
        value: 0,
      };
    const r = parameterValues([a, b]);
    expect(r[0].value).toBe(97);
    r[1].name = "盒宽";
    expect(parameterValues(r)[0].value).toBe(97);
    expect(() =>
      parameterValues([
        { ...a, expression: "B", ast: undefined },
        { ...b, expression: "A" },
      ]),
    ).toThrow("循环");
    expect(() => parameterValues([{ ...b, expression: "10/0" }])).toThrow("零");
  });
  for (const [expression, w] of [
    ["B", 120],
    ["B - 3 mm", 117],
    ["B * 0.8", 96],
  ] as const)
    it("solves cross-object " + expression, () => {
      const p = setup();
      p.parameters = [
        dimension(p, 0, 0, "B", "120"),
        dimension(p, 1, 0, "A", expression),
      ];
      const out = solveProject(p);
      expect(bounds(out.sheets[0].polygon).w).toBeCloseTo(120, 3);
      expect(bounds(out.sheets[1].polygon).w).toBeCloseTo(w, 3);
      expect(out.sheets[0].polygon[0][0]).toEqual([0, 0]);
      expect(out.sheets[0].polygon[0][1][1]).toBeCloseTo(0, 4);
    });
  it("replays extrusion, folds and proportional hole centers without scaling hole sizes", () => {
    const p = setup(),
      s = p.sheets[0],
      edge = edgeEntity(s, { kind: "boundary", ring: 0, index: 1 });
    const ext = appendFeature(s, {
      id: "ex",
      kind: "extrude",
      edgeId: edge.id,
      length: 20,
      angle: 90,
      direction: [1, 0],
      hingeId: "hinge",
    });
    const face = faceEntities(ext).find((f) =>
      f.polygon[0].some((p) => p[0] === 0),
    )!;
    const hf = holeFeature(ext, {
      sheetId: s.id,
      faceId: face.id,
      profile: { kind: "circle", width: 10, height: 10, radius: 0 },
      center: [50, 30],
      closed: true,
    });
    p.sheets[0] = appendFeature(ext, hf);
    p.parameters = [
      {
        ...dimension(p, 0, 0, "B", "120"),
        binding: {
          sheetId: s.id,
          edgeId: edgeEntity(s, { kind: "boundary", ring: 0, index: 0 }).id,
          stage: "base",
        },
      },
    ];
    const out = solveProject(p).sheets[0];
    expect(bounds(out.polygon.slice(1)).w).toBeCloseTo(10, 3);
    expect(bounds(out.polygon.slice(1)).x).toBeCloseTo(55, 2);
    expect(materialPoint(out, [139.99, 30], 1).y).toBeGreaterThan(19.9);
  });
  it("allows outside-edge notches while rejecting existing-hole overlaps", () => {
    const p = setup(),
      s = p.sheets[0],
      face = faceEntities(s)[0];
    expect(() =>
      validateHole(
        s,
        face.id,
        holeShape(
          { kind: "rectangle", width: 40, height: 20, radius: 0 },
          [5, 5],
        ),
      ),
    ).not.toThrow();
    const f = holeFeature(s, {
        sheetId: s.id,
        faceId: face.id,
        profile: { kind: "circle", width: 10, height: 10, radius: 0 },
        center: [50, 30],
        closed: true,
      }),
      out = appendFeature(s, f);
    expect(() =>
      validateHole(
        out,
        face.id,
        holeShape(
          { kind: "circle", width: 10, height: 10, radius: 0 },
          [50, 30],
        ),
      ),
    ).toThrow();
  });
  it("rejects conflicting dimensions without altering the input", () => {
    const p = setup();
    p.parameters = [
      dimension(p, 0, 0, "A", "120"),
      dimension(p, 0, 2, "B", "100"),
    ];
    const json = JSON.stringify(p);
    expect(() => solveProject(p)).toThrow("冲突");
    expect(JSON.stringify(p)).toBe(json);
  });
  it("tracks stable IDs through saves and cut-derived driving dimensions", () => {
    const p = setup();
    p.sheets = [
      createCut(p.sheets[0], [
        [50, 0],
        [50, 60],
      ])[0],
    ];
    const s = p.sheets[0],
      cut = s.topology!.edges.find((e) => e.featureId)!;
    p.parameters = [
      {
        id: uid(),
        name: "切边",
        expression: "75",
        unit: "mm",
        value: 75,
        binding: {
          sheetId: s.id,
          edgeId: cut.id,
          stage: s.cad!.features.at(-1)!.id,
        },
      },
    ];
    const out = solveProject(p);
    expect(measureBinding(out.sheets[0], p.parameters[0].binding!)).toBeCloseTo(
      75,
      3,
    );
    expect(
      replaySheet(
        JSON.parse(JSON.stringify(out.sheets[0])),
      ).topology!.edges.map((e) => e.id),
    ).toEqual(out.sheets[0].topology!.edges.map((e) => e.id));
  });
  it("solves QR without normal-equation instability", () => {
    expect(
      qrSolve(
        [
          [1, 1],
          [1, -1],
        ],
        [4, 2],
      )[0],
    ).toBeCloseTo(3);
  });
});
