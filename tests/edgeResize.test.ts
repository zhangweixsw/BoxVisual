import { describe, it, expect } from "vitest";
import * as THREE from "three";
import { createSheet, emptySelection } from "../src/model";
import {
  initCad,
  appendFeature,
  extrusionFeature,
  extrusionEndEdge,
  edgeById,
} from "../src/cad";
import { angledExtrude } from "../src/extrusion";
import { selectionFrame } from "../src/editor";
import { resizeEdgeByDrag } from "../src/edgeResize";
import { svgSheet } from "../src/export";

const selected = (edge: ReturnType<typeof extrusionEndEdge>) => ({
  ...emptySelection("edge"),
  edges: [edge],
});
describe("Plain edge material resize", () => {
  it("moves the end edge without changing its length, the opposite edge, or adding paper panels", () => {
    const s = initCad(createSheet(200, 100));
    const e = s.topology!.edges.find((e) => e.a[0] === e.b[0] && e.a[0] > 0)!;
    const sel = selected({
      kind: "boundary",
      ring: 0,
      index: e.index,
      id: e.id,
    });
    const out = resizeEdgeByDrag(
      s,
      sel,
      new THREE.Vector3(25, 0, 0),
      selectionFrame(s, sel, 1),
    ).sheet;
    expect(Math.max(...out.polygon[0].map((p) => p[0]))).toBe(225);
    expect(Math.min(...out.polygon[0].map((p) => p[0]))).toBe(0);
    expect(out.creases).toHaveLength(0);
    expect(out.polygon[0].map((p) => p[1])).toEqual(
      s.polygon[0].map((p) => p[1]),
    );
    expect(s.polygon[0].some((p) => p[0] === 225)).toBe(false);
  });
  for (const angle of [0, 90, -90, 45])
    it(`resizes a ${angle} degree flange in its actual paper plane and keeps IDs and fold angles`, () => {
      const s = initCad(createSheet(200, 100));
      const r = angledExtrude(
        s,
        { kind: "boundary", ring: 0, index: 1 },
        30,
        angle,
      );
      const paper = appendFeature(s, extrusionFeature(s, r));
      paper.rotation = [15, 20, 30];
      const edge = extrusionEndEdge(paper, r.hingeId),
        sel = selected(edge);
      const frame = selectionFrame(paper, sel, 1);
      const delta = new THREE.Vector3(10, 0, 0).applyMatrix3(
        new THREE.Matrix3().setFromMatrix4(frame),
      );
      const out = resizeEdgeByDrag(paper, sel, delta, frame).sheet;
      const f = out.cad!.features.find((f) => f.kind === "extrude")!;
      expect(f.kind === "extrude" && f.length).toBeCloseTo(40, 6);
      expect(out.creases).toEqual(paper.creases);
      expect(edgeById(out, edge.id!).id).toBe(edge.id);
      for (const side of [":side0", ":side1"]) {
        const e = edgeById(out, f.id + side);
        expect(Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1])).toBeCloseTo(40, 6);
      }
      expect(out.cad!.features).toHaveLength(1);
      expect(out.cad!.base).toEqual(paper.cad!.base);
      const short = resizeEdgeByDrag(
        paper,
        sel,
        delta.multiplyScalar(-2),
        frame,
      ).sheet;
      const shortFeature = short.cad!.features[0];
      expect(
        shortFeature.kind === "extrude" && shortFeature.length,
      ).toBeCloseTo(10, 6);
    });
  it("rejects tangent/normal drags, fold lines, and shrinking across the hinge", () => {
    const s = initCad(createSheet(200, 100));
    const r = angledExtrude(s, { kind: "boundary", ring: 0, index: 1 }, 30, 0);
    const paper = appendFeature(s, extrusionFeature(s, r));
    const sel = selected(extrusionEndEdge(paper, r.hingeId)),
      frame = selectionFrame(paper, sel, 1);
    expect(() =>
      resizeEdgeByDrag(paper, sel, new THREE.Vector3(0, 10, 0), frame),
    ).toThrow("换一根轴");
    expect(() =>
      resizeEdgeByDrag(paper, sel, new THREE.Vector3(-40, 0, 0), frame),
    ).toThrow("连接边");
    expect(() =>
      resizeEdgeByDrag(
        paper,
        { ...sel, edges: [{ kind: "crease", id: r.hingeId }] },
        new THREE.Vector3(10, 0, 0),
        frame,
      ),
    ).toThrow("内部折痕");
  });
  it("resizes the terminal panel in a chain without changing earlier depths and exports millimeters", () => {
    const base = initCad(createSheet(200,100));
    const first = angledExtrude(base,{kind:"boundary",ring:0,index:1},30,0);
    const a=appendFeature(base,extrusionFeature(base,first));
    const ref=extrusionEndEdge(a,first.hingeId);
    const next=angledExtrude(a,ref,20,0);
    const paper=appendFeature(a,extrusionFeature(a,next));
    // The earlier outer edge is now the connection crease, and cannot be
    // mistaken for a free end; resize the actual terminal edge instead.
    const sel=selected(extrusionEndEdge(paper,next.hingeId));
    const out=resizeEdgeByDrag(paper,sel,new THREE.Vector3(15,0,0),selectionFrame(paper,sel,1)).sheet;
    expect(out.cad!.features[0]).toMatchObject({length:30});
    expect(out.cad!.features[1]).toMatchObject({length:35});
    expect(svgSheet(out)).toContain('width="265mm"');
    expect(out.creases).toEqual(paper.creases);
  });
});
