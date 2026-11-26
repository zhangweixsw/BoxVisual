import pc from "polygon-clipping";
import type { Sheet, EdgeRef, V2 } from "./model";
import { uid } from "./model";
import { area, nearestEdge, replacePolygons, creaseSegments } from "./geometry";
import { validateSheet } from "./editor";

export interface ExtrusionResult {
  base: Sheet;
  source: EdgeRef;
  sheet: Sheet;
  edge: EdgeRef;
  length: number;
  angle: number;
  direction: V2;
  hingeId: string;
}
export function edgeFrame(sheet: Sheet, edge: EdgeRef) {
  if (edge.kind !== "boundary" || edge.ring !== 0)
    throw Error("Ctrl 拉伸需要选择一条外轮廓直边");
  const ring = sheet.outlinePath
    ? sheet.outlinePath.map((n) => n.point)
    : sheet.polygon[0];
  const a = ring[edge.index],
    b = ring[(edge.index + 1) % ring.length];
  if (!a || !b) throw Error("选中边已失效，请重新选择");
  if (
    sheet.outlinePath &&
    (sheet.outlinePath[edge.index].out ||
      sheet.outlinePath[(edge.index + 1) % ring.length].in)
  )
    throw Error("曲线边不能直接拉伸，请选择直边");
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]),
    sign = area(sheet.polygon[0]) > 0 ? 1 : -1;
  if (length < 0.001) throw Error("选中边过短");
  const outward: V2 = [
    ((b[1] - a[1]) / length) * sign,
    (-(b[0] - a[0]) / length) * sign,
  ];
  return { a, b, outward, length };
}
export function angledExtrude(
  base: Sheet,
  source: EdgeRef,
  length: number,
  angle: number,
  direction?: V2,
  hingeId: string = uid(),
): ExtrusionResult {
  if (!Number.isFinite(length) || length < 0.1 || length > 10000)
    throw Error("拉伸长度需为 0.1～10000 mm");
  if (!Number.isFinite(angle) || Math.abs(angle) > 180)
    throw Error("折起角度需为 -180°～180°");
  if (base.creases.length >= 24) throw Error("每张纸最多支持 24 条折痕");
  const { a, b, outward, length: edgeLength } = edgeFrame(base, source);
  const dir = direction || outward,
    d = Math.hypot(...dir);
  if (!Number.isFinite(d) || d < 1e-8)
    throw Error("请选择纸面向外方向或 Y 法向轴");
  const unit: V2 = [dir[0] / d, dir[1] / d],
    dot = unit[0] * outward[0] + unit[1] * outward[1];
  if (Math.abs(dot) < 0.001)
    throw Error("该轴与边平行；请选择纸面向外的轴或绿色 Y 法向轴");
  if (dot <= 0) throw Error("请向纸张外侧拖动；向内拖动不会新增纸面");
  if (creaseSegments(base.polygon, { a, b }).length)
    throw Error("该边延长线穿过其他纸面，请先切断为独立部件再拉伸");
  const c: V2 = [b[0] + unit[0] * length, b[1] + unit[1] * length],
    e: V2 = [a[0] + unit[0] * length, a[1] + unit[1] * length];
  const parts = replacePolygons(
    base,
    pc
      .union(base.polygon, [[a, b, c, e]])
      .map((p) => p.map((r) => r.slice(0, -1) as V2[])),
  );
  if (parts.length !== 1) throw Error("拉伸必须生成与原纸面相连的区域");
  const sheet = parts[0],
    paperArea = (s: Sheet) =>
      Math.abs(area(s.polygon[0])) -
      s.polygon.slice(1).reduce((sum, r) => sum + Math.abs(area(r)), 0);
  if (
    Math.abs(paperArea(sheet) - paperArea(base) - edgeLength * length * dot) >
    Math.max(0.01, edgeLength * length * 1e-6)
  )
    throw Error("新增纸面与已有纸样重叠，请缩短长度或调整方向");
  sheet.creases.push({
    id: hingeId,
    a: [...a],
    b: [...b],
    angle: Math.abs(angle),
    direction: angle < 0 ? "mountain" : "valley",
    side: 1,
  });
  const mid: V2 = [(c[0] + e[0]) / 2, (c[1] + e[1]) / 2],
    nearest = nearestEdge(mid, sheet.polygon[0]);
  if (nearest.distance > 0.001) throw Error("新边无法保留，请调整拉伸方向");
  validateSheet(sheet);
  return {
    base: structuredClone(base),
    source: structuredClone(source),
    sheet,
    edge: { kind: "boundary", ring: 0, index: nearest.index },
    length,
    angle,
    direction: unit,
    hingeId,
  };
}
