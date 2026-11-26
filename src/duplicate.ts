import { uid, type Sheet } from "./model";
/** Preserve editable history while giving every entity in the copy a fresh identity. */
export function duplicateSheet(source: Sheet): Sheet {
  const ids = new Map<string, string>();
  const collect = (v: unknown) => {
    if (Array.isArray(v)) {
      v.forEach(collect);
      return;
    }
    if (v && typeof v === "object")
      for (const [key, value] of Object.entries(v)) {
        if (key === "topology" || key === "labels") continue;
        if ((key === "id" || key === "hingeId") && typeof value === "string")
          ids.set(value, uid());
        if (key === "baseEdgeIds" || key === "baseVertexIds")
          for (const id of (value as string[][]).flat()) ids.set(id, uid());
        collect(value);
      }
  };
  collect(source);
  const aliases = [...ids.keys()].sort((a, b) => b.length - a.length);
  const remap = (v: unknown): unknown => {
    if (typeof v === "string") {
      let text = v.replace(
        /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
        (id) => {
          if (!ids.has(id)) ids.set(id, uid());
          return ids.get(id)!;
        },
      );
      for (const id of aliases)
        if (
          text === id ||
          text.startsWith(id + ":") ||
          text.includes("|" + id + ":") ||
          text.includes(":" + id + ":")
        )
          text = text.split(id).join(ids.get(id)!);
      return text;
    }
    if (Array.isArray(v)) return v.map(remap);
    if (v && typeof v === "object")
      return Object.fromEntries(
        Object.entries(v).map(([k, value]) => [
          remap(k) as string,
          remap(value),
        ]),
      );
    return v;
  };
  const out = remap(source) as Sheet;
  out.id = ids.get(source.id) || uid();
  out.name = source.name + " 副本";
  if (out.cad?.localDimensions)
    out.cad.localDimensions = out.cad.localDimensions.map((d) => ({
      ...d,
      frozen: true,
    }));
  return out;
}
