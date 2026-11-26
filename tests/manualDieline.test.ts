import { it, expect } from "vitest";
import {
  initialState,
  generateManual,
  splitSegment,
  curvePoint,
  moveNode,
  addLine,
  loadDraft,
  traceRings,
  segmentPoints,
  type EditState,
} from "../src/manualDieline";
import type { AiTask, AiPath } from "../src/illustrator";
import type { V2 } from "../src/model";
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
  id: "manual-test",
  document: "手动刀模",
  ignored: 0,
  paths,
});
const classified = (t: AiTask) => {
  const s = initialState(t);
  s.segments.forEach((e) => (e.role = "cut"));
  return s;
};
it("never trusts legacy classifications and blocks unknown geometry", () => {
  const t = task([rect("outer")]);
  t.segmentRoles = { "outer#0": "fold" };
  const s = initialState(t);
  expect(s.segments.every((e) => e.role === "unknown")).toBe(true);
  expect(generateManual(t, s).result).toBeNull();
});
it("builds explicit material, holes, open slits and zero-degree folds", () => {
  const t = task([
    rect("outer"),
    rect("hole", 20, 20, 10, 10),
    {
      id: "fold",
      closed: false,
      nodes: [{ point: [50, 0] }, { point: [50, 100] }],
    },
    {
      id: "slit",
      closed: false,
      nodes: [{ point: [60, 40] }, { point: [70, 40] }],
    },
  ]);
  const s = classified(t);
  s.segments.forEach((e) => {
    if (e.pathId === "hole") e.role = "hole";
    if (e.pathId === "fold") e.role = "fold";
    if (e.pathId === "slit") e.role = "slit";
  });
  const r = generateManual(t, s);
  expect(r.issues).toEqual([]);
  expect(r.result?.sheets).toHaveLength(1);
  expect(r.result?.sheets[0].polygon).toHaveLength(2);
  expect(r.result?.sheets[0].creases).toHaveLength(1);
  expect(r.result?.sheets[0].creases[0].angle).toBe(0);
  expect(r.result?.sheets[0].cuts).toHaveLength(1);
});
it("does not infer holes or folds from nested cuts", () => {
  const t = task([rect("outer"), rect("inner", 20, 20, 10, 10)]);
  const r = generateManual(t, classified(t));
  expect(r.issues.some((i) => i.message.includes("嵌套切线"))).toBe(true);
  expect(r.result).toBeNull();
});
it("rejects open and self intersecting holes and holes outside material", () => {
  const t = task([rect("outer"), rect("hole", 120, 20, 10, 10)]),
    s = classified(t);
  s.segments
    .filter((e) => e.pathId === "hole")
    .forEach((e) => (e.role = "hole"));
  expect(
    generateManual(t, s).issues.some((i) => i.message.includes("内部")),
  ).toBe(true);
  s.segments.pop();
  expect(traceRings(s, "hole").issues.length).toBeGreaterThan(0);
  const bow = initialState(
    task([
      {
        id: "bow",
        closed: true,
        nodes: (
          [
            [0, 0],
            [30, 30],
            [0, 30],
            [30, 0],
          ] as V2[]
        ).map((point) => ({ point })),
      },
    ]),
  );
  bow.segments.forEach((e) => (e.role = "hole"));
  expect(traceRings(bow, "hole").issues.length).toBeGreaterThan(0);
});
it("traces a hole assembled from independent paths", () => {
  const t = task([rect("outer")]),
    s = classified(t);
  for (const [a, b] of [
    [
      [20, 20],
      [30, 20],
    ],
    [
      [30, 20],
      [30, 30],
    ],
    [
      [30, 30],
      [20, 30],
    ],
    [
      [20, 30],
      [20, 20],
    ],
  ] as [V2, V2][]) {
    const id = addLine(s, a, b);
    s.segments.find((e) => e.id === id)!.role = "hole";
  }
  expect(generateManual(t, s).issues).toEqual([]);
});
it("preserves a cubic curve exactly when split and retains roles", () => {
  const t = task([
      {
        id: "curve",
        closed: false,
        nodes: [
          { point: [0, 0], out: [20, 50] },
          { point: [100, 0], in: [70, -40] },
        ],
      },
    ]),
    s = classified(t),
    original = structuredClone(s),
    e = s.segments[0];
  splitSegment(s, e.id, 0.37);
  expect(s.segments.map((e) => e.role)).toEqual(["cut", "cut"]);
  for (let i = 0; i <= 20; i++) {
    const t = i / 20,
      which = t <= 0.37 ? 0 : 1,
      local = which === 0 ? t / 0.37 : (t - 0.37) / 0.63;
    const a = curvePoint(original, e, t),
      b = curvePoint(s, s.segments[which], local);
    expect(b[0]).toBeCloseTo(a[0], 8);
    expect(b[1]).toBeCloseTo(a[1], 8);
  }
});
it("moves handles along with anchors and preserves stable segment IDs", () => {
  const s = initialState(
    task([
      {
        id: "c",
        closed: false,
        nodes: [{ point: [0, 0], out: [10, 20] }, { point: [40, 0] }],
      },
    ]),
  );
  moveNode(s, "c@0", [5, 8]);
  expect(s.nodes["c@0"].out).toEqual([15, 28]);
  expect(s.segments[0].id).toBe("c#0");
});
it("round trips geometry, roles, history and original snapshot; rejects malformed drafts", () => {
  const t = task([rect("outer")]),
    s = classified(t),
    before = structuredClone(s);
  splitSegment(s, s.segments[0].id, 0.5);
  const d = loadDraft(
    JSON.parse(
      JSON.stringify({
        format: "boxvisual-dieline",
        version: 1,
        original: t,
        state: s,
        history: [before],
        future: [],
      }),
    ),
  );
  expect(d.state).toEqual(s);
  expect(d.history[0]).toEqual(before);
  expect(d.original).toEqual(t);
  expect(() =>
    loadDraft({
      ...d,
      state: { ...s, segments: [{ ...s.segments[0], a: "missing" }] },
    }),
  ).toThrow();
});
it("reports curved, boundary and dangling folds without reclassifying", () => {
  const t = task([
      rect("outer"),
      {
        id: "curve",
        closed: false,
        nodes: [{ point: [20, 20], out: [40, 40] }, { point: [80, 20] }],
      },
    ]),
    s = classified(t);
  s.segments.find((e) => e.pathId === "curve")!.role = "fold";
  expect(
    generateManual(t, s).issues.some((i) => i.message.includes("曲线")),
  ).toBe(true);
  s.segments = s.segments.filter((e) => e.pathId !== "curve");
  s.segments[0].role = "fold";
  expect(generateManual(t, s).issues.length).toBeGreaterThan(0);
});
it("keeps multiple independent sheets and explicit cuts free of inferred folds", () => {
  const t = task([rect("a"), rect("b", 150)]),
    r = generateManual(t, classified(t));
  expect(r.issues).toEqual([]);
  expect(r.result?.sheets).toHaveLength(2);
  expect(r.result?.sheets.every((s) => !s.creases.length)).toBe(true);
});
