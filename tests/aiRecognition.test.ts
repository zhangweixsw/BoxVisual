import { it, expect } from "vitest";
import {
  validateReview,
  parseReview,
  applySuggestions,
  reviewBody,
} from "../src/aiRecognition";
import { recognizeAi, type AiTask } from "../src/illustrator";
const task: AiTask = {
  protocol: 1,
  id: "review",
  document: "data",
  ignored: 0,
  paths: [
    {
      id: "p",
      closed: true,
      nodes: [
        [0, 0],
        [100, 0],
        [100, 100],
        [0, 100],
      ].map((p) => ({ point: p as [number, number] })),
    },
  ],
};
const good = {
  summary: "保留",
  suggestions: [
    {
      segmentId: "p#0",
      role: "cut" as const,
      confidence: 0.95,
      reason: "外沿",
    },
  ],
};
it("rejects hallucinated, duplicate and malformed model assignments", () => {
  for (const patch of [
    { segmentId: "fake#0" },
    { confidence: 2 },
    { role: "delete" },
    { confidence: NaN },
  ])
    expect(() =>
      validateReview(
        { ...good, suggestions: [{ ...good.suggestions[0], ...patch }] },
        task,
      ),
    ).toThrow();
  expect(() =>
    validateReview(
      { ...good, suggestions: [...good.suggestions, ...good.suggestions] },
      task,
    ),
  ).toThrow();
  expect(() =>
    parseReview({ choices: [{ message: { content: "not json" } }] }, task),
  ).toThrow();
});
it("applies only reviewed selections and leaves task coordinates intact", () => {
  const before = JSON.stringify(task),
    r = recognizeAi(task);
  expect(applySuggestions(good, new Set(), r, {})).toEqual({});
  const roles = applySuggestions(good, new Set(["p#0"]), r, {});
  expect(roles).toEqual({ "p:0": "cut" });
  expect(JSON.stringify(task)).toBe(before);
});
it("builds multimodal request without API keys or unrelated project objects", () => {
  const body = reviewBody(task, "data:image/png;base64,AA", "vision");
  expect(body.messages[1].content).toHaveLength(2);
  expect(JSON.stringify(body)).not.toContain("apiKey");
  expect(() => reviewBody(task, "image", "")).toThrow();
  expect(
    parseReview(
      {
        choices: [
          {
            message: { content: "```json\n" + JSON.stringify(good) + "\n```" },
          },
        ],
      },
      task,
    ),
  ).toEqual(good);
});
it("ignores a complete open auxiliary path without consuming contour branches", () => {
  const source = structuredClone(task);
  source.paths.push({
    id: "aux",
    closed: false,
    nodes: [{ point: [10, 10] }, { point: [50, 50] }],
  });
  const r = recognizeAi(source, 0.1, { "aux:0": "ignore" });
  expect(r.errors).toEqual([]);
  expect(r.lines.find((l) => l.id === "aux:0")?.segmentId).toBe("aux#0");
});
it("preserve-coordinate mode does not snap distinct endpoints", () => {
  const source: AiTask = {
    protocol: 1,
    id: "snap",
    document: "snap",
    ignored: 0,
    paths: [
      {
        id: "a",
        closed: true,
        nodes: [
          [0, 0],
          [100, 0],
          [100, 100],
          [0, 100],
        ].map((p) => ({ point: p as [number, number] })),
      },
      {
        id: "b",
        closed: true,
        nodes: [
          [100.05, 0],
          [200, 0],
          [200, 100],
          [100.05, 100],
        ].map((p) => ({ point: p as [number, number] })),
      },
    ],
  };
  const r = recognizeAi(source, 0.1, {}, true);
  expect(r.adjustment).toBe(0);
  expect(r.sheets).toHaveLength(2);
});
