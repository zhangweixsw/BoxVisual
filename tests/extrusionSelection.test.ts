import { describe, it, expect } from "vitest";
import { createSheet, emptySelection, blankProject } from "../src/model";
import { angledExtrude, edgeFrame } from "../src/extrusion";
import {
  initCad,
  appendFeature,
  extrusionFeature,
  extrusionEndEdge,
  edgeEntity,
  resolveSelection,
  replaySheet,
  hydrateProject,
} from "../src/cad";
import { materialPoint } from "../src/geometry";

describe("committed extrusion end selection", () => {
  for (const index of [0, 1, 2, 3])
    for (const angle of [0, 45, 90, -90]) {
      it(`selects the actual end after rebuilding edge ${index} at ${angle} degrees`, () => {
        const base = createSheet(200, 100);
        initCad(base);
        const source = { kind: "boundary" as const, ring: 0, index };
        const frame = edgeFrame(base, source);
        const result = angledExtrude(base, source, 30, angle);
        const feature = extrusionFeature(base, result);
        const sheet = appendFeature(base, feature);
        const ref = extrusionEndEdge(sheet, result.hingeId);
        const edge = edgeEntity(sheet, ref);
        expect(ref.id).toBe(`${feature.id}:outer`);
        expect((edge.a[0] + edge.b[0]) / 2).toBeCloseTo(
          (frame.a[0] + frame.b[0]) / 2 + frame.outward[0] * 30,
          6,
        );
        expect((edge.a[1] + edge.b[1]) / 2).toBeCloseTo(
          (frame.a[1] + frame.b[1]) / 2 + frame.outward[1] * 30,
          6,
        );
        expect(
          Math.hypot(edge.b[0] - edge.a[0], edge.b[1] - edge.a[1]),
        ).toBeCloseTo(frame.length, 6);
        const mid: [number, number] = [
          (edge.a[0] + edge.b[0]) / 2,
          (edge.a[1] + edge.b[1]) / 2,
        ];
        expect(
          materialPoint(sheet, mid, 1).distanceTo(
            materialPoint(result.sheet, mid, 1),
          ),
        ).toBeLessThan(1e-6);
        expect(
          resolveSelection(sheet, { ...emptySelection("edge"), edges: [ref] })
            .edges,
        ).toEqual([ref]);
      });
    }
  it("continues from each committed end across repeated folded extrusions", () => {
    let sheet = createSheet(200, 100);
    initCad(sheet);
    let ref = { kind: "boundary" as const, ring: 0, index: 1 };
    let total = 200;
    for (const [length, angle] of [
      [30, 90],
      [20, 0],
      [25, 45],
      [15, -45],
    ]) {
      const result = angledExtrude(sheet, ref, length, angle);
      sheet = appendFeature(sheet, extrusionFeature(sheet, result));
      ref = extrusionEndEdge(sheet, result.hingeId);
      total += length;
      const edge = edgeEntity(sheet, ref);
      expect(edge.a[0]).toBeCloseTo(total, 6);
      expect(edge.b[0]).toBeCloseTo(total, 6);
    }
    expect(sheet.creases).toHaveLength(4);
  });
  it("keeps the end ID and updates its position when the last extrusion parameters change", () => {
    const base = createSheet(200, 100);
    initCad(base);
    const result = angledExtrude(
      base,
      { kind: "boundary", ring: 0, index: 1 },
      30,
      90,
    );
    const first = appendFeature(base, extrusionFeature(base, result));
    const selected = extrusionEndEdge(first, result.hingeId);
    const feature = first.cad!.features.at(-1)!;
    if (feature.kind !== "extrude") throw Error("expected extrusion");
    feature.length = 48;
    feature.angle = 45;
    const rebuilt = replaySheet(first),
      next = extrusionEndEdge(rebuilt, result.hingeId);
    expect(next.id).toBe(selected.id);
    expect(edgeEntity(rebuilt, next).a[0]).toBeCloseTo(248, 6);
    expect(
      resolveSelection(rebuilt, {
        ...emptySelection("edge"),
        edges: [selected],
      }).edges[0],
    ).toEqual(next);
  });
  it("retains the correct end reference through project save and recovery", () => {
    const project = blankProject();
    const base = project.sheets[0];
    initCad(base);
    const result = angledExtrude(
      base,
      { kind: "boundary", ring: 0, index: 2 },
      35,
      90,
    );
    project.sheets[0] = appendFeature(base, extrusionFeature(base, result));
    const selected = extrusionEndEdge(project.sheets[0], result.hingeId);
    const recovered = hydrateProject(JSON.parse(JSON.stringify(project)));
    expect(extrusionEndEdge(recovered.sheets[0], result.hingeId)).toEqual(
      selected,
    );
  });
});
