import { it, expect } from "vitest";
import {
  initialState,
  generateManual,
  segmentPoints,
  curvePoint,
  type ManualRole,
} from "../src/manualDieline";
import { repairDieline, recognizeDieline } from "../src/dielineRepair";
import type { AiTask, AiPath } from "../src/illustrator";
import type { V2 } from "../src/model";
import reviewed from "./fixtures/illustrator-carton-reviewed.json";
const line = (id: string, a: V2, b: V2, layer = "刀模"): AiPath => ({
  id,
  layer,
  closed: false,
  nodes: [{ point: a }, { point: b }],
});
const rect = (id: string, x = 0, y = 0, w = 100, h = 100): AiPath => ({
  id,
  closed: true,
  nodes: (
    [
      [x, y],
      [x + w, y],
      [x + w, y + h],
      [x, y + h],
    ] as V2[]
  ).map((point) => ({ point })),
});
const task = (paths: AiPath[]): AiTask => ({
  protocol: 1,
  id: "repair-tests",
  document: "修复测试",
  ignored: 0,
  paths,
});
const allCut = (t: AiTask) => {
  const s = initialState(t);
  s.segments.forEach((e) => (e.role = "cut"));
  return s;
};
it("aligns a micrometer gap and builds a closed sheet without changing the input", () => {
  const t = task([
      line("a", [0, 0], [100, 0]),
      line("b", [100.0000043, 0], [100, 100]),
      line("c", [100, 100], [0, 100]),
      line("d", [0, 100], [0, 0]),
    ]),
    s = allCut(t),
    copy = structuredClone(s);
  const fixed = repairDieline(s);
  expect(s).toEqual(copy);
  expect(fixed.summary.aligned).toBe(1);
  expect(fixed.summary.maxMove).toBeCloseTo(0.0000043, 9);
  expect(generateManual(t, fixed.state).issues).toEqual([]);
});
it("does not bridge real 0.5 mm gaps or collapse short intended segments", () => {
  const s = allCut(
    task([
      line("a", [0, 0], [10, 0]),
      line("b", [10.5, 0], [20, 0]),
      line("tiny", [30, 0], [30.0005, 0]),
    ]),
  );
  const r = repairDieline(s);
  expect(r.summary.aligned).toBe(0);
  expect(r.state.segments).toHaveLength(3);
  expect(r.state.nodes["tiny@1"].point[0]).toBe(30.0005);
});
it("splits an exact T junction and never merges through the branch", () => {
  const s = allCut(
    task([line("a", [0, 0], [20, 0]), line("b", [10, 0], [10, 10])]),
  );
  const r = repairDieline(s);
  expect(r.summary.junctions).toBe(1);
  expect(r.state.segments).toHaveLength(3);
  expect(r.summary.merged).toBe(0);
});
it("snaps a near T junction and preserves a cubic curve through splitting", () => {
  const t = task([
      {
        id: "curve",
        closed: false,
        nodes: [
          { point: [0, 0], out: [0, 20] },
          { point: [20, 0], in: [20, 20] },
        ],
      },
      line("stem", [10, 15.000004], [10, 30]),
    ]),
    s = allCut(t);
  const r = repairDieline(s);
  expect(r.summary.junctions).toBe(1);
  const parts = r.state.segments.filter((e) => e.pathId === "curve");
  for (let i = 0; i <= 20; i++) {
    const t = i / 20,
      p = curvePoint(s, s.segments[0], t),
      q = curvePoint(
        r.state,
        parts[t <= 0.5 ? 0 : 1],
        t <= 0.5 ? t * 2 : (t - 0.5) * 2,
      );
    expect(q[0]).toBeCloseTo(p[0], 4);
    expect(q[1]).toBeCloseTo(p[1], 4);
  }
});
it("merges reversed consecutive collinear segments with provenance", () => {
  const s = allCut(
    task([line("a", [0, 0], [10, 0]), line("b", [20, 0], [10, 0])]),
  );
  const r = repairDieline(s);
  expect(r.state.segments).toHaveLength(1);
  expect(r.summary.merged).toBe(1);
  expect(r.state.segments[0].sourceIds).toEqual(["a#0", "b#0"]);
  expect(segmentPoints(r.state, r.state.segments[0])).toEqual([
    [0, 0],
    [20, 0],
  ]);
});
it("deduplicates partial overlaps into one continuous same-purpose line", () => {
  const s = allCut(
    task([line("a", [0, 0], [15, 0]), line("b", [10, 0], [20, 0])]),
  );
  const r = repairDieline(s);
  expect(r.state.segments).toHaveLength(1);
  const pts = segmentPoints(r.state, r.state.segments[0]);
  expect(Math.min(...pts.map((p) => p[0]))).toBe(0);
  expect(Math.max(...pts.map((p) => p[0]))).toBe(20);
});
it("preserves different classifications, layers, curves and locked geometry", () => {
  const s = allCut(
    task([line("a", [0, 0], [10, 0]), line("b", [10, 0], [20, 0])]),
  );
  s.segments[1].role = "fold";
  expect(repairDieline(s).state.segments).toHaveLength(2);
  s.segments[1].role = "cut";
  s.segments[1].layer = "锁定";
  const r = repairDieline(s, 0.001, ["锁定"]);
  expect(r.state).toEqual(s);
});
it("never moves an endpoint beyond tolerance through a snap chain", () => {
  const s = allCut(
    task([
      line("a", [0, 0], [0, 10]),
      line("b", [0.0008, 0], [3, 3]),
      line("c", [0.0016, 0], [5, 5]),
    ]),
  );
  const r = repairDieline(s);
  for (const [id, node] of Object.entries(s.nodes))
    expect(
      Math.hypot(
        node.point[0] - r.state.nodes[id].point[0],
        node.point[1] - r.state.nodes[id].point[1],
      ),
    ).toBeLessThanOrEqual(0.001000001);
});
it("recognizes closed outer cuts, straight shared folds and internal closed holes locally", () => {
  const t = task([
    rect("outer"),
    rect("hole", 10, 10, 10, 10),
    line("fold", [50, 0], [50, 100]),
  ]);
  const r = recognizeDieline(t, initialState(t));
  expect(
    r.state.segments
      .filter((e) => e.pathId === "outer")
      .every((e) => e.role === "cut"),
  ).toBe(true);
  expect(
    r.state.segments
      .filter((e) => e.pathId === "hole")
      .every((e) => e.role === "hole"),
  ).toBe(true);
  expect(r.state.segments.find((e) => e.pathId === "fold")?.role).toBe("fold");
  expect(generateManual(t, r.state).issues).toEqual([]);
});
it("respects explicit layer labels and never overwrites manual corrections", () => {
  const t = task([rect("outer"), line("score", [20, 20], [40, 20], "CREASE")]),
    s = initialState(t);
  const r = recognizeDieline(t, s);
  expect(r.state.segments.find((e) => e.pathId === "score")?.role).toBe("fold");
  const e = r.state.segments.find((e) => e.pathId === "score")!;
  e.role = "slit";
  e.assignment = "manual";
  const again = recognizeDieline(t, r.state);
  expect(again.state.segments.find((e) => e.pathId === "score")?.role).toBe(
    "slit",
  );
});
it("keeps ambiguous isolated geometry unknown and ignores old automatic roles", () => {
  const t = task([line("a", [0, 0], [10, 0])]);
  t.segmentRoles = { "a#0": "fold" };
  expect(recognizeDieline(t, initialState(t)).state.segments[0].role).toBe(
    "unknown",
  );
});
it("fixes actual microscopic carton endpoints without closing intentional gaps", () => {
  const t = reviewed as unknown as AiTask,
    s = allCut(t);
  const r = repairDieline(s);
  expect(r.state.nodes["path3@0"].point).toEqual(
    r.state.nodes["path9@0"].point,
  );
  expect(r.summary.maxMove).toBeLessThanOrEqual(0.001);
  expect(
    Math.abs(
      r.state.nodes["path11@0"].point[0] - r.state.nodes["path9@1"].point[0],
    ),
  ).toBeGreaterThan(0.49);
});
it("is idempotent so repeated checks do not create extra history or fragments", () => {
  const t = task([rect("outer"), line("fold", [50.000004, 0], [50, 100])]);
  const first = repairDieline(initialState(t));
  const again = repairDieline(first.state);
  expect(again.state).toEqual(first.state);
  expect(again.summary).toEqual({
    aligned: 0,
    junctions: 0,
    merged: 0,
    maxMove: 0,
  });
});
