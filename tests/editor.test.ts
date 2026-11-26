import { describe, it, expect } from "vitest";
import {
  createSheet,
  emptySelection,
  validateProject,
  blankProject,
} from "../src/model";
import {
  transformSelection,
  moveSelection3D,
  extrude,
  validateSheet,
  vertices,
  edgeList,
  addCrease,
} from "../src/editor";
import {
  primitiveSheet,
  pathSheet,
  flattenPath,
  pathData,
} from "../src/shapes";
import { svgSheet, pdfProject } from "../src/export";
import {
  subtract,
  replacePolygons,
  area,
  materialPoint,
} from "../src/geometry";
describe("component modeling", () => {
  it("moves only a selected paper vertex", () => {
    const s = createSheet(200, 100),
      selection = {
        ...emptySelection("point"),
        points: [{ ring: 0, index: 1 }],
      };
    const out = transformSelection(s, selection, [25, 10]);
    expect(out.polygon[0][1]).toEqual([225, 10]);
    expect(out.polygon[0][0]).toEqual([0, 0]);
    expect(s.polygon[0][1]).toEqual([200, 0]);
  });
  it("moves both endpoints of a selected boundary edge", () => {
    const s = createSheet(200, 100),
      selection = {
        ...emptySelection("edge"),
        edges: [{ kind: "boundary" as const, ring: 0, index: 1 }],
      };
    const out = transformSelection(s, selection, [30, 0]);
    expect(out.polygon[0]).toEqual([
      [0, 0],
      [230, 0],
      [230, 100],
      [0, 100],
    ]);
  });
  it("translates selected face material while retaining object coordinates", () => {
    const s = createSheet(200, 100),
      out = transformSelection(
        s,
        { ...emptySelection("face"), face: 0 },
        [10, 20],
      );
    expect(out.position).toEqual([0, 0, 0]);
    expect(out.polygon[0][0]).toEqual([10, 20]);
  });
  it("supports multi-point scale about the selection center", () => {
    const s = createSheet(200, 100),
      sel = {
        ...emptySelection("point"),
        points: [
          { ring: 0, index: 1 },
          { ring: 0, index: 2 },
        ],
      };
    const out = transformSelection(s, sel, [0, 0], [1, 0.5]);
    expect(out.polygon[0][1]).toEqual([200, 25]);
    expect(out.polygon[0][2]).toEqual([200, 75]);
  });
  it("rejects collapsed or self intersecting edits", () => {
    const s = createSheet(200, 100);
    s.polygon[0][1] = [0, 100];
    expect(() => validateSheet(s)).toThrow();
  });
  it("extrudes a boundary into material and creates a foldable hinge", () => {
    const s = createSheet(200, 100),
      out = extrude(s, { kind: "boundary", ring: 0, index: 1 }, 40)[0];
    expect(Math.abs(area(out.polygon[0]))).toBe(24000);
    expect(out.creases).toHaveLength(1);
    out.creases[0].angle = 90;
    expect(Math.abs(materialPoint(out, [240, 50], 1).y)).toBeCloseTo(40, 4);
  });
  it("does not permit extrusion of a curved edge or crease", () => {
    const s = primitiveSheet("ellipse", [0, 0], [200, 100]);
    expect(() =>
      extrude(s, { kind: "boundary", ring: 0, index: 0 }, 20),
    ).toThrow("曲线");
    expect(() => extrude(s, { kind: "crease", id: "x" }, 20)).toThrow();
  });
  it("prevents duplicate fold lines", () => {
    const s = createSheet(200, 100);
    addCrease(s, [100, 0], [100, 100]);
    expect(() => addCrease(s, [100, 100], [100, 0])).toThrow("已有");
  });
});
describe("pen and primitive contours", () => {
  it("creates a rectangle and rounded rectangle at real dimensions", () => {
    const rect = primitiveSheet("rectangle", [10, 20], [210, 120]),
      round = primitiveSheet("rounded", [10, 20], [210, 120], 12);
    expect(rect.outlinePath).toHaveLength(4);
    expect(round.outlinePath).toHaveLength(8);
    expect(svgSheet(round)).toContain(" C ");
    expect(svgSheet(round)).toContain('width="200mm" height="100mm"');
    validateSheet(round);
  });
  it("uses four editable cubic anchors for an ellipse", () => {
    const s = primitiveSheet("ellipse", [0, 0], [200, 100]);
    expect(vertices(s)).toHaveLength(4);
    expect(edgeList(s).length).toBeGreaterThan(4);
    expect(svgSheet(s)).toContain(" C ");
    expect(Math.abs(area(s.polygon[0]))).toBeCloseTo(Math.PI * 100 * 50, -1);
  });
  it("moves a pen anchor together with its handles", () => {
    const s = primitiveSheet("ellipse", [0, 0], [200, 100]),
      sel = { ...emptySelection("point"), points: [{ ring: 0, index: 0 }] },
      out = transformSelection(s, sel, [10, 0]);
    expect(out.outlinePath![0].point[0]).toBe(210);
    expect(out.outlinePath![0].in![0]).toBe(210);
    expect(out.polygon[0]).toEqual(flattenPath(out.outlinePath!));
  });
  it("preserves pen cubic segments through SVG and PDF export", () => {
    const s = pathSheet([
      { point: [0, 0], out: [50, -20] },
      { point: [100, 0], in: [80, 40] },
      { point: [100, 100] },
      { point: [0, 100] },
    ]);
    expect(pathData(s.outlinePath!)).toContain(" C 50 -20 80 40 100 0");
    const p = blankProject();
    p.sheets = [s];
    const pdf = new TextDecoder().decode(pdfProject(p));
    expect(svgSheet(s)).toContain(" C 50 -20 80 40 100 0");
    expect(pdf).toContain("%PDF-");
  });
  it("drops stale cubic metadata after boolean cuts", () => {
    const s = primitiveSheet("ellipse", [0, 0], [200, 100]),
      out = replacePolygons(
        s,
        subtract(s, [
          [90, 40],
          [110, 40],
          [110, 60],
          [90, 60],
        ]),
      )[0];
    expect(out.outlinePath).toBeUndefined();
    expect(out.polygon).toHaveLength(2);
  });
  it("opens old projects and round trips optional pen anchors", () => {
    const p = blankProject();
    expect(validateProject(p)).toEqual(p);
    p.sheets = [primitiveSheet("ellipse", [0, 0], [200, 100])];
    expect(validateProject(JSON.parse(JSON.stringify(p)))).toEqual(p);
    p.sheets[0].outlinePath![0].out = [NaN, 0];
    expect(() => validateProject(p)).toThrow();
  });
});

describe("measured 3D movement", () => {
  it("moves an object upward by an exact world Y distance without changing the net", () => {
    const s = createSheet(200, 100),
      out = moveSelection3D(s, emptySelection("object"), [0, 37.25, 0], 1);
    expect(out.position).toEqual([0, 37.25, 0]);
    expect(out.polygon).toEqual(s.polygon);
    expect(s.position).toEqual([0, 0, 0]);
  });
  it("does not stretch an uncreased material edge through a 3D move", () => {
    const s = createSheet(200, 100),
      sel = {
        ...emptySelection("edge"),
        edges: [{ kind: "boundary" as const, ring: 0, index: 1 }],
      };
    expect(() => moveSelection3D(s, sel, [15, 12.5, 0], 1)).toThrow("没有折痕");
    expect(s.position).toEqual([0, 0, 0]);
    expect(s.polygon[0][1]).toEqual([200, 0]);
  });
  it("does not lift the complete rotated paper when a material point is dragged", () => {
    const s = createSheet(200, 100);
    s.rotation = [0, 0, 90];
    expect(() =>
      moveSelection3D(
        s,
        { ...emptySelection("point"), points: [{ ring: 0, index: 0 }] },
        [0, 20, 0],
        1,
      ),
    ).toThrow("没有折痕");
    expect(s.position).toEqual([0, 0, 0]);
    expect(() =>
      moveSelection3D(s, emptySelection("object"), [0, NaN, 0], 1),
    ).toThrow();
  });
});
