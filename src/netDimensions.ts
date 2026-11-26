import type { Project, Sheet, Selection, V2 } from "./model";
import { edgeById, replaySheet } from "./cad";
import { selectionCenter } from "./editor";
import { materialPoint, area, sheetCreaseSegments } from "./geometry";
import { extrusionSide, canonicalBinding } from "./dimensionRules";

export type NetDimension = {
  sheetId: string;
  kind: "edge" | "extrusion" | "fold" | "position" | "rotation";
  id: string;
  value: number;
  label: string;
  unit: "mm" | "°";
  a: V2;
  b: V2;
  selected?: boolean;
  selection?: Selection;
  revision?: string;
  parameter?: string;
  labelSide?: number;
  extrusionId?: string;
  linkedSides?: boolean;
  readOnly?: boolean;
};
export const dimensionNumber = (n: number) => Number(n.toFixed(3)).toString();

/** Split measurement spans at real finite intersections; keep the source hinge intact. */
export function dimensionSpans(a: V2, b: V2, lines: [V2, V2][]): [V2, V2][] {
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    len = Math.hypot(dx, dy);
  if (len < 1e-7) return [];
  const ts = [0, 1],
    eps = 1e-6 / len;
  const add = (t: number) => {
    if (t > eps && t < 1 - eps && !ts.some((x) => Math.abs(x - t) <= eps))
      ts.push(t);
  };
  for (const [c, d] of lines) {
    const ex = d[0] - c[0],
      ey = d[1] - c[1],
      den = dx * ey - dy * ex;
    const cx = c[0] - a[0],
      cy = c[1] - a[1],
      otherLen = Math.hypot(ex, ey);
    if (otherLen < 1e-7) continue;
    if (Math.abs(den) > 1e-10 * len * otherLen) {
      const t = (cx * ey - cy * ex) / den,
        u = (cx * dy - cy * dx) / den;
      if (u >= -1e-6 / otherLen && u <= 1 + 1e-6 / otherLen) add(t);
    } else if (Math.abs(cx * dy - cy * dx) / len <= 1e-6) {
      add((cx * dx + cy * dy) / (len * len));
      add(((d[0] - a[0]) * dx + (d[1] - a[1]) * dy) / (len * len));
    }
  }
  ts.sort((x, y) => x - y);
  const at = (t: number): V2 => [a[0] + dx * t, a[1] + dy * t];
  return ts.slice(1).map((t, i) => [at(ts[i]), at(t)]);
}
export function paperDimensions(
  project: Project,
  s: Sheet,
  selection?: Selection,
): NetDimension[] {
  const result: NetDimension[] = [],
    seen = new Set<string>();
  const lines: [V2, V2][] = [
    ...(s.topology?.edges.map((e) => [e.a, e.b] as [V2, V2]) || []),
    ...s.creases.flatMap((c) => sheetCreaseSegments(s, c)),
    ...(s.cuts?.map((c) => [c.a, c.b] as [V2, V2]) || []),
  ];
  for (const id of new Set([
    ...(s.topology?.edges.map((e) => e.id) || []),
    ...s.creases.map((c) => c.id),
  ])) {
    try {
      const entity = edgeById(s, id);
      if (seen.has(id) || entity.curved) continue;
      seen.add(id);
      const p = project.parameters?.find(
        (p) =>
          p.binding?.sheetId === s.id &&
          (p.binding.edgeId === id ||
            (extrusionSide(s, id) &&
              !extrusionSide(s, id)!.independentSides &&
              canonicalBinding(s, p.binding).extrusionId ===
                extrusionSide(s, id)!.id)),
      );
      const crease = s.creases.find((c) => c.id === id);
      const spans = (
        crease
          ? sheetCreaseSegments(s, crease)
          : [[entity.a, entity.b] as [V2, V2]]
      ).flatMap(([a, b]) => dimensionSpans(a, b, lines));
      const split =
        spans.length !== 1 ||
        Math.abs(
          Math.hypot(entity.b[0] - entity.a[0], entity.b[1] - entity.a[1]) -
            (spans[0]
              ? Math.hypot(
                  spans[0][1][0] - spans[0][0][0],
                  spans[0][1][1] - spans[0][0][1],
                )
              : 0),
        ) > 1e-6;
      const first = result.length;
      result.push({
        sheetId: s.id,
        kind: "edge",
        id,
        a: entity.a,
        b: entity.b,
        value: Math.hypot(entity.b[0] - entity.a[0], entity.b[1] - entity.a[1]),
        label:
          p?.name ||
          (extrusionSide(s, id)
            ? extrusionSide(s, id)!.independentSides
              ? "拉伸侧边（独立）"
              : "拉伸侧边（共用长度）"
            : s.cad?.labels?.[id] || "直边"),
        parameter: p?.name,
        extrusionId: extrusionSide(s, id)?.id,
        linkedSides: extrusionSide(s, id)
          ? !extrusionSide(s, id)!.independentSides
          : undefined,
        labelSide:
          entity.ring >= 0 ? (area(s.polygon[0]) >= 0 ? -1 : 1) : undefined,
        unit: "mm",
        selected:
          selection?.mode === "edge" &&
          selection.edges.some((r) => r.id === id),
      });
      if (split) {
        const original = result.splice(first, 1)[0];
        spans.forEach(([a, b], i) =>
          result.push({
            ...original,
            id: id + ":measurement:" + i,
            a,
            b,
            value: Math.hypot(b[0] - a[0], b[1] - a[1]),
            label: "分段长度（测量）",
            parameter: undefined,
            extrusionId: undefined,
            linkedSides: undefined,
            readOnly: true,
          }),
        );
      }
    } catch {
      /* A split or curved edge is not an editable straight dimension. */
    }
  }
  for (const f of s.cad?.features || [])
    if (f.kind === "extrude" && !f.independentSides) {
      const hinge = s.creases.find((c) => c.id === f.hingeId);
      if (!hinge) continue;
      const a: V2 = [
          (hinge.a[0] + hinge.b[0]) / 2,
          (hinge.a[1] + hinge.b[1]) / 2,
        ],
        b: V2 = [
          a[0] + f.direction[0] * f.length,
          a[1] + f.direction[1] * f.length,
        ];
      result.push({
        sheetId: s.id,
        kind: "extrusion",
        id: f.id,
        value: f.length,
        label: "拉伸长度（两侧共用）",
        a,
        b,
        unit: "mm",
      });
    }
  for (const c of s.creases)
    result.push({
      sheetId: s.id,
      kind: "fold",
      id: c.id,
      value: c.angle * (c.direction === "valley" ? 1 : -1),
      label: "折角",
      unit: "°",
      a: c.a,
      b: c.b,
    });
  return result;
}
export function selectionPosition(
  s: Sheet,
  selection: Selection,
  fold: number,
): number[] {
  return selection.mode === "object"
    ? s.position
    : materialPoint(s, selectionCenter(s, selection), fold).toArray();
}
/** Feature dimensions edit the source step, then rebuild all later steps. */
export function editFeatureDimension(
  s: Sheet,
  d: NetDimension,
  value: number,
): Sheet {
  if (!Number.isFinite(value)) throw Error("请输入有效数值");
  const out = structuredClone(s);
  if (d.kind === "extrusion") {
    if (value < 0.1) throw Error("拉伸长度至少为 0.1 mm");
    const f = out.cad?.features.find((f) => f.id === d.id);
    if (f?.kind !== "extrude") throw Error("拉伸步骤已失效");
    f.length = value;
    return replaySheet(out);
  }
  if (d.kind === "fold") {
    if (Math.abs(value) > 180) throw Error("折角范围为 −180°～180°");
    if (out.folding?.lockedCreases.includes(d.id))
      throw Error("该折角已锁定，请先解除锁定");
    const c = out.creases.find((c) => c.id === d.id);
    if (!c) throw Error("折痕已失效");
    c.angle = Math.abs(value);
    c.direction = value < 0 ? "mountain" : "valley";
    return out;
  }
  throw Error("不支持的特征尺寸");
}

/** Constant screen-size labels, short-edge suppression, and collision avoidance. */
export function layoutDimensions(
  items: NetDimension[],
  scale: number,
  lengths: boolean,
  angles: boolean,
) {
  const boxes: { x: number; y: number; w: number; h: number }[] = [],
    result: {
      d: NetDimension;
      x: number;
      y: number;
      angle: number;
      text: string;
    }[] = [];
  for (const d of [...items].sort(
    (a, b) =>
      Number(!!b.selected) - Number(!!a.selected) ||
      Number(b.kind === "extrusion") - Number(a.kind === "extrusion"),
  )) {
    if (d.unit === "°" ? !angles : !lengths) continue;
    const dx = d.b[0] - d.a[0],
      dy = d.b[1] - d.a[1],
      len = Math.hypot(dx, dy),
      text =
        (d.parameter
          ? d.parameter + " · "
          : d.kind === "extrusion"
            ? "↗ "
            : d.kind === "fold"
              ? "折角 "
              : "") +
        dimensionNumber(d.value) +
        (d.unit === "°" ? "°" : "");
    const width = text.length * 6 + 8;
    if (len / scale < width + 12 && !d.selected) continue;
    let angle = (Math.atan2(dy, dx) * 180) / Math.PI;
    if (angle > 90) angle -= 180;
    if (angle < -90) angle += 180;
    for (const offset of d.labelSide
      ? [10, 24, 38].map((n) => n * d.labelSide!)
      : [10, -14, 24]) {
      const x = (d.a[0] + d.b[0]) / 2 - (dy / len) * offset * scale,
        y = (d.a[1] + d.b[1]) / 2 + (dx / len) * offset * scale;
      const rad = (angle * Math.PI) / 180,
        w = Math.abs(Math.cos(rad)) * width + Math.abs(Math.sin(rad)) * 12,
        h = Math.abs(Math.sin(rad)) * width + Math.abs(Math.cos(rad)) * 12,
        box = { x: x / scale - w / 2, y: y / scale - h / 2, w, h };
      if (
        boxes.some(
          (b) =>
            box.x < b.x + b.w + 4 &&
            box.x + box.w + 4 > b.x &&
            box.y < b.y + b.h + 4 &&
            box.y + box.h + 4 > b.y,
        )
      )
        continue;
      boxes.push(box);
      result.push({ d, x, y, angle, text });
      break;
    }
  }
  return result;
}
