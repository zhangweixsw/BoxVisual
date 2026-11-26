import { it, expect } from "vitest";
import { inBox, segmentInBox } from "../src/boxSelection";
import { duplicateSheet } from "../src/duplicate";
import {
  duplicateHoleSelection,
  resolveBatch,
  newBatch,
  itemFromDraft,
  resizePattern,
} from "../src/holeBatch";
import {
  hydrateProject,
  replaySheet,
  initProject,
  faceEntities,
  appendFeature,
} from "../src/cad";
import { validateProject, blankProject, uid, type Project } from "../src/model";
function sample() {
  const p = initProject(blankProject()),
    s = p.sheets[0],
    b = newBatch(faceEntities(s)[0].id);
  b.holes = [
    itemFromDraft(s, {
      sheetId: s.id,
      faceId: b.faceId,
      center: [30, 40],
      profile: { kind: "circle", width: 15, height: 15, radius: 0 },
      closed: true,
    }),
  ];
  const batch = resizePattern(
    b,
    {
      id: uid(),
      sourceId: b.holes[0].id,
      members: [],
      kind: "horizontal",
      count: 3,
      rows: 1,
      columns: 3,
      gapX: 10,
      gapY: 10,
      spacing: "gap",
    },
    p,
  );
  p.sheets[0] = appendFeature(s, batch);
  return p;
}
it("encloses geometry left to right and selects intersections right to left", () => {
  expect(segmentInBox([-2, 5], [12, 5], [0, 0], [10, 10])).toBe(false);
  expect(segmentInBox([-2, 5], [12, 5], [10, 10], [0, 0])).toBe(true);
  expect(segmentInBox([-2, -2], [-1, -1], [10, 10], [0, 0])).toBe(false);
  expect(segmentInBox([2, 2], [8, 8], [0, 0], [10, 10])).toBe(true);
  expect(inBox([0, 10], [10, 10], [0, 0])).toBe(true);
  expect(segmentInBox([Infinity, 0], [Infinity, 2], [10, 10], [0, 0])).toBe(
    false,
  );
});
it("copies an array member as an independent hole at its evaluated position", () => {
  const p = sample(),
    s = p.sheets[0],
    batch = s.cad!.features.find((f) => f.kind === "holeBatch")!;
  if (batch.kind !== "holeBatch") throw Error();
  const base = { ...s, cad: { ...s.cad!, features: [] } },
    r = resolveBatch(replaySheet(base), batch, true),
    source = r[1],
    raw = JSON.stringify(batch);
  const copied = duplicateHoleSelection(replaySheet(base), batch, [
    source.item.id,
  ]);
  const out = resolveBatch(replaySheet(base), copied.batch, true).at(-1)!;
  expect(out.center).toEqual(source.center);
  expect(out.profile).toEqual(source.profile);
  expect(out.item.id).not.toBe(source.item.id);
  expect(
    copied.batch.patterns.some((p) => p.members.includes(out.item.id)),
  ).toBe(false);
  expect(JSON.stringify(batch)).toBe(raw);
});
it("retains invalid editable drafts in a copy instead of throwing a preview error", () => {
  const p = sample(),
    s = p.sheets[0],
    batch = s.cad!.features.find((f) => f.kind === "holeBatch")!;
  if (batch.kind !== "holeBatch") throw Error();
  const base = replaySheet({ ...s, cad: { ...s.cad!, features: [] } });
  batch.holes[0].profile = {
    kind: "rounded",
    width: 20,
    height: 20,
    radius: 60,
  };
  const copied = duplicateHoleSelection(base, batch, [batch.holes[0].id]);
  expect(resolveBatch(base, copied.batch, true).at(-1)!.error).toContain(
    "圆角",
  );
  expect(copied.batch.holes.at(-1)!.profile.radius).toBe(60);
});
it("duplicates editable paper history with new persistent identities and unchanged geometry", () => {
  const p = sample(),
    s = p.sheets[0],
    raw = JSON.stringify(s),
    out = duplicateSheet(s);
  expect(out.id).not.toBe(s.id);
  expect(out.cad!.features.length).toBe(s.cad!.features.length);
  expect(replaySheet(out).polygon).toEqual(s.polygon);
  const sourceIds = new Set(
    JSON.stringify(s).match(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g),
  );
  expect(
    JSON.stringify(out)
      .match(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g)
      ?.some((id) => sourceIds.has(id)),
  ).toBe(false);
  expect(JSON.stringify(s)).toBe(raw);
  const all = { ...p, sheets: [s, out] } as Project;
  expect(() => hydrateProject(validateProject(all))).not.toThrow();
});
it("remaps legacy feature and sheet identities inside derived face references", () => {
  const p = sample(),
    s = p.sheets[0],
    feature = s.cad!.features[0];
  const legacy = JSON.parse(
    JSON.stringify(s)
      .replaceAll(s.id, "legacy-paper")
      .replaceAll(feature.id, "legacy-feature"),
  );
  const out = duplicateSheet(legacy);
  expect(out.id).not.toBe("legacy-paper");
  expect(out.cad!.features[0].id).not.toBe("legacy-feature");
  expect(replaySheet(out).polygon).toEqual(s.polygon);
});
