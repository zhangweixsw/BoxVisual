import type { Sheet, Project } from "./model";
import type { ExpressionNode } from "./cadTypes";
/** Validate persisted feature inputs before replay; never trust serialized evaluated topology. */
export function validateCadData(p: Project): void {
  const preserved = (v: unknown) =>
    v === undefined ||
    (!!v &&
      typeof v === "object" &&
      !Array.isArray(v) &&
      Object.keys(v).length <= 10000 &&
      Object.entries(v).every(
        ([key, n]) =>
          key.length > 0 &&
          key.length < 2048 &&
          typeof n === "number" &&
          Number.isFinite(n) &&
          n > 1e-8 &&
          n < 1e7,
      ));
  const finite = (n: unknown): n is number =>
    typeof n === "number" && Number.isFinite(n) && Math.abs(n) < 1e7;
  const id = (s: unknown): s is string =>
    typeof s === "string" && s.length > 0 && s.length < 2048;
  const point = (v: unknown): boolean =>
    Array.isArray(v) && v.length === 2 && v.every(finite);
  const polygon = (poly: unknown): boolean =>
    Array.isArray(poly) &&
    poly.length > 0 &&
    poly.length <= 512 &&
    poly.every(
      (r) =>
        Array.isArray(r) &&
        r.length >= 3 &&
        r.length <= 10000 &&
        r.every(point),
    );
  const nodes = (v: unknown): boolean =>
    Array.isArray(v) &&
    v.length >= 3 &&
    v.length <= 512 &&
    v.every(
      (n) =>
        n &&
        point(n.point) &&
        (n.in === undefined || point(n.in)) &&
        (n.out === undefined || point(n.out)),
    );
  const anchor = (a: any) =>
    a &&
    point(a.uv) &&
    (a.edgeId === undefined || (id(a.edgeId) && finite(a.t)));
  const crease = (c: any) =>
    c &&
    id(c.id) &&
    point(c.a) &&
    point(c.b) &&
    finite(c.angle) &&
    c.angle >= 0 &&
    c.angle <= 180 &&
    ["mountain", "valley"].includes(c.direction) &&
    [-1, 1].includes(c.side);
  const bad = (s: Sheet): never => {
    throw Error(s.name + " 的建模历史数据无效");
  };
  for (const s of p.sheets) {
    if (!s.cad) continue;
    const c = s.cad;
    if (
      c.deletedLines &&
      (!Array.isArray(c.deletedLines.creases) ||
        !Array.isArray(c.deletedLines.cuts) ||
        c.deletedLines.creases.length > 5000 ||
        c.deletedLines.cuts.length > 5000 ||
        ![...c.deletedLines.creases, ...c.deletedLines.cuts].every(id))
    )
      bad(s);
    if (
      (c.preserveAngles !== undefined &&
        typeof c.preserveAngles !== "boolean") ||
      (c.localDimensions !== undefined &&
        (!Array.isArray(c.localDimensions) ||
          c.localDimensions.length > 1000 ||
          c.localDimensions.some(
            (d) =>
              !id(d.parameterId) ||
              !id(d.edgeId) ||
              !id(d.stage) ||
              !finite(d.length) ||
              d.length < 0.1 ||
              !preserved(d.preservedLengths),
          ))) ||
      !c.base ||
      !polygon(c.base.polygon) ||
      !point(c.base.anchor) ||
      !Array.isArray(c.base.creases) ||
      !c.base.creases.every(crease) ||
      (c.base.outlinePath && !nodes(c.base.outlinePath)) ||
      !point(c.fixed) ||
      !Number.isInteger(c.fixedVertex) ||
      c.fixedVertex < 0 ||
      c.fixedVertex >=
        (c.base.outlinePath?.length || c.base.polygon[0].length) ||
      !Array.isArray(c.features) ||
      c.features.length > 2000
    )
      bad(s);
    const rings = c.base.polygon.map((r, i) =>
      i === 0 && c.base.outlinePath ? c.base.outlinePath : r,
    );
    for (const rows of [c.baseEdgeIds, c.baseVertexIds]) {
      if (
        !Array.isArray(rows) ||
        rows.length !== rings.length ||
        rows.some(
          (r, i) =>
            !Array.isArray(r) || r.length !== rings[i].length || !r.every(id),
        )
      )
        bad(s);
      const flat = rows.flat();
      if (new Set(flat).size !== flat.length) bad(s);
    }
    const holeSources = new Set<string>();
    const seen = new Set<string>();
    for (const f of c.features) {
      if (!f || !id(f.id) || seen.has(f.id)) bad(s);
      seen.add(f.id);
      if (f.kind === "holeBatch") {
        const profile = (h: any) =>
          h &&
          ["rectangle", "circle", "ellipse", "rounded", "pen"].includes(
            h.kind,
          ) &&
          [h.width, h.height, h.radius].every(finite) &&
          h.width >= 0.1 &&
          h.height >= 0.1 &&
          h.radius >= 0 &&
          (h.kind !== "pen" || nodes(h.nodes));
        if (
          !id(f.faceId) ||
          !Array.isArray(f.holes) ||
          f.holes.length > 500 ||
          !Array.isArray(f.patterns) ||
          f.patterns.length > 200
        )
          bad(s);
        const hids = new Set<string>();
        for (const h of f.holes) {
          if (
            !h ||
            !id(h.id) ||
            hids.has(h.id) ||
            !point(h.uv) ||
            !profile(h.profile) ||
            !finite(h.rotation) ||
            typeof h.enabled !== "boolean" ||
            (h.independent !== undefined &&
              typeof h.independent !== "boolean") ||
            (h.offset !== undefined && !point(h.offset))
          )
            bad(s);
          if (holeSources.has(h.id)) bad(s);
          holeSources.add(h.id);
          hids.add(h.id);
        }
        const members = new Set<string>(),
          pids = new Set<string>();
        for (const p of f.patterns) {
          if (
            !p ||
            !id(p.id) ||
            pids.has(p.id) ||
            !hids.has(p.sourceId) ||
            !["horizontal", "vertical", "grid"].includes(p.kind) ||
            !["gap", "center"].includes(p.spacing) ||
            ![p.count, p.rows, p.columns].every(
              (n) => Number.isInteger(n) && n >= 1 && n <= 200,
            ) ||
            ![p.gapX, p.gapY].every((n) => finite(n) && n > 0) ||
            !Array.isArray(p.members) ||
            p.members[0] !== p.sourceId ||
            p.members.length >
              (p.kind === "grid" ? p.rows * p.columns : p.count) ||
            p.members.length > 200
          )
            bad(s);
          if (
            p.slots &&
            (!Array.isArray(p.slots) ||
              p.slots.length !== p.members.length ||
              new Set(p.slots).size !== p.slots.length ||
              p.slots[0] !== 0 ||
              p.slots.some(
                (n) =>
                  !Number.isInteger(n) ||
                  n < 0 ||
                  n >= (p.kind === "grid" ? p.rows * p.columns : p.count),
              ))
          )
            bad(s);
          pids.add(p.id);
          for (const member of p.members) {
            if (!hids.has(member) || members.has(member)) bad(s);
            members.add(member);
          }
        }
      } else if (f.kind === "hole") {
        if (holeSources.has(f.id)) bad(s);
        holeSources.add(f.id);
        const h = f.profile;
        if (
          !id(f.faceId) ||
          !point(f.uv) ||
          !h ||
          !["rectangle", "circle", "ellipse", "rounded", "pen"].includes(
            h.kind,
          ) ||
          ![h.width, h.height, h.radius].every(finite) ||
          h.width < 0.1 ||
          h.height < 0.1 ||
          h.radius < 0 ||
          (h.kind === "pen" && !nodes(h.nodes))
        )
          bad(s);
      } else if (f.kind === "extrude") {
        if (
          (f.independentSides !== undefined &&
            typeof f.independentSides !== "boolean") ||
          !id(f.edgeId) ||
          !id(f.hingeId) ||
          !finite(f.length) ||
          f.length < 0.1 ||
          !finite(f.angle) ||
          Math.abs(f.angle) > 180 ||
          !point(f.direction) ||
          Math.abs(Math.hypot(...f.direction) - 1) > 1e-5
        )
          bad(s);
      } else if (f.kind === "crease") {
        if (!anchor(f.a) || !anchor(f.b) || !crease(f.crease)) bad(s);
      } else if (f.kind === "cut") {
        if (
          !Array.isArray(f.points) ||
          f.points.length < 2 ||
          f.points.length > 1000 ||
          !f.points.every(anchor) ||
          !Number.isInteger(f.part) ||
          f.part < 0 ||
          f.part > 1000
        )
          bad(s);
      } else if (f.kind === "edit") {
        if (
          f.creaseEdits &&
          (!Array.isArray(f.creaseEdits) ||
            f.creaseEdits.some((c) => !id(c.id) || !point(c.a) || !point(c.b)))
        )
          bad(s);
        if (
          (f.handles &&
            (!Array.isArray(f.handles) ||
              f.handles.some(
                (h) =>
                  !id(h.id) ||
                  (h.in !== undefined && h.in !== null && !point(h.in)) ||
                  (h.out !== undefined && h.out !== null && !point(h.out)),
              ))) ||
          !Array.isArray(f.moves) ||
          f.moves.length > 10000 ||
          f.moves.some((m) => !id(m.id) || !point(m.delta)) ||
          !Array.isArray(f.creases) ||
          !f.creases.every(crease)
        )
          bad(s);
      } else bad(s);
    }
    if (
      c.localDimensions?.some(
        (d) =>
          (d.stage !== "base" && !seen.has(d.stage)) ||
          (d.frozen !== undefined && typeof d.frozen !== "boolean"),
      )
    )
      bad(s);
    delete s.topology;
  }
  if (p.parameters !== undefined) {
    if (!Array.isArray(p.parameters) || p.parameters.length > 1000)
      throw Error("工程参数过多或无效");
    const ids = new Set<string>();
    const ast = (a: ExpressionNode, depth = 0): boolean => {
      if (!a || depth > 64) return false;
      if (a.kind === "number")
        return finite(a.value) && ["mm", "scalar"].includes(a.unit);
      if (a.kind === "ref") return id(a.id);
      if (a.kind === "unary")
        return ["+", "-"].includes(a.op) && ast(a.value, depth + 1);
      if (a.kind === "binary")
        return (
          ["+", "-", "*", "/"].includes(a.op) &&
          ast(a.left, depth + 1) &&
          ast(a.right, depth + 1)
        );
      return false;
    };
    for (const v of p.parameters) {
      if (
        !v ||
        !id(v.id) ||
        ids.has(v.id) ||
        typeof v.name !== "string" ||
        v.name.length > 100 ||
        typeof v.expression !== "string" ||
        v.expression.length > 1000 ||
        !finite(v.value) ||
        !["mm", "scalar"].includes(v.unit) ||
        (v.ast && !ast(v.ast))
      )
        throw Error("尺寸参数数据无效");
      ids.add(v.id);
      const b = v.binding;
      if (
        b &&
        (!id(b.sheetId) ||
          !p.sheets.some((s) => s.id === b.sheetId) ||
          (b.mode !== undefined && !["local", "shape"].includes(b.mode)) ||
          (b.holeId !== undefined && (!id(b.holeId) || !b.featureId)) ||
          (b.edgeId !== undefined && !id(b.edgeId)) ||
          (b.extrusionId !== undefined &&
            (!id(b.extrusionId) ||
              !p.sheets
                .find((s) => s.id === b.sheetId)
                ?.cad?.features.some(
                  (f) =>
                    f.id === b.extrusionId &&
                    f.kind === "extrude" &&
                    !f.independentSides,
                ))) ||
          !preserved(b.preservedLengths) ||
          (b.featureId !== undefined && !id(b.featureId)) ||
          (b.property !== undefined &&
            !["width", "height", "radius"].includes(b.property)) ||
          (!b.edgeId && !b.extrusionId && !(b.featureId && b.property)) ||
          (b.stage !== undefined && !id(b.stage)))
      )
        throw Error("尺寸引用已失效，请重新指定目标");
    }
  }
  if (p.view.netCameras) {
    for (const c of Object.values(p.view.netCameras))
      if (
        !c ||
        !point(c.center) ||
        !finite(c.scale) ||
        c.scale <= 0 ||
        typeof c.manual !== "boolean"
      )
        throw Error("二维视点数据无效");
  }
}
