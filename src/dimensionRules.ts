import type { Sheet, Project, V2 } from "./model";
import type { DimensionBinding, Feature } from "./cadTypes";
import type { TopoEdge } from "./cadTypes";

export function materialEdge(s: Sheet, id: string): TopoEdge | undefined {
  const crease = s.creases.find((c) => c.id === id);
  if (crease) return { ...crease, ring: -1, index: 0 };
  const list = s.topology?.edges.filter((e) => e.id === id) || [];
  if (list.length < 2) return list[0];
  const first = list[0],
    dx = first.b[0] - first.a[0],
    dy = first.b[1] - first.a[1],
    len = Math.hypot(dx, dy),
    t = (p: V2) => ((p[0] - first.a[0]) * dx + (p[1] - first.a[1]) * dy) / len;
  if (
    list.some((e) =>
      [e.a, e.b].some(
        (p) =>
          Math.abs(dx * (p[1] - first.a[1]) - dy * (p[0] - first.a[0])) / len >
          1e-5,
      ),
    )
  )
    throw Error("边已弯折或分裂，请重新选择独立直边");
  const spans = list
    .map((e) => [Math.min(t(e.a), t(e.b)), Math.max(t(e.a), t(e.b))])
    .sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < spans.length; i++)
    if (spans[i][0] > spans[i - 1][1] + 1e-5)
      throw Error("边已断开，请重新选择");
  const ps = list.flatMap((e) => [e.a, e.b]).sort((a, b) => t(a) - t(b));
  return { ...first, a: ps[0], b: ps.at(-1)! };
}

/** The two complete generated sides share the extrusion's one length degree of freedom. */
export function extrusionSide(s: Sheet, edgeId?: string) {
  if (!edgeId) return undefined;
  return s.cad?.features.find(
    (f): f is Extract<Feature, { kind: "extrude" }> =>
      f.kind === "extrude" &&
      (edgeId === f.id + ":side0" || edgeId === f.id + ":side1"),
  );
}
export function canonicalBinding(
  s: Sheet,
  b: DimensionBinding,
): DimensionBinding {
  const f = extrusionSide(s, b.edgeId);
  return f && f.kind === "extrude" && !f.independentSides
    ? { ...b, extrusionId: f.id, preservedLengths: undefined }
    : { ...b };
}
/** Explicit mode change, staged in the same command as the dimension edit. */
export function setExtrusionSideLink(
  project: Project,
  sheetId: string,
  featureId: string,
  linked: boolean,
  selectedEdge: string,
) {
  const s = project.sheets.find((s) => s.id === sheetId);
  const f = s?.cad?.features.find((f) => f.id === featureId);
  if (!s || !f || f.kind !== "extrude") throw Error("拉伸特征已不存在");
  if (linked === !f.independentSides) return;
  const sideIds = [f.id + ":side0", f.id + ":side1"];
  if (!sideIds.includes(selectedEdge)) throw Error("请选择完整的拉伸侧边");
  const drivers = (project.parameters || []).filter(
    (p) =>
      p.binding?.sheetId === s.id &&
      (p.binding.extrusionId === f.id ||
        sideIds.includes(p.binding.edgeId || "")),
  );
  if (drivers.length > 1)
    throw Error("两侧有多个驱动尺寸，请先解除多余尺寸绑定，再切换两侧联动");
  const edge = materialEdge(s, selectedEdge);
  if (!edge) throw Error("拉伸侧边已切断，请重新选择完整侧边");
  f.independentSides = !linked;
  for (const p of drivers) {
    const target = linked ? selectedEdge : p.binding!.edgeId || selectedEdge;
    p.binding = {
      sheetId,
      edgeId: target,
      mode: "local",
      stage: s.cad!.features.at(-1)?.id || "base",
      ...(linked
        ? { extrusionId: f.id }
        : { preservedLengths: otherEdgeLengths(s, target) }),
    };
  }
  // Rebinding must not leave an obsolete frozen edit at an earlier stage.
  s.cad!.localDimensions = s.cad!.localDimensions?.filter(
    (d) => !sideIds.includes(d.edgeId),
  );
  if (linked) {
    f.length =
      drivers[0]?.value ??
      Math.hypot(edge.b[0] - edge.a[0], edge.b[1] - edge.a[1]);
  }
}
/** Upgrade old independently resized side edits into a shared feature length. */
export function normalizeSharedLengths(p: Project) {
  for (const s of p.sheets) {
    const lengths = new Map<string, number>();
    for (const d of s.cad?.localDimensions || []) {
      const f = extrusionSide(s, d.edgeId);
      if (!f || f.kind !== "extrude" || f.independentSides) continue;
      if (lengths.has(f.id) && Math.abs(lengths.get(f.id)! - d.length) > 0.001)
        throw Error(
          "旧工程的拉伸两侧存在冲突尺寸，请在旧版解除重复绑定后再打开",
        );
      lengths.set(f.id, d.length);
    }
    for (const f of s.cad?.features || [])
      if (f.kind === "extrude" && lengths.has(f.id))
        f.length = lengths.get(f.id)!;
    if (s.cad)
      s.cad.localDimensions = s.cad.localDimensions?.filter((d) => {
        const f = extrusionSide(s, d.edgeId);
        return !f || (f.kind === "extrude" && f.independentSides);
      });
    for (const parameter of p.parameters || [])
      if (parameter.binding?.sheetId === s.id)
        parameter.binding = canonicalBinding(s, parameter.binding);
  }
}
/** A read-only snapshot, not hundreds of extra visible driving parameters. */
export function otherEdgeLengths(
  s: Sheet,
  targetId: string,
): Record<string, number> {
  if (s.outlinePath?.some((n) => n.in || n.out))
    throw Error("相邻曲线暂不支持保持弧长，请使用图形宽高或曲线参数编辑");
  const result: Record<string, number> = {};
  for (const id of new Set([
    ...(s.topology?.edges.map((e) => e.id) || []),
    ...s.creases.map((c) => c.id),
  ])) {
    const e = materialEdge(s, id);
    if (!e) continue;
    if (e.id === targetId || e.curved) continue;
    const len = Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]);
    if (result[e.id] !== undefined && Math.abs(result[e.id] - len) > 0.001)
      throw Error("目标包含已分裂的边，请先选择独立直边");
    result[e.id] = len;
  }
  return result;
}
