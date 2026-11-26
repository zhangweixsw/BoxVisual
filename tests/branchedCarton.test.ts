import { it, expect } from "vitest";
import data from "./fixtures/illustrator-branched-carton.json";
import {
  initialState,
  generateManual,
  traceRings,
  type EditState,
} from "../src/manualDieline";
import {
  repairDieline,
  recognizeDieline,
  seedNamedRoles,
} from "../src/dielineRepair";
import { compilePanels, area, panels } from "../src/geometry";
import type { AiTask, AiPath } from "../src/illustrator";
import type { V2 } from "../src/model";
const line = (id: string, a: V2, b: V2): AiPath => ({
  id,
  closed: false,
  nodes: [{ point: a }, { point: b }],
});
const outer: AiPath = {
  id: "outer",
  closed: true,
  nodes: (
    [
      [0, 0],
      [100, 0],
      [100, 100],
      [0, 100],
    ] as V2[]
  ).map((point) => ({ point })),
};
const task = (paths: AiPath[]): AiTask => ({
  protocol: 1,
  id: "internal-cut",
  document: "内部切割",
  ignored: 0,
  paths,
});
const classify = (t: AiTask, folds: string[] = []) => {
  const s = initialState(t);
  s.segments.forEach((e) => {
    e.role = folds.includes(e.pathId) ? "fold" : "cut";
    e.assignment = "manual";
  });
  return s;
};
it("imports this actual branched carton with all interior cuts retained and the same hinges as explicit slits", () => {
  const t = data as unknown as AiTask,
    original = initialState(t),
    repaired = repairDieline(seedNamedRoles(t, original)),
    detected = recognizeDieline(t, repaired.state);
  const unknown = detected.state.segments
    .filter((e) => e.role === "unknown")
    .map((e) => e.id);
  expect(unknown.length).toBe(12);
  const corrected = structuredClone(detected.state);
  corrected.segments
    .filter((e) => e.role === "unknown")
    .forEach((e) => {
      e.role = "cut";
      e.assignment = "manual";
    });
  expect(traceRings(corrected, "cut").issues.length).toBeGreaterThan(0);
  const baseline = structuredClone(corrected);
  baseline.segments
    .filter((e) => unknown.includes(e.id))
    .forEach((e) => (e.role = "slit"));
  const input = structuredClone(corrected),
    result = generateManual(t, corrected),
    reference = generateManual(t, baseline);
  expect(corrected).toEqual(input);
  expect(result.issues).toEqual([]);
  expect(reference.issues).toEqual([]);
  expect(result.result?.sheets[0].polygon).toEqual(
    reference.result?.sheets[0].polygon,
  );
  expect(result.result?.sheets[0].creases).toEqual(
    reference.result?.sheets[0].creases,
  );
  expect(result.result?.sheets[0].cuts).toEqual(
    reference.result?.sheets[0].cuts,
  );
  expect(result.result?.sheets[0].cuts).toHaveLength(12);
  expect(result.result?.sheets[0].creases).toHaveLength(18);
  const sheet = result.result!.sheets[0],
    compiled = compilePanels(sheet),
    seen = new Set<number>(),
    queue = [compiled.root];
  while (queue.length) {
    const id = queue.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const edge of compiled.graph[id]) queue.push(edge.to);
  }
  expect(seen.size).toBe(compiled.pieces.length);
  const folded = structuredClone(sheet);
  folded.creases.forEach((c) => (c.angle = 45));
  const preview = panels(folded, 1);
  const referenceFolded = structuredClone(reference.result!.sheets[0]);
  referenceFolded.creases.forEach((c) => (c.angle = 45));
  expect(preview.warnings).toEqual(panels(referenceFolded, 1).warnings);
  expect(
    preview.panels.every((p) => p.matrix.elements.every(Number.isFinite)),
  ).toBe(true);

  expect(result.result?.warnings.some((w) => w.includes("内部切线"))).toBe(
    true,
  );
});
it.each([
  [
    [20, 20],
    [40, 20],
  ],
  [
    [50, 0],
    [50, 20],
  ],
] as [V2, V2][])(
  "accepts a floating or boundary-attached interior cut without removing material (%j)",
  (a, b) => {
    const t = task([
        outer,
        line("cut", a, b),
        line("fold", [70, 0], [70, 100]),
      ]),
      r = generateManual(t, classify(t, ["fold"]));
    expect(r.issues).toEqual([]);
    const sheet = r.result!.sheets[0];
    expect(Math.abs(area(sheet.polygon[0]))).toBeCloseTo(10000, 6);
    expect(sheet.cuts).toHaveLength(1);
    expect(sheet.creases).toHaveLength(1);
    expect(compilePanels(sheet).graph.some((es) => es.length)).toBe(true);
  },
);
it("allows a partial cut along a fold while retaining a real folding connection", () => {
  const t = task([
      outer,
      line("cut", [50, 40], [50, 60]),
      line("fold", [50, 0], [50, 100]),
    ]),
    r = generateManual(t, classify(t, ["fold"]));
  expect(r.issues).toEqual([]);
  const s = r.result!.sheets[0];
  expect(s.cuts).toHaveLength(1);
  expect(
    compilePanels(s).graph.some((es) =>
      es.some((e) => e.c.id === s.creases[0].id),
    ),
  ).toBe(true);
});
it("blocks a cut that completely severs a folding hinge with a specific explanation", () => {
  const t = task([
      outer,
      line("cut", [50, 0], [50, 100]),
      line("fold", [50, 0], [50, 100]),
    ]),
    r = generateManual(t, classify(t, ["fold"]));
  expect(r.issues.some((i) => i.message.includes("完全切断"))).toBe(true);
});
it("does not silently drop cuts outside the material", () => {
  const t = task([outer, line("outside", [0, 50], [-20, 50])]),
    r = generateManual(t, classify(t));
  expect(
    r.issues.some(
      (i) => i.message.includes("材料外") && i.ids.includes("outside#0"),
    ),
  ).toBe(true);
  expect(r.result).toBeNull();
});
it("detects an exterior interval even when both cut endpoints lie in a concave sheet", () => {
  const shape: AiPath = {
    id: "concave",
    closed: true,
    nodes: (
      [
        [0, 0],
        [100, 0],
        [100, 100],
        [70, 100],
        [70, 30],
        [30, 30],
        [30, 100],
        [0, 100],
      ] as V2[]
    ).map((point) => ({ point })),
  };
  const t = task([shape, line("outside", [20, 60], [80, 60])]),
    r = generateManual(t, classify(t));
  expect(r.issues.some((i) => i.message.includes("材料外"))).toBe(true);
});
it("keeps missing outer edges and self-intersection blocked", () => {
  const open = task([
    line("a", [0, 0], [100, 0]),
    line("b", [100, 0], [100, 100]),
    line("c", [100, 100], [0, 100]),
  ]);
  expect(generateManual(open, classify(open)).result).toBeNull();
  const bow = task([
    {
      id: "bow",
      closed: true,
      nodes: (
        [
          [0, 0],
          [100, 100],
          [0, 100],
          [100, 0],
        ] as V2[]
      ).map((point) => ({ point })),
    },
  ]);
  expect(
    generateManual(bow, classify(bow)).issues.some((i) =>
      i.message.includes("自交"),
    ),
  ).toBe(true);
});
it("does not infer a hole from nested cut loops when an open cut is also present", () => {
  const inner: AiPath = {
    id: "inner",
    closed: true,
    nodes: (
      [
        [20, 20],
        [40, 20],
        [40, 40],
        [20, 40],
      ] as V2[]
    ).map((point) => ({ point })),
  };
  const t = task([outer, inner, line("cut", [60, 60], [70, 60])]);
  expect(
    generateManual(t, classify(t)).issues.some((i) =>
      i.message.includes("嵌套切线"),
    ),
  ).toBe(true);
});
