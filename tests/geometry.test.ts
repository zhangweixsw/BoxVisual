import { describe, it, expect } from "vitest";
import {
  createSheet,
  example,
  circle,
  validateProject,
  rectangle,
} from "../src/model";
import {
  area,
  subtract,
  splitLine,
  splitPolyline,
  replacePolygons,
  extendEdge,
  meshData,
  materialPoint,
  panels,
  contains,
  resolveAssembly,
  creaseSegments,
} from "../src/geometry";
import { svgSheet, pdfProject } from "../src/export";
const materialArea = (polys: ReturnType<typeof subtract>) =>
  polys.reduce(
    (a, p) =>
      a +
      Math.abs(area(p[0])) -
      p.slice(1).reduce((a, r) => a + Math.abs(area(r)), 0),
    0,
  );
describe("material geometry", () => {
  it("subtracts a round hole without changing outside dimensions", () => {
    const s = createSheet(200, 100);
    const p = subtract(s, circle([100, 50], 10, 128));
    expect(p).toHaveLength(1);
    expect(p[0]).toHaveLength(2);
    expect(materialArea(p)).toBeCloseTo(20000 - Math.PI * 100, 0);
    expect(contains([100, 50], p[0])).toBe(false);
  });
  it("splits a holed sheet and preserves material area", () => {
    const s = createSheet(200, 100);
    s.polygon.push(circle([100, 50], 15));
    const parts = splitLine(s.polygon, [100, 0], [100, 100]).flat();
    expect(parts).toHaveLength(2);
    expect(materialArea(parts)).toBeCloseTo(materialArea([s.polygon]), 5);
  });
  it("supports polyline cutting between outer boundaries", () => {
    const s = createSheet(200, 100);
    const parts = splitPolyline(s, [
      [80, 0],
      [110, 50],
      [80, 100],
    ]);
    expect(parts).toHaveLength(2);
    expect(materialArea(parts)).toBeCloseTo(20000, 5);
  });
  it("extends material outward rather than scaling holes", () => {
    const s = createSheet(200, 100);
    s.polygon.push(circle([50, 50], 10));
    const p = extendEdge(s, 1, 30);
    expect(materialArea(p) - materialArea([s.polygon])).toBeCloseTo(3000, 5);
    expect(p[0][1]).toHaveLength(s.polygon[1].length);
    for (const point of p[0][1])
      expect(Math.hypot(point[0] - 50, point[1] - 50)).toBeCloseTo(10, 8);
    expect(contains([50, 50], p[0])).toBe(false);
  });
  it("retains stable identity for first cut component, creates new identities for others", () => {
    const s = createSheet(200, 100);
    const parts = replacePolygons(
      s,
      splitLine(s.polygon, [100, 0], [100, 100]).flat(),
    );
    expect(parts[0].id).toBe(s.id);
    expect(parts[1].id).not.toBe(s.id);
  });
  it("clips crease exports at holes and outer boundary", () => {
    const s = createSheet(200, 100);
    s.polygon.push([
      [90, 40],
      [110, 40],
      [110, 60],
      [90, 60],
    ]);
    const seg = creaseSegments(s.polygon, { a: [0, 50], b: [200, 50] });
    expect(seg).toEqual([
      [
        [0, 50],
        [90, 50],
      ],
      [
        [110, 50],
        [200, 50],
      ],
    ]);
  });
});
describe("fold mapping and mesh", () => {
  it("does not export a cut boundary as a duplicate crease", () => {
    const s = createSheet(200, 100);
    expect(creaseSegments(s.polygon, { a: [0, 0], b: [200, 0] })).toHaveLength(
      0,
    );
  });
  it("folds all tray walls to 45 mm above the bottom", () => {
    const s = example().sheets[0];
    for (const p of [
      [135, 0],
      [270, 105],
      [135, 210],
      [0, 105],
    ] as [number, number][]) {
      expect(materialPoint(s, p, 1).y).toBeCloseTo(45, 4);
    }
    expect(materialPoint(s, [135, 105], 1).y).toBeCloseTo(0, 4);
    expect(panels(s, 1).warnings).toHaveLength(0);
  });
  it("keeps crease points continuous at every fold progress", () => {
    const s = example().sheets[0];
    for (const f of [0, 0.25, 0.5, 1])
      for (const p of [
        [45, 45],
        [225, 45],
        [225, 165],
        [45, 165],
      ] as [number, number][]) {
        expect(materialPoint(s, p, f).y).toBeCloseTo(0, 4);
      }
  });
  it("triangulates holed paper without covering the hole", () => {
    const s = createSheet(200, 100);
    s.polygon.push(circle([100, 50], 15));
    const { data } = meshData(s, 0);
    let sum = 0;
    for (let i = 0; i < data.indices.length; i += 3) {
      const triangle = data.indices
        .slice(i, i + 3)
        .map((j) => [data.uv[j * 2], data.uv[j * 2 + 1]] as [number, number]);
      sum += Math.abs(area(triangle));
    }
    expect(sum).toBeCloseTo(materialArea([s.polygon]), 4);
  });
  it("reports cyclic crease networks instead of implying exact closure", () => {
    const s = createSheet(200, 100);
    s.creases = [
      {
        id: "a",
        a: [100, 0],
        b: [100, 100],
        angle: 90,
        direction: "valley",
        side: 1,
      },
      {
        id: "b",
        a: [0, 50],
        b: [200, 50],
        angle: 90,
        direction: "valley",
        side: 1,
      },
    ];
    expect(panels(s, 1).warnings.join()).toContain("闭环");
  });
});
describe("exports and project persistence", () => {
  it("exports a 200 x 100 mm sheet without scaling or triangulation edges", () => {
    const s = createSheet(200, 100, "<安全&名称>");
    const svg = svgSheet(s);
    expect(svg).toContain('width="200mm" height="100mm"');
    expect(svg).toContain('viewBox="0 0 200 100"');
    expect(svg).toContain("&lt;安全&amp;名称&gt;");
    expect(svg.match(/<path/g)).toHaveLength(1);
    expect(svg).toContain('id="FOLD_VALLEY"');
  });
  it("writes vector PDF with mm to point conversion", () => {
    const p = example();
    p.sheets = [createSheet(200, 100)];
    const str = new TextDecoder().decode(pdfProject(p));
    expect(str).toContain("/MediaBox [0 0 566.92913386 283.46456693]");
    expect(str).toContain("%PDF-");
  });
  it("round trips project including assembly, rejects malformed values", () => {
    const p = example("liner");
    expect(validateProject(JSON.parse(JSON.stringify(p)))).toEqual(p);
    const bad = structuredClone(p);
    bad.sheets[0].position[0] = NaN;
    expect(() => validateProject(bad)).toThrow();
    const badVersion = { ...p, version: 99 };
    expect(() => validateProject(badVersion)).toThrow();
  });
  it("detects deleted assembly material references", () => {
    const p = example("liner");
    p.attachments.push({
      id: "a",
      kind: "glue",
      a: p.sheets[0].id,
      b: p.sheets[1].id,
      pointA: [135, 105],
      pointB: [85, 55],
      offset: [0, 1, 0],
    });
    expect(resolveAssembly(p).warnings.join()).toContain("失效");
  });
});
