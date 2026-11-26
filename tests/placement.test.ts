import { it, expect } from "vitest";
import {
  blankProject,
  createSheet,
  uid,
  validateProject,
  type Project,
} from "../src/model";
import {
  initProject,
  edgeEntity,
  faceEntities,
  hydrateProject,
} from "../src/cad";
import {
  applyPlacementConstraints,
  anchorGeometry,
  type PlacementConstraint,
} from "../src/placement";
import {
  netOrigin,
  initNetLayout,
  syncNetMovement,
  netBounds,
} from "../src/netLayout";
import { projectBytes } from "../src/files";
import { solveProject } from "../src/solver";
import { primitiveSheet } from "../src/shapes";
import { validateSheet } from "../src/editor";
import { svgWorkspace } from "../src/export";
function setup() {
  const p = blankProject();
  p.sheets = [
    createSheet(100, 80, "参考纸张"),
    createSheet(60, 40, "独立图形"),
  ];
  p.sheets[1].position = [140, 0, 0];
  initProject(p);
  return p;
}
function edge(p: Project, s: number, i: number) {
  return {
    sheetId: p.sheets[s].id,
    kind: "edge" as const,
    entityId: edgeEntity(p.sheets[s], { kind: "boundary", ring: 0, index: i })
      .id,
  };
}
function lock(
  p: Project,
  mode: PlacementConstraint["mode"] = "normal",
): PlacementConstraint {
  return {
    id: uid(),
    name: "右侧 5mm",
    target: edge(p, 1, 3),
    reference: edge(p, 0, 1),
    mode,
    distance: -5,
    enabled: true,
  };
}
it("moves the entire independent shape to a 5mm edge gap without editing its dimensions or rotation", () => {
  const p = setup(),
    before = structuredClone(p.sheets[1]);
  p.sheets[1].rotation = [20, 10, 30];
  p.placementConstraints = [lock(p)];
  applyPlacementConstraints(p);
  expect(netOrigin(p.sheets[1])).toEqual([105, 0]);
  expect(p.sheets[1].position).toEqual([105, 0, 0]);
  expect(p.sheets[1].polygon).toEqual(before.polygon);
  expect(p.sheets[1].cad).toEqual(before.cad);
  expect(p.sheets[1].rotation).toEqual([20, 10, 30]);
});
it("centers along the reference edge while preserving the perpendicular position", () => {
  const p = setup();
  p.placementConstraints = [lock(p, "center")];
  applyPlacementConstraints(p);
  expect(netOrigin(p.sheets[1])).toEqual([140, 20]);
});
it("can lock centering and edge clearance together", () => {
  const p = setup();
  p.placementConstraints = [{ ...lock(p, "center"), alsoGap: true }];
  applyPlacementConstraints(p);
  expect(netOrigin(p.sheets[1])).toEqual([105, 20]);
});
it("uses persistent vertex references and signed horizontal or vertical offsets", () => {
  const p = setup(),
    s = p.sheets[0],
    t = p.sheets[1],
    ref = {
      sheetId: s.id,
      kind: "vertex" as const,
      entityId: s.topology!.vertices.find((v) => v.ring === 0 && v.index === 2)!
        .id,
    },
    target = {
      sheetId: t.id,
      kind: "vertex" as const,
      entityId: t.topology!.vertices.find((v) => v.ring === 0 && v.index === 0)!
        .id,
    };
  p.placementConstraints = [
    { ...lock(p, "x"), target, reference: ref, distance: 10 },
    { ...lock(p, "y"), id: uid(), target, reference: ref, distance: -6 },
  ];
  applyPlacementConstraints(p);
  expect(netOrigin(t)).toEqual([110, 74]);
});
it("positions relative to a particular face boundary instead of guessing nearby entities", () => {
  const p = setup();
  const c = lock(p, "y");
  c.target = { sheetId: p.sheets[1].id, kind: "center" };
  c.reference = {
    sheetId: p.sheets[0].id,
    kind: "face",
    entityId: faceEntities(p.sheets[0])[0].id,
    location: "bottom",
  };
  c.distance = 8;
  p.placementConstraints = [c];
  applyPlacementConstraints(p);
  expect(netOrigin(p.sheets[1])[1]).toBe(68);
});
it("evaluates dependencies in order and follows movement of the reference object", () => {
  const p = setup(),
    third = createSheet(20, 20, "第三件");
  third.position = [250, 0, 0];
  p.sheets.push(third);
  initProject(p);
  const a = lock(p),
    b = {
      ...lock(p),
      id: uid(),
      name: "链式定位",
      target: edge(p, 2, 3),
      reference: edge(p, 1, 1),
      distance: -9,
    };
  p.placementConstraints = [b, a];
  applyPlacementConstraints(p);
  expect(netOrigin(third)[0]).toBe(174);
  const before = structuredClone(p);
  p.sheets[0].position[0] += 20;
  syncNetMovement(before, p);
  applyPlacementConstraints(p, before);
  expect(netOrigin(p.sheets[1])[0]).toBe(125);
  expect(netOrigin(third)[0]).toBe(194);
});
it("rejects inconsistent locks and dependency cycles without modifying the original engineering model", () => {
  const p = setup(),
    c = lock(p);
  p.placementConstraints = [c, { ...c, id: uid(), distance: -8 }];
  expect(() => applyPlacementConstraints(structuredClone(p))).toThrow("冲突");
  const cyclic = setup();
  cyclic.placementConstraints = [
    lock(cyclic),
    {
      ...lock(cyclic),
      id: uid(),
      target: edge(cyclic, 0, 1),
      reference: edge(cyclic, 1, 3),
    },
  ];
  expect(() => applyPlacementConstraints(cyclic)).toThrow("循环");
  expect(p.sheets[1].netPosition).toEqual([140, 0]);
});
it("reports missing references and nonparallel edges explicitly", () => {
  const p = setup(),
    c = lock(p);
  c.reference.entityId = "missing";
  p.placementConstraints = [c];
  expect(() => applyPlacementConstraints(p)).toThrow();
  c.reference = edge(p, 0, 0);
  expect(() => applyPlacementConstraints(p)).toThrow("平行");
});
it("prevents a normal drag from overriding a locked coordinate but permits its free tangent direction", () => {
  const p = setup();
  p.placementConstraints = [lock(p)];
  applyPlacementConstraints(p);
  const before = structuredClone(p);
  p.sheets[1].position[0] += 2;
  syncNetMovement(before, p);
  expect(() => applyPlacementConstraints(p, before)).toThrow("锁定");
  const free = structuredClone(before);
  free.sheets[1].position[2] += 7;
  syncNetMovement(before, free);
  expect(() => applyPlacementConstraints(free, before)).not.toThrow();
  expect(free.sheets[1].netPosition).toEqual([105, 7]);
});
it("allows repositioning once a lock is disabled or removed", () => {
  const p = setup();
  p.placementConstraints = [lock(p)];
  applyPlacementConstraints(p);
  const before = structuredClone(p);
  p.placementConstraints[0].enabled = false;
  p.sheets[1].position[0] += 11;
  syncNetMovement(before, p);
  applyPlacementConstraints(p, before);
  expect(p.sheets[1].netPosition).toEqual([116, 0]);
});
it("keeps placement locks after save, reload and geometry-parameter recomputation", () => {
  const p = setup();
  p.placementConstraints = [{ ...lock(p, "center"), alsoGap: true }];
  applyPlacementConstraints(p);
  const source = p.sheets[0];
  p.parameters = [
    {
      id: uid(),
      name: "盒宽",
      unit: "mm",
      expression: "120",
      value: 120,
      binding: {
        sheetId: source.id,
        edgeId: edge(p, 0, 0).entityId,
        mode: "shape",
      },
    },
  ];
  const solved = solveProject(p);
  expect(netOrigin(solved.sheets[1])[0]).toBeCloseTo(125, 3);
  expect(solved.sheets[1].polygon).toEqual(p.sheets[1].polygon);
  const reopened = hydrateProject(
    validateProject(JSON.parse(new TextDecoder().decode(projectBytes(solved)))),
  );
  expect(reopened.version).toBe(8);
  expect(reopened.placementConstraints).toEqual(p.placementConstraints);
  expect(netOrigin(reopened.sheets[1])[0]).toBeCloseTo(125, 3);
});
it("separates overlapping legacy assembly parts only once and preserves manual net positions", () => {
  const p = blankProject();
  p.sheets = [createSheet(), createSheet()];
  initNetLayout(p);
  expect(netOrigin(p.sheets[1])[0]).toBe(280);
  const positions = p.sheets.map((s) => [...netOrigin(s)]);
  initNetLayout(p);
  expect(p.sheets.map(netOrigin)).toEqual(positions);
  p.sheets[1].netPosition = [10, 10];
  initNetLayout(p);
  expect(netOrigin(p.sheets[1])).toEqual([10, 10]);
});
it("validates persisted placement data and a workspace camera before opening it", () => {
  const p = setup();
  p.placementConstraints = [{ ...lock(p), distance: Infinity }];
  expect(() => validateProject(p)).toThrow("锁定");
  delete p.placementConstraints;
  p.view.netCamera = { center: [0, 0], scale: -1, manual: true };
  expect(() => validateProject(p)).toThrow("视点");
});
it("draws a capsule when the rounded radius reaches half the short side without duplicate vertices", () => {
  const s = primitiveSheet("rounded", [0, 0], [18, 14], 7);
  expect(() => validateSheet(s)).not.toThrow();
  expect(s.outlinePath!.length).toBe(6);
});
it("exports a unified SVG with unique groups and physical placement transforms", () => {
  const p = setup();
  p.placementConstraints = [{ ...lock(p, "center"), alsoGap: true }];
  applyPlacementConstraints(p);
  const svg = svgWorkspace(p);
  expect(svg).toContain("translate(105 20)");
  expect(svg.match(/data-name=/g)?.length).toBe(2);
  expect(svg).toContain('width="173mm"');
  const ids = Array.from(svg.matchAll(/id="([^"]+)"/g), (m) => m[1]);
  expect(new Set(ids).size).toBe(ids.length);
});
it("fits the union of all independent paper outlines instead of treating later papers as polygon holes", () => {
  const p = setup();
  p.placementConstraints = [{ ...lock(p, "center"), alsoGap: true }];
  applyPlacementConstraints(p);
  expect(netBounds(p.sheets)).toEqual({ x: 0, y: 0, w: 165, h: 80 });
  expect(netBounds([])).toEqual({ x: 0, y: 0, w: 1, h: 1 });
});
