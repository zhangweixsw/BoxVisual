import type {
  HoleBatchFeature,
  HoleItem,
  HolePattern,
  HoleDraft,
  Feature,
} from "./cadTypes";
import { bounds, uid, type V2, type Sheet, type Project } from "./model";
import { faceById, holeShape, validateHole, replaySheet } from "./cad";
import { nearestEdge, area } from "./geometry";
import pc from "polygon-clipping";

export function batchBefore(s: Sheet, id?: string): Sheet {
  const cad = structuredClone(s.cad!);
  if (id) {
    const i = cad.features.findIndex((f) => f.id === id);
    if (i < 0) throw Error("孔组步骤已失效");
    cad.features = cad.features.slice(0, i);
    cad.localDimensions = cad.localDimensions?.filter(
      (d) => d.stage === "base" || cad.features.some((f) => f.id === d.stage),
    );
  }
  return replaySheet({ ...structuredClone(s), cad });
}
export function asBatch(f: Feature): HoleBatchFeature {
  if (f.kind === "holeBatch") return structuredClone(f);
  if (f.kind !== "hole") throw Error("不是孔组");
  return {
    id: f.id,
    kind: "holeBatch",
    faceId: f.faceId,
    patterns: [],
    holes: [
      {
        id: f.id,
        uv: [...f.uv],
        profile: structuredClone(f.profile),
        rotation: 0,
        enabled: true,
      },
    ],
  };
}
export function newBatch(faceId: string): HoleBatchFeature {
  return { id: uid(), kind: "holeBatch", faceId, holes: [], patterns: [] };
}
export function itemFromDraft(s: Sheet, d: HoleDraft): HoleItem {
  const b = bounds(faceById(s, d.faceId).polygon);
  return {
    id: uid(),
    uv: [(d.center[0] - b.x) / b.w, (d.center[1] - b.y) / b.h],
    profile: structuredClone(d.profile),
    rotation: 0,
    enabled: true,
  };
}
export function itemShape(
  profile: HoleItem["profile"],
  center: V2,
  rotation = 0,
): Sheet {
  const s = holeShape(profile, center),
    r = (rotation * Math.PI) / 180;
  const turn = (p: V2): V2 => [
    center[0] +
      (p[0] - center[0]) * Math.cos(r) -
      (p[1] - center[1]) * Math.sin(r),
    center[1] +
      (p[0] - center[0]) * Math.sin(r) +
      (p[1] - center[1]) * Math.cos(r),
  ];
  s.polygon = s.polygon.map((r) => r.map(turn));
  if (s.outlinePath)
    s.outlinePath = s.outlinePath.map((n) => ({
      point: turn(n.point),
      ...(n.in ? { in: turn(n.in) } : {}),
      ...(n.out ? { out: turn(n.out) } : {}),
    }));
  return s;
}
export interface ResolvedHole {
  error?: string;
  item: HoleItem;
  center: V2;
  profile: HoleItem["profile"];
  rotation: number;
  shape: Sheet;
  number: number;
}
export function resolveBatch(
  s: Sheet,
  batch: HoleBatchFeature,
  preview = false,
): ResolvedHole[] {
  const b = bounds(faceById(s, batch.faceId).polygon);
  const errors = new Map<string, string>();
  const disabled = new Set(
    batch.holes.filter((h) => !h.enabled).map((h) => h.id),
  );
  const shape = (
    profile: HoleItem["profile"],
    center: V2,
    rotation: number,
    id: string,
  ): Sheet => {
    try {
      return itemShape(profile, center, rotation);
    } catch (error) {
      if (!preview && !disabled.has(id)) throw error;
      errors.set(id, error instanceof Error ? error.message : String(error));
      // An invalid draft gets a red bounding rectangle for selection only.
      // It can never enter a Boolean cut: batchErrors blocks submission first.
      return itemShape(
        {
          kind: "rectangle",
          width: Math.max(
            1,
            Math.min(
              100000,
              Number.isFinite(profile.width) ? Math.abs(profile.width) : 10,
            ),
          ),
          height: Math.max(
            1,
            Math.min(
              100000,
              Number.isFinite(profile.height) ? Math.abs(profile.height) : 10,
            ),
          ),
          radius: 0,
        },
        center,
        Number.isFinite(rotation) ? rotation : 0,
      );
    }
  };
  const result = batch.holes.map((item, i) => {
    const pat = batch.patterns.find((p) => p.members.includes(item.id)),
      source = pat && batch.holes.find((h) => h.id === pat.sourceId),
      inherit = source && source.id !== item.id && !item.independent;
    const profile = structuredClone(inherit ? source.profile : item.profile),
      rotation = inherit ? source.rotation : item.rotation;
    const center: V2 = [b.x + item.uv[0] * b.w, b.y + item.uv[1] * b.h];
    return {
      item,
      profile,
      rotation,
      center,
      shape: shape(profile, center, rotation, item.id),
      number: i + 1,
    };
  });
  for (const p of batch.patterns) {
    const members = p.members.map((id) =>
      result.find((h) => h.item.id === id)!,
    );
    if (members.some((h) => !h) || members[0]?.item.id !== p.sourceId)
      throw Error("孔排列引用失效");
    const source = members[0],
      base = [...source.center] as V2;
    const box = (h: ResolvedHole) =>
        bounds(shape(h.profile, [0, 0], h.rotation, h.item.id).polygon),
      sb = box(source);
    for (let i = 0; i < members.length; i++) {
      const h = members[i],
        bb = box(h),
        slot = p.slots?.[i] ?? i;
      let c = [...base] as V2;
      if (p.kind === "grid") {
        const dx = p.spacing === "center" ? p.gapX : sb.w + p.gapX,
          dy = p.spacing === "center" ? p.gapY : sb.h + p.gapY;
        c = [
          base[0] + (slot % p.columns) * dx,
          base[1] + Math.floor(slot / p.columns) * dy,
        ];
      } else if (i) {
        const axis = p.kind === "horizontal" ? 0 : 1,
          prev = members[i - 1],
          pb = box(prev),
          gap = axis === 0 ? p.gapX : p.gapY;
        c = [...base];
        c[axis] =
          prev.center[axis] -
          (prev.item.offset?.[axis] || 0) +
          (p.spacing === "center"
            ? gap
            : axis === 0
              ? pb.x + pb.w - bb.x + gap
              : pb.y + pb.h - bb.y + gap) +
          Math.max(0, slot - (p.slots?.[i - 1] ?? i - 1) - 1) *
            (p.spacing === "center" ? gap : (axis === 0 ? sb.w : sb.h) + gap);
      }
      const off = h.item.offset || [0, 0];
      h.center = [c[0] + off[0], c[1] + off[1]];
      h.shape = shape(h.profile, h.center, h.rotation, h.item.id);
    }
  }
  return result.map((h) => ({ ...h, error: errors.get(h.item.id) }));
}
export function batchErrors(
  s: Sheet,
  batch: HoleBatchFeature,
): Record<string, string> {
  const errors: Record<string, string> = {};
  let holes: ResolvedHole[];
  try {
    holes = resolveBatch(s, batch, true);
  } catch (e) {
    return { _batch: String(e) };
  }
  for (const h of holes.filter((h) => h.item.enabled)) {
    if (h.error) {
      errors[h.item.id] = h.error;
      continue;
    }
    try {
      validateHole(s, batch.faceId, h.shape);
    } catch (e) {
      errors[h.item.id] = String(e);
    }
  }
  const active = holes.filter((h) => h.item.enabled && !errors[h.item.id]);
  for (let i = 0; i < active.length; i++)
    for (let j = i + 1; j < active.length; j++) {
      const a = active[i],
        b = active[j];
      let collide = false;
      try {
        collide = pc
          .intersection(a.shape.polygon, b.shape.polygon)
          .some((p) => Math.abs(area(p[0] as V2[])) > 1e-8);
      } catch {
        errors[a.item.id] = "轮廓无法进行相交检查，请修正节点";
        errors[b.item.id] = "轮廓无法进行相交检查，请修正节点";
        continue;
      }
      if (!collide)
        collide =
          a.shape.polygon[0].some(
            (v) => nearestEdge(v, b.shape.polygon[0]).distance < 0.001,
          ) ||
          b.shape.polygon[0].some(
            (v) => nearestEdge(v, a.shape.polygon[0]).distance < 0.001,
          );
      if (collide) {
        errors[a.item.id] = "与孔 " + b.number + " 重叠或接触";
        errors[b.item.id] = "与孔 " + a.number + " 重叠或接触";
      }
    }
  return errors;
}
export function actualGaps(
  holes: ResolvedHole[],
  p: HolePattern,
): { a: string; b: string; axis: 0 | 1; gap: number }[] {
  const out: { a: string; b: string; axis: 0 | 1; gap: number }[] = [];
  for (let i = 1; i < p.members.length; i++) {
    const slot = p.slots?.[i] ?? i,
      pairs: [number, 0 | 1][] = [];
    if (p.kind === "grid") {
      for (const [target, axis] of [
        [slot - 1, 0],
        [slot - p.columns, 1],
      ] as [number, 0 | 1][]) {
        if (target < 0 || (axis === 0 && slot % p.columns === 0)) continue;
        const j = p.members.findIndex((_, j) => (p.slots?.[j] ?? j) === target);
        if (j >= 0) pairs.push([j, axis]);
      }
    } else pairs.push([i - 1, p.kind === "horizontal" ? 0 : 1]);
    for (const [j, axis] of pairs) {
      const a = holes.find((h) => h.item.id === p.members[j])!,
        b = holes.find((h) => h.item.id === p.members[i])!,
        ab = bounds(a.shape.polygon),
        bb = bounds(b.shape.polygon);
      out.push({
        a: a.item.id,
        b: b.item.id,
        axis,
        gap: axis === 0 ? bb.x - ab.x - ab.w : bb.y - ab.y - ab.h,
      });
    }
  }
  return out;
}
export function resizePattern(
  batch: HoleBatchFeature,
  pattern: HolePattern,
  project: Project,
  force = false,
): HoleBatchFeature {
  const out = structuredClone(batch),
    count =
      pattern.kind === "grid" ? pattern.rows * pattern.columns : pattern.count;
  if (!Number.isInteger(count) || count < 1 || count > 200)
    throw Error("每个排列数量须为 1–200");
  if (![pattern.gapX, pattern.gapY].every((v) => Number.isFinite(v) && v > 0))
    throw Error("间距必须大于 0");
  const old = out.patterns.find((p) => p.id === pattern.id),
    entries = (old?.members || [pattern.sourceId]).map((id, i) => ({
      id,
      slot: old?.slots?.[i] ?? i,
    })),
    removed = entries.filter((e) => e.slot >= count).map((e) => e.id);
  const protectedIds = removed.filter((id) => {
    const h = out.holes.find((h) => h.id === id)!;
    return (
      !h.enabled ||
      h.independent ||
      h.offset?.some((v) => Math.abs(v) > 1e-8) ||
      project.parameters?.some(
        (p) =>
          p.binding?.holeId === id ||
          p.binding?.featureId === id ||
          p.binding?.edgeId?.startsWith(id + ":"),
      )
    );
  });
  if (protectedIds.length && !force)
    throw Error(
      "减少排列将移除已调整或被引用的孔：" +
        protectedIds
          .map((id) => "孔 " + (out.holes.findIndex((h) => h.id === id) + 1))
          .join("、") +
        "；请先转为独立孔或解除引用",
    );
  out.holes = out.holes.filter((h) => !removed.includes(h.id));
  const kept = entries.filter((e) => e.slot < count),
    members = kept.map((e) => e.id),
    slots = kept.map((e) => e.slot);
  const source = out.holes.find((h) => h.id === pattern.sourceId);
  if (!source) throw Error("请选择源孔");
  for (
    let slot = old
      ? old.kind === "grid"
        ? old.rows * old.columns
        : old.count
      : 1;
    slot < count;
    slot++
  ) {
    const h = {
      ...structuredClone(source),
      id: uid(),
      independent: false,
      offset: [0, 0] as V2,
    };
    out.holes.push(h);
    members.push(h.id);
    slots.push(slot);
  }
  const next = { ...pattern, members, slots };
  out.patterns = out.patterns.filter((p) => p.id !== pattern.id);
  out.patterns.push(next);
  return out;
}
export function detachHoles(
  s: Sheet,
  batch: HoleBatchFeature,
  ids: string[],
): HoleBatchFeature {
  const out = structuredClone(batch),
    resolved = resolveBatch(s, batch, true),
    b = bounds(faceById(s, batch.faceId).polygon);
  for (const p of [...out.patterns])
    if (ids.includes(p.sourceId)) ids = [...new Set([...ids, ...p.members])];
  for (const id of ids) {
    const h = out.holes.find((h) => h.id === id),
      r = resolved.find((h) => h.item.id === id);
    if (h && r) {
      h.uv = [(r.center[0] - b.x) / b.w, (r.center[1] - b.y) / b.h];
      h.profile = structuredClone(r.profile);
      h.rotation = r.rotation;
      delete h.offset;
      delete h.independent;
    }
  }
  out.patterns = out.patterns
    .map((p) => {
      const kept = p.members
        .map((id, i) => ({ id, slot: p.slots?.[i] ?? i }))
        .filter((e) => !ids.includes(e.id));
      return {
        ...p,
        members: kept.map((e) => e.id),
        slots: kept.map((e) => e.slot),
      };
    })
    .filter((p) => p.members.length > 0 && !ids.includes(p.sourceId));
  return out;
}
/** Copy evaluated profiles, never array membership or source references. */
export function duplicateHoleSelection(
  base: Sheet,
  batch: HoleBatchFeature,
  ids: string[],
) {
  const out = structuredClone(batch),
    copies: string[] = [];
  if (out.holes.length + ids.length > 500) throw Error("单组最多 500 个孔");
  const box = bounds(faceById(base, batch.faceId).polygon);
  for (const r of resolveBatch(base, batch, true).filter((h) =>
    ids.includes(h.item.id),
  )) {
    const h = structuredClone(r.item);
    h.id = uid();
    h.profile = structuredClone(r.profile);
    h.rotation = r.rotation;
    h.uv = [(r.center[0] - box.x) / box.w, (r.center[1] - box.y) / box.h];
    delete h.offset;
    delete h.independent;
    out.holes.push(h);
    copies.push(h.id);
  }
  return { batch: out, ids: copies };
}
