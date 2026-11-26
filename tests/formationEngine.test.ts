import { it, expect } from "vitest";
import {
  example,
  createSheet,
  blankProject,
  validateProject,
} from "../src/model";
import { initProject, faceEntities, hydrateProject } from "../src/cad";
import {
  defaultFormationSettings,
  defaultFormationTarget,
  checkCandidate,
  solveCandidate,
  localCandidates,
  repairCandidate,
} from "../src/formationEngine";
import {
  formationData,
  formationSheet,
  type FormationCandidate,
} from "../src/autoFormation";
import { compilePanels } from "../src/geometry";
import {
  groupGeometry,
  selectionMembers,
  selectionForMember,
  uniqueMembers,
  selectionForMembers,
} from "../src/groups";
const tray = () => initProject(example("box")).sheets[0];
const candidate = (
  s: ReturnType<typeof tray>,
  angle = 90,
): FormationCandidate => ({
  name: "测试",
  kind: "open",
  base: "p" + (compilePanels(s).root + 1),
  confidence: 0,
  summary: "测试",
  hinges: s.creases.map((_, i) => ({
    id: "h" + (i + 1),
    angle,
    reason: "测试",
  })),
  sequence: s.creases.map((_, i) => "h" + (i + 1)),
  assumptions: [],
});
it("inspects a known tray and conservative process certification", () => {
  const s = tray(),
    c = candidate(s),
    t = defaultFormationTarget(c.base);
  t.kind = "tray";
  const r = checkCandidate(
    s,
    c,
    t,
    { ...defaultFormationSettings, maxEvaluations: 120, maxDepth: 5 },
    0,
    performance.now() + 2000,
  );

  expect(r.status).toBe("satisfied");
  expect(r.process.status).toBe("passed");
  expect(r.maxPosition).toBeLessThan(0.1);
});
it("preserves fixed target angles and never edits the source geometry", () => {
  const s = tray(),
    original = structuredClone(s),
    c = candidate(s, 30),
    t = defaultFormationTarget(c.base);
  t.kind = "other";
  t.angles = { h1: 90 };
  const solved = solveCandidate(
    s,
    c,
    t,
    defaultFormationSettings,
    performance.now() + 500,
  );
  expect(solved.candidate.hinges[0].angle).toBe(90);
  expect(s).toEqual(original);
});
it("supports group mixed refs across sheets and marks removed entities invalid", () => {
  const p = initProject(example("insert")),
    s = p.sheets[0],
    point = selectionMembers(p, s.id, {
      mode: "point",
      points: [{ ring: 0, index: 0 }],
      edges: [],
      face: null,
    })[0],
    face = {
      sheetId: p.sheets[1].id,
      kind: "face" as const,
      id: faceEntities(p.sheets[1])[0].id,
    },
    crease = { sheetId: s.id, kind: "crease" as const, id: s.creases[0].id };
  p.groups = [
    {
      id: "group",
      name: "测试",
      members: uniqueMembers([point, point, face, crease]),
    },
  ];
  expect(p.groups[0].members).toHaveLength(3);
  expect(p.groups[0].members.every((m) => groupGeometry(p, m))).toBe(true);
  expect(selectionForMember(p, face)?.mode).toBe("face");
  s.creases = [];
  expect(groupGeometry(p, crease)).toBeNull();
  expect(groupGeometry(p, point)).not.toBeNull();
  const loaded = hydrateProject(
    validateProject(JSON.parse(JSON.stringify(initProject(p)))),
  );
  expect(loaded.version).toBe(11);
  expect(loaded.groups).toEqual(p.groups);
});
it("validates every closed-chain hinge instead of trusting a spanning-tree picture", () => {
  const s = createSheet(100, 100);
  s.creases = [
    {
      id: "x",
      a: [50, 0],
      b: [50, 100],
      angle: 0,
      direction: "valley",
      side: 1,
    },
    {
      id: "z",
      a: [0, 50],
      b: [100, 50],
      angle: 0,
      direction: "valley",
      side: 1,
    },
  ];
  const c = candidate(s);
  const t = defaultFormationTarget(c.base);
  t.kind = "other";
  const bad = checkCandidate(
    s,
    c,
    t,
    { ...defaultFormationSettings, maxEvaluations: 20 },
    0,
    performance.now() + 300,
  );
  expect(bad.status).toBe("failed");
  expect(bad.maxAngle + bad.maxPosition).toBeGreaterThan(1);
  t.angles = { h1: 90 };
  const solved = solveCandidate(
    s,
    c,
    t,
    defaultFormationSettings,
    performance.now() + 1000,
  );
  const checked = checkCandidate(
    s,
    solved.candidate,
    t,
    { ...defaultFormationSettings, maxEvaluations: 50, maxDepth: 4 },
    solved.iterations,
    performance.now() + 300,
  );
  expect(checked.maxPosition).toBeLessThan(0.1);
  expect(checked.maxAngle).toBeLessThan(0.1);
});
it("detects coplanar overlap even between hinge-adjacent panels", () => {
  const s = createSheet(100, 100);
  s.creases = [
    {
      id: "fold",
      a: [50, 0],
      b: [50, 100],
      angle: 0,
      direction: "valley",
      side: 1,
    },
  ];
  const c = candidate(s, 180),
    t = defaultFormationTarget(c.base);
  t.kind = "other";
  const r = checkCandidate(
    s,
    c,
    t,
    defaultFormationSettings,
    0,
    performance.now() + 500,
  );
  expect(r.status).toBe("failed");
  expect(r.collisions.length).toBeGreaterThan(0);
});
it("does not turn exhausted process verification into a pass", () => {
  const s = tray(),
    c = candidate(s),
    t = defaultFormationTarget(c.base);
  t.kind = "tray";
  const r = checkCandidate(
    s,
    c,
    t,
    { ...defaultFormationSettings, maxEvaluations: 1 },
    0,
    performance.now() + 500,
  );
  expect(r.process.status).toBe("unknown");
  expect(r.status).toBe("pending");
});
it("does not certify arbitrary forms that have no complete definition", () => {
  const s = tray(),
    c = candidate(s),
    t = defaultFormationTarget(c.base);
  t.kind = "other";
  const r = checkCandidate(
    s,
    c,
    t,
    defaultFormationSettings,
    0,
    performance.now() + 500,
  );
  expect(r.status).toBe("pending");
  expect(r.messages.some((m) => m.includes("缺少"))).toBe(true);
});
it("rejects lock conflicts, stale targets and analysis-size overflow", () => {
  const s = tray(),
    c = candidate(s),
    t = defaultFormationTarget(c.base);
  s.folding = { lockedCreases: [s.creases[0].id] };
  t.angles = { h1: 30 };
  expect(() => solveCandidate(s, c, t, defaultFormationSettings)).toThrow(
    "锁角冲突",
  );
  t.angles = {};
  c.hinges[0].angle = 30;
  expect(() => checkCandidate(s, c, t, defaultFormationSettings)).toThrow(
    "锁定",
  );
  t.base = "p999";
  expect(() => checkCandidate(s, c, t, defaultFormationSettings)).toThrow(
    "固定面",
  );
});
it("validates saved groups, keeps deleted-sheet members stale, and never snaps identity to nearby entities", () => {
  const p = initProject(example("insert")),
    s = p.sheets[1],
    face = { sheetId: s.id, kind: "face" as const, id: faceEntities(s)[0].id };
  p.groups = [{ id: "g", name: "test", members: [face] }];
  p.sheets = p.sheets.slice(0, 1);
  expect(groupGeometry(p, face)).toBeNull();
  expect(
    validateProject(JSON.parse(JSON.stringify(p))).groups?.[0].members,
  ).toEqual([face]);
  expect(() =>
    validateProject({
      ...p,
      groups: [
        { id: "g", name: "bad", members: [{ ...face, kind: "object" }] },
      ],
    }),
  ).toThrow();
});
it("persists a verified formation session and rejects corrupted inputs before rendering", () => {
  const s = tray(),
    c = candidate(s),
    target = defaultFormationTarget(c.base);
  target.kind = "tray";
  const report = checkCandidate(
      s,
      c,
      target,
      defaultFormationSettings,
      0,
      performance.now() + 1000,
    ),
    p = blankProject();
  s.formation = {
    geometryKey: "fixture",
    target,
    settings: { ...defaultFormationSettings },
    report,
    candidate: c,
  };
  p.sheets = [s];
  const loaded = hydrateProject(validateProject(JSON.parse(JSON.stringify(p))));
  expect(loaded.sheets[0].formation?.report.status).toBe("satisfied");
  const bad = JSON.parse(JSON.stringify(p));
  bad.sheets[0].formation.target.dimensions = "bad";
  expect(() => validateProject(bad)).toThrow("成型");
});
it("honors angle identity when an AI candidate lists hinges out of order", () => {
  const s = tray(),
    c = candidate(s),
    target = defaultFormationTarget(c.base);
  target.kind = "tray";
  const before = checkCandidate(
    s,
    c,
    target,
    defaultFormationSettings,
    0,
    performance.now() + 500,
  );
  c.hinges.reverse();
  const after = checkCandidate(
    s,
    c,
    target,
    defaultFormationSettings,
    0,
    performance.now() + 500,
  );
  expect(after.dimensions).toEqual(before.dimensions);
  expect(after.status).toBe(before.status);
});
it("activates a compatible point or edge subset without joining objects into a rigid group", () => {
  const p = initProject(example("insert")),
    s = p.sheets[0],
    points = selectionMembers(p, s.id, {
      mode: "point",
      points: [
        { ring: 0, index: 0 },
        { ring: 0, index: 1 },
      ],
      edges: [],
      face: null,
    });
  const selected = selectionForMembers(p, points);
  expect(selected?.points).toHaveLength(2);
  const other = selectionMembers(p, p.sheets[1].id, {
    mode: "point",
    points: [{ ring: 0, index: 0 }],
    edges: [],
    face: null,
  });
  expect(selectionForMembers(p, [...points, ...other])).toBeNull();
});
it("detects an intermediate collision even when the final strip pose is clear", () => {
  const s = createSheet(280, 20);
  s.anchor = [15, 10];
  s.creases = [
    {
      id: "first",
      a: [30, 0],
      b: [30, 20],
      angle: 0,
      direction: "valley",
      side: 1,
    },
    {
      id: "second",
      a: [130, 0],
      b: [130, 20],
      angle: 0,
      direction: "valley",
      side: 1,
    },
  ];
  const c = candidate(s, 170);
  c.sequence = ["h2", "h1"];
  const target = defaultFormationTarget(c.base);
  target.kind = "other";
  const report = checkCandidate(
    s,
    c,
    target,
    { ...defaultFormationSettings, maxEvaluations: 500 },
    0,
    performance.now() + 2000,
  );
  expect(report.collisions.some((c) => c.progress < 1)).toBe(true);
  expect(report.collisions.some((c) => c.progress === 1)).toBe(false);
  expect(report.process.status).toBe("failed");
});
it("forms and certifies a six-face cuboid without relying on AI suggestions", () => {
  const s = createSheet();
  s.polygon = [
    [
      [0, -20],
      [40, -20],
      [40, 0],
      [60, 0],
      [60, 30],
      [40, 30],
      [40, 80],
      [0, 80],
      [0, 30],
      [-20, 30],
      [-20, 0],
      [0, 0],
    ],
  ];
  s.anchor = [20, 15];
  s.creases = (
    [
      [
        [0, 0],
        [40, 0],
      ],
      [
        [40, 0],
        [40, 30],
      ],
      [
        [40, 30],
        [0, 30],
      ],
      [
        [0, 30],
        [0, 0],
      ],
      [
        [40, 50],
        [0, 50],
      ],
    ] as [number[], number[]][]
  ).map(([a, b], i) => ({
    id: "fold" + i,
    a: a as [number, number],
    b: b as [number, number],
    angle: 0,
    direction: "valley" as const,
    side: 1 as const,
  }));
  const c = candidate(s, 90),
    target = defaultFormationTarget(c.base);
  target.kind = "box";
  const report = checkCandidate(
    s,
    c,
    target,
    defaultFormationSettings,
    0,
    performance.now() + 2000,
  );
  expect(report.surfaceClosed).toBe(true);
  expect(report.status).toBe("satisfied");
  expect(report.dimensions.map((n) => Math.round(n))).toEqual([40, 20, 30]);
  expect(report.process.status).toBe("passed");
  expect(
    localCandidates(s, target, defaultFormationSettings).some(
      (r) => r.report.status === "satisfied",
    ),
  ).toBe(true);
});

it("permits opted-in coplanar contact while preserving true crossing failures", () => {
  const s = tray(),
    c = candidate(s);
  c.hinges[0].angle = 180;
  const t = defaultFormationTarget(c.base);
  t.kind = "other";
  const strict = checkCandidate(s, c, t, defaultFormationSettings);
  const relaxed = checkCandidate(s, c, t, {
    ...defaultFormationSettings,
    allowCoplanarContact: true,
  });
  expect(strict.collisions.some((x) => x.progress === 1)).toBe(true);
  expect(relaxed.collisions.some((x) => x.progress === 1)).toBe(false);
  expect(relaxed.messages.join(" ")).toContain("共面贴合");
  const strip = createSheet(280, 20);
  strip.creases = [
    {
      id: "a",
      a: [30, 0],
      b: [30, 20],
      angle: 0,
      direction: "valley",
      side: 1,
    },
    {
      id: "b",
      a: [130, 0],
      b: [130, 20],
      angle: 0,
      direction: "valley",
      side: 1,
    },
  ];
  const crossing = candidate(strip, 170);
  crossing.sequence = ["h2", "h1"];
  const goal = defaultFormationTarget(crossing.base);
  goal.kind = "other";
  const r = checkCandidate(strip, crossing, goal, {
    ...defaultFormationSettings,
    allowCoplanarContact: true,
  });
  expect(r.process.status).toBe("failed");
  expect(r.collisions.some((x) => x.progress < 1)).toBe(true);
});
it("repairs a bad tray candidate without changing material or locked angles", () => {
  const s = tray(),
    c = candidate(s);
  c.hinges[0].angle = 180;
  s.folding = { lockedCreases: [s.creases[1].id] };
  const before = JSON.stringify(s),
    t = defaultFormationTarget(c.base);
  t.kind = "tray";
  const result = repairCandidate(s, c, t, defaultFormationSettings);
  expect(result.report.status).toBe("satisfied");
  expect(result.candidate.hinges.find((h) => h.id === "h2")!.angle).toBe(90);
  expect(JSON.stringify(s)).toBe(before);
  expect(c.hinges[0].angle).toBe(180);
});
