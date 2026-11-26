import { describe, it, expect } from "vitest";
import { createSheet, emptySelection } from "../src/model";
import { angledExtrude, edgeFrame } from "../src/extrusion";
import { materialPoint, area } from "../src/geometry";
import { svgSheet } from "../src/export";
import { selectionFrame } from "../src/editor";
describe("angled edge extrusion", () => {
  for (let index = 0; index < 4; index++)
    it(`raises a 90 degree flange at edge ${index} while holding the original paper`, () => {
      const s = createSheet(200, 100),
        edge = { kind: "boundary" as const, ring: 0, index },
        f = edgeFrame(s, edge),
        r = angledExtrude(s, edge, 30, 90);
      const q: [number, number] = [
        (f.a[0] + f.b[0]) / 2 + f.outward[0] * 30,
        (f.a[1] + f.b[1]) / 2 + f.outward[1] * 30,
      ];
      expect(materialPoint(r.sheet, q, 1).y).toBeCloseTo(30, 5);
      expect(materialPoint(r.sheet, [100, 50], 1).toArray()).toEqual([
        100, 0, 50,
      ]);
      expect(r.sheet.creases).toHaveLength(1);
      expect(s.creases).toHaveLength(0);
      expect(Math.abs(area(r.sheet.polygon[0]))).toBeCloseTo(
        20000 + f.length * 30,
      );
    });
  it("allows 0, 45 and negative angles and stable parameter replacement", () => {
    const s = createSheet(200, 100),
      edge = { kind: "boundary" as const, ring: 0, index: 1 };
    const first = angledExtrude(s, edge, 40, 90),
      flat = angledExtrude(
        first.base,
        first.source,
        20,
        0,
        first.direction,
        first.hingeId,
      ),
      slant = angledExtrude(s, edge, 40, 45),
      down = angledExtrude(s, edge, 40, -90);
    expect(flat.sheet.creases).toHaveLength(1);
    expect(flat.sheet.creases[0].id).toBe(first.hingeId);
    expect(materialPoint(flat.sheet, [220, 50], 1).y).toBe(0);
    expect(materialPoint(slant.sheet, [240, 50], 1).y).toBeCloseTo(
      40 / Math.sqrt(2),
    );
    expect(materialPoint(down.sheet, [240, 50], 1).y).toBeCloseTo(-40);
    expect(svgSheet(first.sheet)).toContain('width="240mm"');
  });
  it("keeps an axis-directed skewed strip and rejects inward or tangent growth", () => {
    const s = createSheet(200, 100),
      edge = { kind: "boundary" as const, ring: 0, index: 1 };
    const r = angledExtrude(s, edge, 50, 0, [3, 4]);
    expect(r.sheet.polygon[0]).toContainEqual([230, 140]);
    expect(() => angledExtrude(s, edge, 20, 0, [0, 1])).toThrow("平行");
    expect(() => angledExtrude(s, edge, 20, 0, [-1, 0])).toThrow("外侧");
  });
  it("reselects the new edge and can grow another panel from a folded flange", () => {
    const s = createSheet(200, 100),
      first = angledExtrude(s, { kind: "boundary", ring: 0, index: 1 }, 30, 90);
    const frame = selectionFrame(
      first.sheet,
      { ...emptySelection("edge"), edges: [first.edge] },
      1,
    );
    expect(Math.hypot(frame.elements[4], frame.elements[6])).toBeCloseTo(1);
    const second = angledExtrude(first.sheet, first.edge, 20, 0);
    expect(second.sheet.creases).toHaveLength(2);
    expect(materialPoint(second.sheet, [250, 50], 1).y).toBeCloseTo(50);
  });
});
