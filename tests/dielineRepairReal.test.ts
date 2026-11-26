import { it, expect } from "vitest";
import taskData from "./fixtures/illustrator-carton-reviewed.json";
import { initialState, generateManual } from "../src/manualDieline";
import { repairDieline, recognizeDieline } from "../src/dielineRepair";
import type { AiTask } from "../src/illustrator";
it("classifies the real carton conservatively after microscopic repair", () => {
  const task = taskData as unknown as AiTask;
  const fixed = repairDieline(initialState(task));
  const detected = recognizeDieline(task, fixed.state);
  const counts: Record<string, number> = {};
  for (const e of detected.state.segments)
    counts[e.role] = (counts[e.role] || 0) + 1;
  expect(counts.cut).toBeGreaterThan(40);
  expect(counts.fold).toBeGreaterThan(0);
  expect(counts.unknown).toBeGreaterThan(0);
  expect(fixed.summary.maxMove).toBeLessThan(0.000006);
  for (const e of detected.state.segments)
    if (e.role === "unknown") {
      e.role = "slit";
      e.assignment = "manual";
    }
  const result = generateManual(task, detected.state);
  expect(result.issues).toEqual([]);
  expect(result.result?.sheets[0].creases.length).toBeGreaterThan(0);
});
