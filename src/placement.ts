import { bounds, type Project, type Sheet, type V2 } from "./model";
import { faceEntities, edgeEntity } from "./cad";
import { vertices } from "./editor";
import { netOrigin, toNet, initNetLayout } from "./netLayout";
export interface PlacementAnchor {
  sheetId: string;
  kind: "center" | "vertex" | "edge" | "face";
  entityId?: string;
  location?: "center" | "left" | "right" | "top" | "bottom";
}
export interface PlacementConstraint {
  id: string;
  name: string;
  target: PlacementAnchor;
  reference: PlacementAnchor;
  mode: "x" | "y" | "normal" | "center" | "coincident";
  distance: number;
  alsoGap?: boolean;
  enabled: boolean;
}
export interface AnchorGeometry {
  point: V2;
  a?: V2;
  b?: V2;
  curved?: boolean;
}
export function anchorGeometry(
  p: Project,
  ref: PlacementAnchor,
): AnchorGeometry {
  const s = p.sheets.find((s) => s.id === ref.sheetId);
  if (!s) throw Error("引用的图形已删除");
  const bb = (poly: Sheet["polygon"]) => {
    const b = bounds(poly);
    let v: V2 = [b.x + b.w / 2, b.y + b.h / 2];
    if (ref.location === "left") v[0] = b.x;
    if (ref.location === "right") v[0] = b.x + b.w;
    if (ref.location === "top") v[1] = b.y;
    if (ref.location === "bottom") v[1] = b.y + b.h;
    return { point: toNet(s, v) };
  };
  if (ref.kind === "center") return bb(s.polygon);
  if (ref.kind === "face") {
    const face = faceEntities(s).find((f) => f.id === ref.entityId);
    if (!face) throw Error("引用面已变化，请重新拾取");
    return bb(face.polygon);
  }
  if (ref.kind === "vertex") {
    const v = vertices(s).find((v) => v.ref.id === ref.entityId);
    if (!v) throw Error("引用点已变化，请重新拾取");
    return { point: toNet(s, v.point) };
  }
  const e = edgeEntity(
    s,
    s.creases.some((c) => c.id === ref.entityId)
      ? { kind: "crease", id: ref.entityId! }
      : { kind: "boundary", ring: 0, index: 0, id: ref.entityId },
  );
  const a = toNet(s, e.a),
    b = toNet(s, e.b);
  return {
    a,
    b,
    curved: e.curved,
    point: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
  };
}
export function constraintGeometry(p: Project, c: PlacementConstraint) {
  const t = anchorGeometry(p, c.target),
    r = anchorGeometry(p, c.reference),
    sheet = p.sheets.find((s) => s.id === c.target.sheetId)!;
  const targetCenter = anchorGeometry(p, {
    sheetId: sheet.id,
    kind: "center",
  }).point;
  let tangent: V2 = [1, 0],
    normal: V2 = [0, 1];
  if (c.mode === "normal" || c.mode === "center") {
    if (!r.a || !r.b || r.curved)
      throw Error("边距和沿边居中需要选择一条直线参考边");
    const dx = r.b[0] - r.a[0],
      dy = r.b[1] - r.a[1],
      len = Math.hypot(dx, dy);
    if (len < 1e-8) throw Error("参考边长度为零");
    tangent = [dx / len, dy / len];
    normal = [-tangent[1], tangent[0]];
    if ((c.mode === "normal" || c.alsoGap) && t.a && t.b) {
      if (t.curved) throw Error("目标定位边必须为直边，可改选点或图形中心");
      const dx = t.b[0] - t.a[0],
        dy = t.b[1] - t.a[1];
      if (
        Math.abs(dx * tangent[1] - dy * tangent[0]) >
        Math.hypot(dx, dy) * 1e-6
      )
        throw Error("两条定位边须平行；尺寸不变时请改选目标点或中心");
    }
  }
  return { target: t, reference: r, targetCenter, tangent, normal };
}
const dot = (a: V2, b: V2) => a[0] * b[0] + a[1] * b[1];
export function placementRows(
  p: Project,
  c: PlacementConstraint,
): { n: V2; rhs: number }[] {
  const g = constraintGeometry(p, c),
    offset: V2 = [
      g.target.point[0] - g.reference.point[0],
      g.target.point[1] - g.reference.point[1],
    ],
    rows: { n: V2; rhs: number }[] = [];
  if (c.mode === "x" || c.mode === "coincident")
    rows.push({
      n: [1, 0],
      rhs: (c.mode === "coincident" ? 0 : c.distance) - offset[0],
    });
  if (c.mode === "y" || c.mode === "coincident")
    rows.push({
      n: [0, 1],
      rhs: (c.mode === "coincident" ? 0 : c.distance) - offset[1],
    });
  if (c.mode === "normal" || (c.mode === "center" && c.alsoGap))
    rows.push({ n: g.normal, rhs: c.distance - dot(offset, g.normal) });
  if (c.mode === "center")
    rows.push({
      n: g.tangent,
      rhs: -dot(
        [
          g.targetCenter[0] - g.reference.point[0],
          g.targetCenter[1] - g.reference.point[1],
        ],
        g.tangent,
      ),
    });
  return rows;
}
/** Directed rigid translations only. No material vertices, sizes or fold angles are changed. */
export function applyPlacementConstraints(
  p: Project,
  previous?: Project,
): Project {
  initNetLayout(p);
  const locks = (p.placementConstraints || []).filter((c) => c.enabled),
    done = new Set<string>(),
    visiting = new Set<string>();
  if (
    locks.some(
      (c) => !Number.isFinite(c.distance) || Math.abs(c.distance) >= 1e7,
    )
  )
    throw Error("锁定距离超出支持范围");
  const sameLocks =
    previous &&
    JSON.stringify(previous.placementConstraints || []) ===
      JSON.stringify(p.placementConstraints || []);
  function solve(id: string) {
    if (done.has(id)) return;
    if (visiting.has(id)) throw Error("距离锁定存在循环引用，请解除其中一项");
    visiting.add(id);
    const group = locks.filter((c) => c.target.sheetId === id);
    for (const c of group) {
      if (c.reference.sheetId === id)
        throw Error(c.name + "：不能锁定到同一图形自身");
      if (!p.sheets.some((s) => s.id === id))
        throw Error(c.name + "：目标图形已删除，请先解除锁定");
      solve(c.reference.sheetId);
    }
    if (group.length) {
      const rows = group.flatMap((c) => {
        try {
          return placementRows(p, c);
        } catch (e) {
          throw Error(c.name + "：" + (e as Error).message);
        }
      });
      let xx = 0,
        xy = 0,
        yy = 0,
        bx = 0,
        by = 0;
      for (const { n, rhs } of rows) {
        xx += n[0] * n[0];
        xy += n[0] * n[1];
        yy += n[1] * n[1];
        bx += n[0] * rhs;
        by += n[1] * rhs;
      }
      const det = xx * yy - xy * xy;
      let d: V2;
      if (Math.abs(det) > 1e-10)
        d = [(bx * yy - by * xy) / det, (by * xx - bx * xy) / det];
      else {
        const row = rows[0];
        d = [row.n[0] * row.rhs, row.n[1] * row.rhs];
      }
      if (
        !d.every(Number.isFinite) ||
        rows.some((r) => Math.abs(dot(r.n, d) - r.rhs) > 0.001)
      )
        throw Error(
          "距离锁定冲突：" +
            group.map((c) => c.name).join("、") +
            "；请修改或解除重复定位",
        );
      const s = p.sheets.find((s) => s.id === id)!,
        old = previous?.sheets.find((s) => s.id === id),
        a = old && netOrigin(old),
        b = netOrigin(s);
      if (
        sameLocks &&
        a &&
        Math.hypot(a[0] - b[0], a[1] - b[1]) > 1e-6 &&
        Math.hypot(...d) > 0.001
      )
        throw Error(
          "位置被“" + group[0].name + "”锁定，请修改或解除距离锁定后移动",
        );
      s.netPosition = [b[0] + d[0], b[1] + d[1]];
      if (s.netPosition.some((v) => !Number.isFinite(v) || Math.abs(v) >= 1e7))
        throw Error("锁定位置超出支持范围");
      s.position = [s.position[0] + d[0], s.position[1], s.position[2] + d[1]];
    }
    visiting.delete(id);
    done.add(id);
  }
  for (const c of locks) solve(c.target.sheetId);
  return p;
}
