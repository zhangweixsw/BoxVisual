import { bounds, type Project, type Sheet, type V2 } from "./model";
export const netOrigin = (s: Sheet): V2 =>
  s.netPosition || [s.position[0], s.position[2]];
export const toNet = (s: Sheet, p: V2): V2 => [
  p[0] + netOrigin(s)[0],
  p[1] + netOrigin(s)[1],
];
export const fromNet = (s: Sheet, p: V2): V2 => [
  p[0] - netOrigin(s)[0],
  p[1] - netOrigin(s)[1],
];
export function netBounds(sheets: Sheet[]) {
  return bounds([
    sheets.length
      ? sheets.flatMap((s) => s.polygon[0].map((v) => toNet(s, v)))
      : [
          [0, 0],
          [1, 1],
        ],
  ]);
}
/** Initial placement separates overlapping assembly parts once, then remains persistent. */
export function initNetLayout(p: Project) {
  const occupied: { x: number; y: number; w: number; h: number }[] = [];
  for (const s of p.sheets) {
    const b = bounds(s.polygon);
    let origin = netOrigin(s);
    if (!s.netPosition) {
      const overlap = occupied.some(
        (o) =>
          origin[0] + b.x < o.x + o.w + 12 &&
          origin[0] + b.x + b.w > o.x - 12 &&
          origin[1] + b.y < o.y + o.h + 12 &&
          origin[1] + b.y + b.h > o.y - 12,
      );
      if (overlap)
        origin = [
          Math.max(...occupied.map((o) => o.x + o.w)) + 40 - b.x,
          occupied[0].y - b.y,
        ];
      s.netPosition = [...origin];
    }
    occupied.push({ ...b, x: b.x + origin[0], y: b.y + origin[1] });
  }
}
export function syncNetMovement(before: Project, next: Project) {
  for (const s of next.sheets) {
    const old = before.sheets.find((v) => v.id === s.id);
    if (!old) continue;
    const a = netOrigin(old),
      b = netOrigin(s);
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-9)
      s.netPosition = [
        a[0] + s.position[0] - old.position[0],
        a[1] + s.position[2] - old.position[2],
      ];
  }
}
