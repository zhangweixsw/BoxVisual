import { validateFormationSession } from "./formationState";
import type {
  FormationTarget,
  FormationSettings,
  FormationReport,
} from "./formationEngine";
import type { FormationCandidate } from "./autoFormation";
import { validateGroups, type SelectionGroup } from "./groups";
import { validateCadData } from "./cadValidation";
import type { PlacementConstraint } from "./placement";
import type { SpatialConstraint } from "./spatial";
import type {
  CadModel,
  EvaluatedTopology,
  Parameter,
  NetCamera,
} from "./cadTypes";
import { flattenPath } from "./path";
export type V2 = [number, number];
export type V3 = [number, number, number];
export type Ring = V2[];
export type Polygon = Ring[];
export type Tool =
  | "select"
  | "move"
  | "rotate"
  | "scale"
  | "extend"
  | "crease"
  | "fold"
  | "hole"
  | "cut"
  | "pen"
  | "circle"
  | "rectangle"
  | "ellipse"
  | "rounded"
  | "assemble";
export type SelectionMode = "object" | "point" | "edge" | "face";
export interface VertexRef {
  ring: number;
  index: number;
  id?: string;
}
export type EdgeRef =
  | { kind: "boundary"; ring: number; index: number; id?: string }
  | { kind: "crease"; id: string };
export interface Selection {
  mode: SelectionMode;
  objects?: string[];
  points: VertexRef[];
  edges: EdgeRef[];
  face: number | null;
  faceId?: string;
}
export const emptySelection = (mode: SelectionMode = "object"): Selection => ({
  mode,
  points: [],
  edges: [],
  face: null,
});
export interface PathNode {
  point: V2;
  in?: V2;
  out?: V2;
}
export interface Crease {
  id: string;
  a: V2;
  b: V2;
  angle: number;
  direction: "mountain" | "valley";
  side: 1 | -1;
}
export interface Sheet {
  formation?: {
    geometryKey: string;
    target: FormationTarget;
    settings: FormationSettings;
    report: FormationReport;
    candidate: FormationCandidate;
  };
  cuts?: { id: string; a: V2; b: V2 }[];
  imported?: {
    taskId: string;
    document: string;
    tolerance: number;
    finite: true;
    sources: string[];
    source?: {
      protocol: 1;
      id: string;
      document: string;
      ignored: number;
      paths: {
        id: string;
        closed: boolean;
        nodes: PathNode[];
        name?: string;
        layer?: string;
        stroke?: string;
      }[];
    };
  };
  folding?: { lockedCreases: string[] };
  netPosition?: V2;
  cad?: CadModel;
  topology?: EvaluatedTopology;
  id: string;
  name: string;
  polygon: Polygon;
  creases: Crease[];
  thickness: number;
  color: string;
  position: V3;
  rotation: V3;
  anchor: V2;
  outlinePath?: PathNode[];
}
export interface Attachment {
  id: string;
  kind: "glue" | "insert";
  a: string;
  b: string;
  pointA: V2;
  pointB: V2;
  offset: V3;
}
export interface Project {
  groups?: SelectionGroup[];
  format: "boxvisual";
  version: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11;
  spatialConstraints?: SpatialConstraint[];
  placementConstraints?: PlacementConstraint[];
  parameters?: Parameter[];
  name: string;
  sheets: Sheet[];
  attachments: Attachment[];
  view: {
    fold: number;
    showNet: boolean;
    netCameras?: Record<string, NetCamera>;
    netCamera?: NetCamera;
  };
  updated: string;
}
export const uid = () => crypto.randomUUID();
export const rectangle = (w: number, h: number): Polygon => [
  [
    [0, 0],
    [w, 0],
    [w, h],
    [0, h],
  ],
];
export const createSheet = (w = 240, h = 180, name = "纸张 01"): Sheet => ({
  id: uid(),
  name,
  polygon: rectangle(w, h),
  creases: [],
  thickness: 0.4,
  color: "#eee5d4",
  position: [0, 0, 0],
  rotation: [0, 0, 0],
  anchor: [w / 2, h / 2],
});
export function blankProject(): Project {
  return {
    format: "boxvisual",
    version: 1,
    name: "未命名纸结构",
    sheets: [createSheet()],
    attachments: [],
    view: { fold: 1, showNet: true },
    updated: new Date().toISOString(),
  };
}
export function example(kind: "box" | "insert" | "liner" = "box"): Project {
  const p = blankProject();
  p.name =
    kind === "box" ? "折叠托盘" : kind === "insert" ? "插接结构" : "外盒与内衬";
  const s = p.sheets[0];
  s.name = "托盘纸样";
  s.polygon = [
    [
      [45, 0],
      [225, 0],
      [225, 45],
      [270, 45],
      [270, 165],
      [225, 165],
      [225, 210],
      [45, 210],
      [45, 165],
      [0, 165],
      [0, 45],
      [45, 45],
    ],
  ];
  s.anchor = [135, 105];
  s.creases = [
    { a: [45, 45], b: [225, 45], side: -1 },
    { a: [225, 45], b: [225, 165], side: -1 },
    { a: [225, 165], b: [45, 165], side: -1 },
    { a: [45, 165], b: [45, 45], side: -1 },
  ].map((c) => ({
    ...c,
    a: c.a as V2,
    b: c.b as V2,
    side: c.side as -1,
    id: uid(),
    angle: 90,
    direction: "valley",
  }));
  if (kind === "insert") {
    s.name = "带插槽托盘";
    s.polygon.push(
      [
        [80, 43],
        [100, 43],
        [100, 47],
        [80, 47],
      ],
      [
        [170, 43],
        [190, 43],
        [190, 47],
        [170, 47],
      ],
    );
    const t = createSheet(150, 50, "插接挡板");
    t.position = [60, 15, 105];
    t.rotation = [90, 0, 0];
    p.sheets.push(t);
  }
  if (kind === "liner") {
    const t = createSheet(170, 110, "内衬");
    t.position = [50, 8, 50];
    t.color = "#d5dfd9";
    t.polygon.push(circle([85, 55], 30));
    p.sheets.push(t);
  }
  return p;
}
export function circle(center: V2, r: number, n = 64): Ring {
  return Array.from({ length: n }, (_, i) => [
    center[0] + Math.cos((i / n) * Math.PI * 2) * r,
    center[1] + Math.sin((i / n) * Math.PI * 2) * r,
  ]);
}
export function bounds(poly: Polygon) {
  const xs = poly[0].map((p) => p[0]),
    ys = poly[0].map((p) => p[1]);
  return {
    x: Math.min(...xs),
    y: Math.min(...ys),
    w: Math.max(...xs) - Math.min(...xs),
    h: Math.max(...ys) - Math.min(...ys),
  };
}
export function validateProject(raw: unknown): Project {
  const p = raw as Project;
  if (
    !p ||
    p.format !== "boxvisual" ||
    ![1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].includes(p.version) ||
    !Array.isArray(p.sheets) ||
    !p.sheets.length ||
    p.sheets.length > 100
  )
    throw Error("不支持的工程文件或版本");
  validateGroups(p.groups);
  const finite = (x: unknown) =>
    typeof x === "number" && Number.isFinite(x) && Math.abs(x) < 1e7;
  const point = (v: unknown, n: number) =>
    Array.isArray(v) && v.length === n && v.every(finite);
  const ids = new Set<string>();
  for (const s of p.sheets) {
    validateFormationSession(s.formation);
    if (
      typeof s.id !== "string" ||
      ids.has(s.id) ||
      typeof s.name !== "string" ||
      !Array.isArray(s.polygon) ||
      !s.polygon.length ||
      !s.polygon.every(
        (r) =>
          Array.isArray(r) &&
          r.length >= 3 &&
          r.length < 10000 &&
          r.every((v) => point(v, 2)),
      ) ||
      !finite(s.thickness) ||
      s.thickness <= 0 ||
      !point(s.position, 3) ||
      (s.netPosition !== undefined && !point(s.netPosition, 2)) ||
      !point(s.rotation, 3) ||
      !point(s.anchor, 2) ||
      !/^#[0-9a-f]{6}$/i.test(s.color) ||
      !Array.isArray(s.creases) ||
      s.creases.length > (s.imported ? 128 : 24) ||
      s.polygon.length > 512
    )
      throw Error("纸样数据无效");
    if (
      s.cuts !== undefined &&
      (!Array.isArray(s.cuts) ||
        s.cuts.length > 5000 ||
        s.cuts.some(
          (c) =>
            !c || typeof c.id !== "string" || !point(c.a, 2) || !point(c.b, 2),
        ))
    )
      throw Error("内部切口数据无效");
    if (s.imported?.source) {
      const source = s.imported.source;
      if (
        source.protocol !== 1 ||
        typeof source.document !== "string" ||
        !Array.isArray(source.paths) ||
        source.paths.length > 5000 ||
        source.paths.reduce(
          (n, p) => n + (Array.isArray(p.nodes) ? p.nodes.length : 20001),
          0,
        ) > 20000 ||
        source.paths.some(
          (p) =>
            !p ||
            typeof p.id !== "string" ||
            !Array.isArray(p.nodes) ||
            p.nodes.length < 2 ||
            p.nodes.some(
              (n) =>
                !n ||
                !point(n.point, 2) ||
                (n.in !== undefined && !point(n.in, 2)) ||
                (n.out !== undefined && !point(n.out, 2)),
            ),
        )
      )
        throw Error("原始刀模数据无效");
    }
    ids.add(s.id);
    if (
      s.folding &&
      (!Array.isArray(s.folding.lockedCreases) ||
        s.folding.lockedCreases.length > (s.imported ? 128 : 24) ||
        s.folding.lockedCreases.some(
          (id) => typeof id !== "string" || !s.creases.some((c) => c.id === id),
        ))
    )
      throw Error("折纸角度锁定引用无效，请解除失效引用");
    if (
      s.outlinePath !== undefined &&
      (!Array.isArray(s.outlinePath) ||
        s.outlinePath.length < 3 ||
        s.outlinePath.length > 512 ||
        s.outlinePath.some(
          (n) =>
            !n ||
            !point(n.point, 2) ||
            (n.in !== undefined && !point(n.in, 2)) ||
            (n.out !== undefined && !point(n.out, 2)),
        ))
    )
      throw Error("钢笔轮廓节点无效");
    if (s.outlinePath) {
      const contour = flattenPath(s.outlinePath);
      if (
        contour.length !== s.polygon[0].length ||
        contour.some(
          (p, i) =>
            Math.hypot(p[0] - s.polygon[0][i][0], p[1] - s.polygon[0][i][1]) >
            0.001,
        )
      )
        throw Error("曲线轮廓与纸样不一致");
    }
    const creaseIds = new Set<string>();
    for (const c of s.creases) {
      if (
        typeof c.id !== "string" ||
        creaseIds.has(c.id) ||
        !point(c.a, 2) ||
        !point(c.b, 2) ||
        !finite(c.angle) ||
        c.angle < 0 ||
        c.angle > 180 ||
        !["mountain", "valley"].includes(c.direction) ||
        ![1, -1].includes(c.side) ||
        Math.hypot(c.a[0] - c.b[0], c.a[1] - c.b[1]) < 0.01
      )
        throw Error("折痕参数无效");
      creaseIds.add(c.id);
    }
  }
  if (
    !Array.isArray(p.attachments) ||
    p.attachments.some(
      (a) =>
        typeof a.id !== "string" ||
        !["glue", "insert"].includes(a.kind) ||
        !ids.has(a.a) ||
        !ids.has(a.b) ||
        a.a === a.b ||
        !point(a.pointA, 2) ||
        !point(a.pointB, 2) ||
        !point(a.offset, 3),
    )
  )
    throw Error("装配数据无效");
  if (
    typeof p.name !== "string" ||
    !p.view ||
    !finite(p.view.fold) ||
    p.view.fold < 0 ||
    p.view.fold > 1 ||
    typeof p.view.showNet !== "boolean"
  )
    throw Error("工程信息无效");
  if (
    p.view.netCamera &&
    (!point(p.view.netCamera.center, 2) ||
      !finite(p.view.netCamera.scale) ||
      p.view.netCamera.scale <= 0 ||
      typeof p.view.netCamera.manual !== "boolean")
  )
    throw Error("统一展开图视点无效");
  if (p.placementConstraints !== undefined) {
    if (
      !Array.isArray(p.placementConstraints) ||
      p.placementConstraints.length > 500
    )
      throw Error("距离锁定数据无效");
    const lockIds = new Set<string>(),
      anchor = (a: any) =>
        a &&
        typeof a.sheetId === "string" &&
        ["center", "vertex", "edge", "face"].includes(a.kind) &&
        (a.kind === "center" ||
          (typeof a.entityId === "string" &&
            a.entityId.length > 0 &&
            a.entityId.length < 2048)) &&
        (!a.location ||
          ["center", "left", "right", "top", "bottom"].includes(a.location));
    for (const c of p.placementConstraints) {
      if (
        !c ||
        typeof c.id !== "string" ||
        lockIds.has(c.id) ||
        typeof c.name !== "string" ||
        c.name.length > 100 ||
        !anchor(c.target) ||
        !anchor(c.reference) ||
        !["x", "y", "normal", "center", "coincident"].includes(c.mode) ||
        !finite(c.distance) ||
        typeof c.enabled !== "boolean" ||
        (c.alsoGap !== undefined && typeof c.alsoGap !== "boolean")
      )
        throw Error("距离锁定数据无效");
      lockIds.add(c.id);
    }
  }
  if (p.spatialConstraints !== undefined) {
    if (
      !Array.isArray(p.spatialConstraints) ||
      p.spatialConstraints.length > 256
    )
      throw Error("三维约束列表无效");
    const seen = new Set<string>();
    const ref = (r: unknown) => {
      const v = r as SpatialConstraint["a"];
      return (
        v &&
        typeof v.sheetId === "string" &&
        typeof v.entityId === "string" &&
        ["vertex", "edge", "face"].includes(v.kind)
      );
    };
    for (const c of p.spatialConstraints) {
      if (
        !c ||
        typeof c.id !== "string" ||
        seen.has(c.id) ||
        typeof c.name !== "string" ||
        c.name.length > 100 ||
        ![
          "fixed",
          "parallel",
          "perpendicular",
          "angle",
          "coincident",
          "center",
          "distance",
          "axisDistance",
          "axisParallel",
          "coplanar",
        ].includes(c.kind) ||
        !ref(c.a) ||
        (c.b !== undefined && !ref(c.b)) ||
        !["x", "y", "z"].includes(c.axis) ||
        !finite(c.value) ||
        typeof c.enabled !== "boolean" ||
        (c.fixedPoints !== undefined &&
          (!Array.isArray(c.fixedPoints) ||
            c.fixedPoints.length > 10000 ||
            !c.fixedPoints.every((v) => point(v, 3))))
      )
        throw Error("三维约束数据无效");
      seen.add(c.id);
    }
  }
  const result = structuredClone(p);
  validateCadData(result);
  return result;
}
