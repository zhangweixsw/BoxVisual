import { it, expect } from "vitest";
import { blankProject } from "../src/model";
import { initProject, faceEntities, appendFeature } from "../src/cad";
import {
  newBatch,
  itemFromDraft,
  resolveBatch,
  batchErrors,
  resizePattern,
} from "../src/holeBatch";
function setup() {
  const p = initProject(blankProject()),
    s = p.sheets[0],
    faceId = faceEntities(s)[0].id,
    b = newBatch(faceId);
  b.holes = [
    itemFromDraft(s, {
      sheetId: s.id,
      faceId,
      center: [40, 40],
      profile: { kind: "rounded", width: 20, height: 20, radius: 50 },
      closed: true,
    }),
  ];
  return { p, s, b };
}
it("keeps invalid radius drafts editable with a red selection placeholder while rejecting the model cut", () => {
  const { s, b } = setup(),
    raw = JSON.stringify(b);
  expect(() => resolveBatch(s, b)).toThrow("圆角");
  const h = resolveBatch(s, b, true)[0];
  expect(h.error).toContain("圆角");
  expect(h.profile.radius).toBe(50);
  expect(h.shape.polygon[0].length).toBe(4);
  expect(batchErrors(s, b)[h.item.id]).toContain("圆角");
  expect(() => appendFeature(s, b)).toThrow("孔 1");
  expect(JSON.stringify(b)).toBe(raw);
  b.holes[0].profile.radius = 3;
  expect(batchErrors(s, b)).toEqual({});
  expect(appendFeature(s, b).polygon.length).toBe(2);
});
it("handles an invalid inherited source across the entire array without throwing during preview", () => {
  const { p, s, b } = setup(),
    arranged = resizePattern(
      b,
      {
        id: "pat",
        sourceId: b.holes[0].id,
        members: [],
        kind: "horizontal",
        count: 3,
        rows: 1,
        columns: 3,
        spacing: "gap",
        gapX: 5,
        gapY: 5,
      },
      p,
    );
  expect(resolveBatch(s, arranged, true).length).toBe(3);
  expect(Object.keys(batchErrors(s, arranged)).length).toBe(3);
});
it("can disable an invalid standalone profile without cutting its placeholder", () => {
  const { s, b } = setup();
  b.holes[0].enabled = false;
  expect(batchErrors(s, b)).toEqual({});
  expect(appendFeature(s, b).polygon).toEqual(s.polygon);
  b.holes[0].enabled = true;
  expect(() => appendFeature(s, b)).toThrow("圆角");
});
it("allows valid sub-millimeter hole widths rather than applying independent-sheet limits", () => {
  const { s, b } = setup();
  b.holes[0].profile = { kind: "rectangle", width: 0.5, height: 20, radius: 0 };
  expect(batchErrors(s, b)).toEqual({});
  const h = resolveBatch(s, b)[0];
  expect(
    Math.max(...h.shape.polygon[0].map((p) => p[0])) -
      Math.min(...h.shape.polygon[0].map((p) => p[0])),
  ).toBeCloseTo(0.5, 6);
  expect(appendFeature(s, b).polygon.length).toBe(2);
});
it("reports self-intersecting pen drafts without invoking pair intersections on invalid geometry", () => {
  const { s, b } = setup();
  b.holes[0].profile = {
    kind: "pen",
    width: 20,
    height: 20,
    radius: 0,
    nodes: [
      { point: [-10, -10] },
      { point: [10, 10] },
      { point: [-10, 10] },
      { point: [10, -10] },
    ],
  };
  b.holes.push({
    ...structuredClone(b.holes[0]),
    id: "second",
    uv: [0.5, 0.5],
  });
  expect(() => batchErrors(s, b)).not.toThrow();
  expect(Object.keys(batchErrors(s, b)).length).toBe(2);
  expect(() => appendFeature(s, b)).toThrow();
});
