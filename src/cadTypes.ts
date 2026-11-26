import type { V2, Polygon, PathNode, Crease } from "./model";
export interface EntityRef {
  sheetId: string;
  id: string;
  kind: "edge" | "face" | "vertex";
}
export interface NetCamera {
  center: V2;
  scale: number;
  manual: boolean;
}
export interface GeometryState {
  cuts?: { id: string; a: V2; b: V2 }[];
  polygon: Polygon;
  creases: Crease[];
  anchor: V2;
  outlinePath?: PathNode[];
}
export interface TopoEdge {
  id: string;
  ring: number;
  index: number;
  a: V2;
  b: V2;
  curved?: boolean;
  featureId?: string;
}
export interface EvaluatedTopology {
  edges: TopoEdge[];
  vertices: { id: string; ring: number; index: number; point: V2 }[];
}
export interface PointAnchor {
  edgeId?: string;
  t?: number;
  uv: V2;
}
export interface HoleProfile {
  kind: "rectangle" | "circle" | "ellipse" | "rounded" | "pen";
  width: number;
  height: number;
  radius: number;
  nodes?: PathNode[];
}
export interface HoleItem {
  id: string;
  uv: V2;
  profile: HoleProfile;
  rotation: number;
  enabled: boolean;
  independent?: boolean;
  offset?: V2;
}
export interface HolePattern {
  id: string;
  sourceId: string;
  members: string[];
  slots?: number[];
  kind: "horizontal" | "vertical" | "grid";
  count: number;
  rows: number;
  columns: number;
  spacing: "gap" | "center";
  gapX: number;
  gapY: number;
}
export interface HoleBatchFeature {
  id: string;
  kind: "holeBatch";
  faceId: string;
  holes: HoleItem[];
  patterns: HolePattern[];
}
export type Feature =
  | HoleBatchFeature
  | { id: string; kind: "hole"; faceId: string; uv: V2; profile: HoleProfile }
  | {
      id: string;
      kind: "extrude";
      edgeId: string;
      length: number;
      angle: number;
      direction: V2;
      hingeId: string;
      independentSides?: boolean;
    }
  | {
      id: string;
      kind: "crease";
      a: PointAnchor;
      b: PointAnchor;
      crease: Crease;
    }
  | { id: string; kind: "cut"; points: PointAnchor[]; part: number }
  | {
      id: string;
      kind: "edit";
      handles?: { id: string; in?: V2 | null; out?: V2 | null }[];
      moves: { id: string; delta: V2 }[];
      creases: Crease[];
      creaseEdits?: { id: string; a: V2; b: V2 }[];
    };
export interface CadModel {
  deletedLines?: { creases: string[]; cuts: string[] };
  localDimensions?: {
    parameterId: string;
    edgeId: string;
    stage: string;
    length: number;
    frozen?: boolean;
    preservedLengths?: Record<string, number>;
  }[];
  preserveAngles?: boolean;
  labels?: Record<string, string>;
  base: GeometryState;
  baseEdgeIds: string[][];
  baseVertexIds: string[][];
  features: Feature[];
  fixed: V2;
  fixedVertex: number;
}
export interface DimensionBinding {
  extrusionId?: string;
  preservedLengths?: Record<string, number>;
  holeId?: string;
  mode?: "local" | "shape";
  stage?: string;
  sheetId: string;
  edgeId?: string;
  featureId?: string;
  property?: "width" | "height" | "radius";
}
export type ExpressionNode =
  | { kind: "number"; value: number; unit: "mm" | "scalar" }
  | { kind: "ref"; id: string }
  | { kind: "unary"; op: "+" | "-"; value: ExpressionNode }
  | {
      kind: "binary";
      op: "+" | "-" | "*" | "/";
      left: ExpressionNode;
      right: ExpressionNode;
    };
export interface Parameter {
  id: string;
  name: string;
  unit: "mm" | "scalar";
  expression: string;
  ast?: ExpressionNode;
  value: number;
  binding?: DimensionBinding;
}
export interface HoleDraft {
  sheetId: string;
  faceId: string;
  profile: HoleProfile;
  center: V2;
  closed: boolean;
  error?: string;
}
