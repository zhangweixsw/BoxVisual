import { it, expect } from "vitest";
import { blankProject, createSheet } from "../src/model";
import {
  initProject,
  faceEntities,
  appendFeature,
  holeFeature,
  hydrateProject,
} from "../src/cad";
import {
  newBatch,
  itemFromDraft,
  batchErrors,
  batchBefore,
} from "../src/holeBatch";
import { area, meshData } from "../src/geometry";
import { svgSheet } from "../src/export";
const setup = () => {
  const p = blankProject();
  p.sheets = [createSheet(80, 180)];
  initProject(p);
  return p;
};
const profile = {
  kind: "rectangle" as const,
  width: 30,
  height: 40,
  radius: 0,
};
function draft(s: ReturnType<typeof createSheet>, center: [number, number]) {
  return {
    sheetId: s.id,
    faceId: faceEntities(s)[0].id,
    closed: true,
    center,
    profile,
  };
}
it("cuts only the overlapping material of two out-of-bounds corner rectangles", () => {
  const p = setup(),
    s = p.sheets[0],
    b = newBatch(faceEntities(s)[0].id);
  b.holes = [
    itemFromDraft(s, draft(s, [75, 5])),
    itemFromDraft(s, draft(s, [75, 175])),
  ];
  expect(batchErrors(s, b)).toEqual({});
  const out = appendFeature(s, b);
  expect(out.polygon).toHaveLength(1);
  expect(Math.abs(area(out.polygon[0]))).toBeCloseTo(80 * 180 - 20 * 25 * 2, 6);
  expect(out.polygon[0]).toContainEqual([60, 25]);
  expect(out.polygon[0]).toContainEqual([60, 155]);
  expect(svgSheet(out)).toContain('width="80mm"');
  expect(meshData(out, 1).data.indices.length).toBeGreaterThan(0);
  p.sheets = [out];
  const saved = hydrateProject(JSON.parse(JSON.stringify(p)));
  expect(saved.sheets[0].polygon).toEqual(out.polygon);
  const before = batchBefore(saved.sheets[0], b.id);
  expect(Math.abs(area(before.polygon[0]))).toBe(80 * 180);
  const edited = structuredClone(b);
  edited.holes[0].enabled = false;
  expect(Math.abs(area(appendFeature(before, edited).polygon[0]))).toBeCloseTo(
    80 * 180 - 500,
    6,
  );
});
it("supports a legacy single-hole rectangle touching or crossing an outside edge", () => {
  const s = setup().sheets[0];
  for (const center of [
    [75, 90],
    [65, 90],
  ] as [number, number][]) {
    const out = appendFeature(s, holeFeature(s, draft(s, center)));
    expect(out.polygon).toHaveLength(1);
    expect(Math.abs(area(out.polygon[0]))).toBeLessThan(80 * 180);
  }
});
it("rejects non-overlap and keeps unrelated folded faces protected", () => {
  const s = setup().sheets[0];
  expect(() => holeFeature(s, draft(s, [120, 90]))).toThrow("没有有效重叠");
  s.creases = [
    {
      id: "middle",
      a: [40, 0],
      b: [40, 180],
      angle: 90,
      direction: "valley",
      side: 1,
    },
  ];
  const f = faceEntities(s).find((f) => f.polygon[0].some((p) => p[0] === 0))!;
  expect(() => holeFeature(s, { ...draft(s, [40, 90]), faceId: f.id })).toThrow(
    "折痕",
  );
});
