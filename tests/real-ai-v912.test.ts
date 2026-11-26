import { it, expect } from "vitest";
import review from "./fixtures/real-ai-carton-review.json";
import task from "./fixtures/illustrator-carton-latest.json";
import { recognizeAi, type AiTask } from "../src/illustrator";
import { parseReview, applySuggestions } from "../src/aiRecognition";
import { compilePanels } from "../src/geometry";
it("imports the actual non-rectangular carton using a captured real cloud response, including low-confidence short cuts", () => {
  const t = task as unknown as AiTask,
    r = parseReview(
      { choices: [{ message: { content: JSON.stringify(review) } }] },
      t,
    ),
    base = recognizeAi(t, 0.1, {}, true),
    selected = new Set(
      r.suggestions
        .filter((s) => s.role !== "ignore" && s.role !== "unknown")
        .map((s) => s.segmentId),
    ),
    before = JSON.stringify(t.paths);
  const roles = applySuggestions(r, selected, base, {}),
    result = recognizeAi(t, 0.1, roles, true);
  expect(result.errors).toEqual([]);
  expect(result.sheets).toHaveLength(1);
  expect(result.sheets[0].creases).toHaveLength(12);
  expect(compilePanels(result.sheets[0]).pieces).toHaveLength(13);
  const compiled=compilePanels(result.sheets[0]),seen=new Set([compiled.root]),queue=[compiled.root];
  for(const i of queue)for(const edge of compiled.graph[i])if(!seen.has(edge.to)){seen.add(edge.to);queue.push(edge.to);}
  expect(seen.size).toBe(13);
  expect(JSON.stringify(t.paths)).toBe(before);
  expect(r.summary).toContain("曲线");
  expect(
    r.suggestions.some((s) => s.role === "slit" && s.confidence < 0.85),
  ).toBe(true);
});
