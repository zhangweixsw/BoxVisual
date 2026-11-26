import { it, expect } from "vitest";
import reviewed from "./fixtures/illustrator-carton-reviewed.json";
import {
  recognizeAi,
  illustratorOutput,
  type AiTask,
} from "../src/illustrator";
import { compilePanels, panels } from "../src/geometry";
import { blankProject, validateProject } from "../src/model";
import { hydrateProject } from "../src/cad";
import { projectBytes } from "../src/files";
import { svgSheet, pdfProject } from "../src/export";
const task = reviewed as unknown as AiTask;
it("imports the original carton with reviewed roles, retains cuts, folds and original paths through save/reopen/export", () => {
  const before = JSON.stringify(task.paths),
    r = recognizeAi(task, 0.2);
  expect(r.errors).toEqual([]);
  expect(r.sheets).toHaveLength(1);
  const s = r.sheets[0],
    compiled = compilePanels(s);
  expect(compiled.pieces).toHaveLength(13);
  expect(s.creases).toHaveLength(12);
  expect(s.cuts?.length).toBeGreaterThan(0);
  const seen = new Set([compiled.root]),
    q = [compiled.root];
  for (const i of q)
    for (const e of compiled.graph[i])
      if (!seen.has(e.to)) {
        seen.add(e.to);
        q.push(e.to);
      }
  expect(seen.size).toBe(13);
  for (const c of s.creases) c.angle = 90;
  expect(
    panels(s, 1).panels.every((p) => p.matrix.elements.every(Number.isFinite)),
  ).toBe(true);
  const p = blankProject();
  p.sheets = r.sheets;
  const loaded = hydrateProject(
    validateProject(JSON.parse(new TextDecoder().decode(projectBytes(p)))),
  );
  expect(loaded.version).toBe(10);
  expect(loaded.sheets[0].cuts).toEqual(s.cuts);
  expect(JSON.stringify(loaded.sheets[0].imported?.source?.paths)).toBe(before);
  expect(svgSheet(s)).toContain(" L ");
  expect(pdfProject(p).length).toBeGreaterThan(1000);
  expect(
    illustratorOutput(p).paths.some((p) => !p.closed && p.role === "cut"),
  ).toBe(true);
  expect(JSON.stringify(task.paths)).toBe(before);
});
it("rejects invalid cut coordinates when reopening projects", () => {
  const p = blankProject();
  p.sheets[0].cuts = [{ id: "cut", a: [NaN, 0], b: [1, 2] }];
  expect(() => validateProject(p)).toThrow();
});
