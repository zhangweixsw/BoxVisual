import { it, expect } from "vitest";
import { recognizeAi, type AiTask } from "../src/illustrator";
import { compilePanels, area } from "../src/geometry";
import { applySuggestions } from "../src/aiRecognition";
import reviewed from "./fixtures/illustrator-carton-reviewed.json";
it("imports a rounded concave non-rectangular sheet with a straight hinge", () => {
  const task: AiTask = {
    protocol: 1,
    id: "irregular",
    document: "curved",
    ignored: 0,
    paths: [
      {
        id: "outline",
        closed: true,
        nodes: [
          { point: [0, 20], out: [0, 0] },
          { point: [20, 0], in: [0, 0] },
          { point: [80, 0], out: [100, 0] },
          { point: [100, 20], in: [100, 0] },
          { point: [100, 100] },
          { point: [70, 80] },
          { point: [30, 100] },
          { point: [0, 100] },
        ],
      },
      {
        id: "hinge",
        closed: false,
        nodes: [{ point: [0, 60] }, { point: [100, 60] }],
      },
    ],
    segmentRoles: { "hinge#0": "fold" },
  };
  const r = recognizeAi(task, 0.1, {}, true);
  expect(r.errors).toEqual([]);
  expect(r.sheets).toHaveLength(1);
  expect(r.sheets[0].polygon[0].length).toBeGreaterThan(8);
  expect(Math.abs(area(r.sheets[0].polygon[0]))).toBeLessThan(10000);
  expect(compilePanels(r.sheets[0]).pieces).toHaveLength(2);
});
it("allows curved internal cuts without reporting them as unsupported folds", () => {
  const task: AiTask = {
    protocol: 1,
    id: "slitcurve",
    document: "curve",
    ignored: 0,
    paths: [
      {
        id: "outer",
        closed: true,
        nodes: [
          [0, 0],
          [100, 0],
          [100, 100],
          [0, 100],
        ].map((p) => ({ point: p as [number, number] })),
      },
      {
        id: "curve",
        closed: false,
        nodes: [
          { point: [30, 30], out: [30, 50] },
          { point: [60, 30], in: [60, 50] },
        ],
      },
    ],
    segmentRoles: { "curve#0": "cut" },
  };
  const r = recognizeAi(task, 0.1, {}, true);
  expect(r.errors).toEqual([]);
  expect(r.sheets[0].cuts!.length).toBeGreaterThan(1);
  const fold = recognizeAi(
    { ...task, segmentRoles: { "curve#0": "fold" } },
    0.1,
    {},
    true,
  );
  expect(fold.errors.filter((e) => e.includes("曲线折痕"))).toHaveLength(1);
});
it("does not apply AI ignore suggestions to the physical outer boundary", () => {
  const task = reviewed as unknown as AiTask,
    r = recognizeAi(task, 0.1, {}, true);
  const candidate = applySuggestions(
    {
      summary: "test",
      suggestions: [
        {
          segmentId: "path10#0",
          role: "ignore",
          confidence: 0.99,
          reason: "incorrect model suggestion",
        },
      ],
    },
    new Set(["path10#0"]),
    r,
    {},
  );
  expect(candidate).toEqual({});
  const next = recognizeAi(task, 0.1, candidate, true);
  expect(next.errors).toEqual([]);
  expect(next.sheets).toHaveLength(1);
});
