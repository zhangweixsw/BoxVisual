import type { Project, Sheet, Selection, V2, EdgeRef } from "./model";
import { vertices, edgeList } from "./editor";
import { faceEntities } from "./cad";
import { sheetCreaseSegments } from "./geometry";
export type GroupKind = "point" | "boundary" | "crease" | "cut" | "face";
export interface GroupMember {
  sheetId: string;
  kind: GroupKind;
  id: string;
}
export interface SelectionGroup {
  id: string;
  name: string;
  members: GroupMember[];
}
export const groupLabels: Record<GroupKind, string> = {
  point: "点",
  boundary: "轮廓边",
  crease: "折线",
  cut: "内部切线",
  face: "面",
};
export const memberKey = (m: GroupMember) =>
  JSON.stringify([m.sheetId, m.kind, m.id]);
export const uniqueMembers = (members: GroupMember[]) => [
  ...new Map(members.map((m) => [memberKey(m), m])).values(),
];
const faceCache = new WeakMap<
  Sheet,
  { signature: string; faces: ReturnType<typeof faceEntities> }
>();
function groupFaces(s: Sheet) {
  const signature = JSON.stringify([
    s.id,
    s.polygon,
    s.cuts,
    s.creases.map((c) => [c.id, c.a, c.b]),
    s.imported?.finite,
  ]);
  const cached = faceCache.get(s);
  if (cached?.signature === signature) return cached.faces;
  const faces = faceEntities(s);
  faceCache.set(s, { signature, faces });
  return faces;
}
export function groupGeometry(
  p: Project,
  m: GroupMember,
): { sheet: Sheet; points: V2[]; segments: [V2, V2][]; face?: V2[][] } | null {
  try {
    const s = p.sheets.find((s) => s.id === m.sheetId);
    if (!s) return null;
    if (m.kind === "point") {
      const v = vertices(s).find((v) => v.ref.id === m.id);
      return v ? { sheet: s, points: [v.point], segments: [] } : null;
    }
    if (m.kind === "boundary") {
      const edges = edgeList(s).filter(
        (e) => e.ref.kind === "boundary" && e.ref.id === m.id,
      );
      return edges.length
        ? { sheet: s, points: [], segments: edges.map((e) => [e.a, e.b]) }
        : null;
    }
    if (m.kind === "crease") {
      const c = s.creases.find((c) => c.id === m.id);
      return c
        ? { sheet: s, points: [], segments: sheetCreaseSegments(s, c) }
        : null;
    }
    if (m.kind === "cut") {
      const c = s.cuts?.find((c) => c.id === m.id);
      return c ? { sheet: s, points: [], segments: [[c.a, c.b]] } : null;
    }
    const f = groupFaces(s).find((f) => f.id === m.id);
    return f
      ? {
          sheet: s,
          points: [],
          segments: f.polygon.flatMap((r) =>
            r.map((a, i) => [a, r[(i + 1) % r.length]] as [V2, V2]),
          ),
          face: f.polygon,
        }
      : null;
  } catch {
    return null;
  }
}
export function selectionMembers(
  p: Project,
  sheetId: string,
  selection: Selection,
): GroupMember[] {
  const s = p.sheets.find((s) => s.id === sheetId);
  if (!s) return [];
  const result: GroupMember[] = [];
  const add = (kind: GroupKind, id?: string) => {
    if (id) result.push({ sheetId, kind, id });
  };
  if (selection.mode === "point")
    selection.points.forEach((r) =>
      add(
        "point",
        r.id ||
          vertices(s).find(
            (v) => v.ref.ring === r.ring && v.ref.index === r.index,
          )?.ref.id,
      ),
    );
  if (selection.mode === "edge")
    selection.edges.forEach((r) =>
      add(
        r.kind === "crease" ? "crease" : "boundary",
        r.id ||
          edgeList(s).find(
            (e) =>
              e.ref.kind === "boundary" &&
              r.kind === "boundary" &&
              e.ref.ring === r.ring &&
              e.ref.index === r.index,
          )?.ref.id,
      ),
    );
  if (selection.mode === "face" && selection.face !== null)
    add("face", selection.faceId || faceEntities(s)[selection.face]?.id);
  return uniqueMembers(result);
}
export function selectionForMember(
  p: Project,
  m: GroupMember,
): Selection | null {
  const g = groupGeometry(p, m);
  if (!g || m.kind === "cut") return null;
  const base: Selection = {
    mode: "edge",
    objects: [m.sheetId],
    points: [],
    edges: [],
    face: null,
  };
  if (m.kind === "point") {
    base.mode = "point";
    base.points = vertices(g.sheet)
      .filter((v) => v.ref.id === m.id)
      .map((v) => v.ref);
  } else if (m.kind === "face") {
    base.mode = "face";
    base.face = faceEntities(g.sheet).findIndex((f) => f.id === m.id);
    base.faceId = m.id;
  } else
    base.edges = edgeList(g.sheet)
      .filter((e) => e.ref.kind === m.kind && e.ref.id === m.id)
      .map((e) => e.ref);
  return base;
}
export function validateGroups(value: unknown) {
  if (value === undefined) return;
  const gs = value as SelectionGroup[];
  if (!Array.isArray(gs) || gs.length > 500) throw Error("群组数据无效");
  const ids = new Set<string>();
  for (const g of gs) {
    if (
      !g ||
      typeof g.id !== "string" ||
      !g.id ||
      g.id.length > 200 ||
      ids.has(g.id) ||
      typeof g.name !== "string" ||
      !g.name.trim() ||
      g.name.length > 200 ||
      !Array.isArray(g.members) ||
      g.members.length > 20000
    )
      throw Error("群组数据无效");
    ids.add(g.id);
    for (const m of g.members)
      if (
        !m ||
        !Object.hasOwn(groupLabels, m.kind) ||
        typeof m.sheetId !== "string" ||
        typeof m.id !== "string" ||
        !m.id ||
        m.id.length > 2048
      )
        throw Error("群组成员引用无效");
  }
}

export function selectionForMembers(
  p: Project,
  members: GroupMember[],
): Selection | null {
  const valid = uniqueMembers(members).filter((m) => !!groupGeometry(p, m));
  if (!valid.length || new Set(valid.map((m) => m.sheetId)).size !== 1)
    return null;
  const kinds = new Set(valid.map((m) => m.kind));
  if (kinds.has("cut")) return null;
  if (kinds.has("face") && (valid.length !== 1 || kinds.size !== 1))
    return null;
  if (kinds.has("point") && kinds.size !== 1) return null;
  const selections = valid.map((m) => selectionForMember(p, m)!);
  const result = selections[0];
  result.points = selections.flatMap((s) => s.points);
  result.edges = selections.flatMap((s) => s.edges);
  return result;
}
