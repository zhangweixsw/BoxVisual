import { it, expect } from "vitest";
import { deleteSheetLines } from "../src/netLines";
import { sheetCreaseSegments, creaseSegments } from "../src/geometry";
import { blankProject, createSheet, validateProject } from "../src/model";
import {
  initCad,
  initProject,
  replaySheet,
  hydrateProject,
  appendFeature,
  anchorPoint,
} from "../src/cad";
import { projectBytes } from "../src/files";
import { svgSheet } from "../src/export";
import { edgeList } from "../src/editor";
const sheet = () => {
  const s = createSheet(100, 100);
  s.imported = {
    taskId: "test",
    document: "test",
    tolerance: 0.001,
    finite: true,
    sources: [],
  };
  s.creases = [
    {
      id: "fold",
      a: [40, 40],
      b: [60, 60],
      angle: 0,
      direction: "valley",
      side: 1,
    },
  ];
  s.cuts = [{ id: "cut", a: [20, 20], b: [30, 20] }];
  return initCad(s);
};
it("clips imported crease drawing and picking to actual finite endpoints", () => {
  const s = sheet(),
    c = s.creases[0];
  expect(creaseSegments(s.polygon, c)[0]).toEqual([
    [0, 0],
    [100, 100],
  ]);
  const visible = sheetCreaseSegments(s, c);
  expect(visible).toHaveLength(1);
  expect(visible[0][0][0]).toBeCloseTo(40);
  expect(visible[0][1][0]).toBeCloseTo(60);
  const edge = edgeList(s).find((e) => e.ref.kind === "crease")!;
  expect(edge.a[0]).toBeCloseTo(40);
  expect(edge.b[0]).toBeCloseTo(60);
  expect(svgSheet(s)).toContain("M 40 40 L 60 60");
});
it("retains full-span behavior for handmade creases", () => {
  const s = sheet();
  delete s.imported;
  expect(sheetCreaseSegments(s, s.creases[0])).toEqual(
    creaseSegments(s.polygon, s.creases[0]),
  );
});
it("deletes folds and cuts without changing paper outlines or the input", () => {
  const before = sheet(),
    snapshot = structuredClone(before),
    out = deleteSheetLines(before, [
      { sheetId: before.id, kind: "crease", id: "fold" },
      { sheetId: before.id, kind: "cut", id: "cut" },
    ]);
  expect(before).toEqual(snapshot);
  expect(out.polygon).toEqual(before.polygon);
  expect(out.creases).toEqual([]);
  expect(out.cuts).toEqual([]);
  expect(replaySheet(out).creases).toEqual([]);
  expect(replaySheet(out).cuts).toEqual([]);
});
it("retains deletion through saving, reopening and repeated feature replay", () => {
  const s = sheet(),
    out = deleteSheetLines(s, [
      { sheetId: s.id, kind: "crease", id: "fold" },
      { sheetId: s.id, kind: "cut", id: "cut" },
    ]),
    p = blankProject();
  p.sheets = [out];
  const bytes = projectBytes(initProject(p));
  const reloaded = hydrateProject(
    validateProject(JSON.parse(new TextDecoder().decode(bytes))),
  );
  expect(reloaded.sheets[0].creases).toEqual([]);
  expect(reloaded.sheets[0].cuts).toEqual([]);
  expect(svgSheet(reloaded.sheets[0])).not.toContain("M 40 40 L 60 60");
});
it("suppresses a feature-generated crease while retaining modeling history", () => {
  let s = sheet();
  s = appendFeature(s, {
    id: "feature",
    kind: "crease",
    a: anchorPoint(s, [20, 0]),
    b: anchorPoint(s, [20, 100]),
    crease: {
      id: "feature-crease",
      a: [20, 0],
      b: [20, 100],
      angle: 0,
      direction: "valley",
      side: 1,
    },
  });
  const out = deleteSheetLines(s, [
    { sheetId: s.id, kind: "crease", id: "feature-crease" },
  ]);
  expect(out.cad!.features).toHaveLength(1);
  expect(replaySheet(out).creases.map((c) => c.id)).toEqual(["fold"]);
});
it("protects locked creases and validates persisted deletion data", () => {
  const s = sheet();
  s.folding = { lockedCreases: ["fold"] } as typeof s.folding;
  expect(() =>
    deleteSheetLines(s, [{ sheetId: s.id, kind: "crease", id: "fold" }]),
  ).toThrow("锁定");
  const p = blankProject();
  p.sheets = [sheet()];
  p.sheets[0].cad!.deletedLines = {
    creases: [null as unknown as string],
    cuts: [],
  };
  expect(() => validateProject(p)).toThrow();
});
