import { it, expect } from "vitest";
import * as THREE from "three";
import task from "./fixtures/illustrator-carton-latest.json";
import review from "./fixtures/real-ai-carton-review.json";
import captured from "./fixtures/real-formation-review.json";
import { recognizeAi, type AiTask } from "../src/illustrator";
import {
  formationData,
  formationSheet,
  formationSignature,
  parseFormation,
  validateFormation,
  formationBody,
} from "../src/autoFormation";
import { compilePanels, panels } from "../src/geometry";
import { blankProject, validateProject } from "../src/model";
import { captureCadChanges, hydrateProject } from "../src/cad";
import { projectBytes } from "../src/files";
export const makeFormationSheet = () =>
  recognizeAi(
    {
      ...task,
      segmentRoles: Object.fromEntries(
        review.suggestions
          .filter((s) => s.role !== "ignore" && s.role !== "unknown")
          .map((s) => [s.segmentId, s.role]),
      ),
    } as unknown as AiTask,
    0.1,
    {},
    true,
  ).sheets[0];
const wrap = (data: unknown) => ({
  choices: [{ message: { content: JSON.stringify(data) } }],
});
it("validates real closed and open carton candidates, preserves all material and rigid panel sizes", () => {
  const s = makeFormationSheet(),
    before = formationSignature(s),
    r = parseFormation(wrap(captured), s);
  expect(r.candidates).toHaveLength(2);
  for (const c of r.candidates) {
    const v = validateFormation(s, c);
    expect(v.canApply).toBe(true);
    expect(v.crossings).toEqual([]);
    expect(v.panelCount).toBe(13);
    expect(v.dimensions.every((n) => n > 1)).toBe(true);
    expect(v.sheet.polygon).toEqual(s.polygon);
    expect(v.sheet.cuts).toEqual(s.cuts);
    const p = panels(v.sheet, 1);
    for (const face of p.panels) {
      const a = face.polygon[0][0],
        b = face.polygon[0][1];
      expect(
        new THREE.Vector3(a[0], 0, a[1])
          .applyMatrix4(face.matrix)
          .distanceTo(
            new THREE.Vector3(b[0], 0, b[1]).applyMatrix4(face.matrix),
          ),
      ).toBeCloseTo(Math.hypot(a[0] - b[0], a[1] - b[1]), 6);
    }
  }
  expect(formationSignature(s)).toBe(before);
  const closed = validateFormation(s, r.candidates[0]);
  expect(closed.dimensions[0]).toBeCloseTo(60, 2);
  expect(closed.dimensions[1]).toBeCloseTo(50, 2);
  expect(closed.dimensions[2]).toBeCloseTo(81, 2);
});
it("rejects missing, duplicate, unknown hinges, bad base panels, invalid angles and empty poses", () => {
  const s = makeFormationSheet();
  for (const mutate of [
    (c: any) => (c.base = "p999"),
    (c: any) => c.hinges.pop(),
    (c: any) => (c.hinges[0].id = "bad"),
    (c: any) => (c.sequence[0] = c.sequence[1]),
    (c: any) => (c.hinges[0].angle = 999),
    (c: any) => c.hinges.forEach((h: any) => (h.angle = 0)),
  ]) {
    const v = structuredClone(captured);
    mutate(v.candidates[0]);
    expect(() => parseFormation(wrap(v), s)).toThrow();
  }
});
it("honors locked hinges and ordered replay rather than applying every angle at once", () => {
  const s = makeFormationSheet(),
    c = parseFormation(wrap(captured), s).candidates[0],
    first = c.sequence[0];
  const flat = formationSheet(s, c, 0);
  expect(flat.creases.every((h) => h.angle === 0)).toBe(true);
  const half = formationSheet(s, c, 0.5 / c.sequence.length);
  expect(half.creases[Number(first.slice(1)) - 1].angle).toBe(45);
  expect(half.creases.filter((h) => h.angle > 0)).toHaveLength(1);
  s.folding = { lockedCreases: [s.creases[0].id] };
  expect(() => parseFormation(wrap(captured), s)).toThrow(/锁定/);
  s.creases[0].angle = 90;
  s.creases[0].direction = "mountain";
  const locked = parseFormation(wrap(captured), s).candidates[0];
  expect(formationSheet(s, locked, 0).creases[0].angle).toBe(90);
});
it("stores folded pose and fixed face through the actual CAD capture/save/reopen pipeline", () => {
  const before = blankProject();
  before.sheets = [makeFormationSheet()];
  const candidate = parseFormation(wrap(captured), before.sheets[0])
      .candidates[0],
    after = structuredClone(before);
  after.sheets[0] = formationSheet(before.sheets[0], candidate);
  captureCadChanges(before, after);
  const loaded = hydrateProject(
    validateProject(JSON.parse(new TextDecoder().decode(projectBytes(after)))),
  );
  expect(loaded.sheets[0].creases.map((c) => [c.angle, c.direction])).toEqual(
    after.sheets[0].creases.map((c) => [c.angle, c.direction]),
  );
  expect(loaded.sheets[0].anchor).toEqual(after.sheets[0].anchor);
  expect(loaded.sheets[0].imported?.source?.paths).toEqual(
    before.sheets[0].imported?.source?.paths,
  );
});
it("sends only structural identifiers, existing geometry and labelled diagram, without arbitrary transforms", () => {
  const s = makeFormationSheet(),
    d = formationData(s),
    body = formationBody(s, "data:image/png;base64,AA", "vision");
  expect(d.panels).toHaveLength(13);
  expect(d.hinges).toHaveLength(12);
  expect(d.hinges.every((h) => h.panels.length === 1)).toBe(true);
  expect(body.messages[1].content).toHaveLength(2);
  expect(JSON.stringify(body)).not.toContain("apiKey");
  s.creases = [];
  expect(() => formationData(s)).toThrow();
});
it('blocks a folded rear panel that clearly penetrates the opposite body panel',()=>{const s=makeFormationSheet(),c=parseFormation(wrap(captured),s).candidates[0];c.hinges.find(h=>h.id==='h8')!.angle=-160;const r=validateFormation(s,c);expect(r.crossings.length).toBeGreaterThan(0);expect(r.canApply).toBe(false);});
