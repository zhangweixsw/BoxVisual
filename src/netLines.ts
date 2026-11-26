import type { Sheet } from "./model";
import { initCad, replaySheet } from "./cad";
export interface NetLineRef {
  sheetId: string;
  kind: "crease" | "cut";
  id: string;
}
export function deleteSheetLines(input: Sheet, refs: NetLineRef[]): Sheet {
  const out = structuredClone(input);
  initCad(out);
  const selected = refs.filter((r) => r.sheetId === out.id),
    creases = new Set(
      selected.filter((r) => r.kind === "crease").map((r) => r.id),
    ),
    cuts = new Set(selected.filter((r) => r.kind === "cut").map((r) => r.id));
  if (out.folding?.lockedCreases.some((id) => creases.has(id)))
    throw Error("所选折痕已锁定，请先解除锁定");
  const previous = out.cad!.deletedLines || { creases: [], cuts: [] };
  out.cad!.deletedLines = {
    creases: [...new Set([...previous.creases, ...creases])],
    cuts: [...new Set([...previous.cuts, ...cuts])],
  };
  return replaySheet(out);
}
