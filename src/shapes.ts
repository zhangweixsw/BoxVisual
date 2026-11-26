import { createSheet, type V2, type PathNode, type Sheet } from "./model";
import { flattenPath } from "./path";
export { flattenPath, pathData } from "./path";
export function pathSheet(nodes: PathNode[], name = "钢笔轮廓"): Sheet {
  if (nodes.length < 3) throw Error("闭合轮廓至少需要三个节点");
  const s = createSheet();
  s.name = name;
  s.outlinePath = structuredClone(nodes);
  s.polygon = [flattenPath(nodes)];
  const x = s.polygon[0].map((p) => p[0]),
    y = s.polygon[0].map((p) => p[1]);
  s.anchor = [
    (Math.min(...x) + Math.max(...x)) / 2,
    (Math.min(...y) + Math.max(...y)) / 2,
  ];
  return s;
}
export function primitiveSheet(
  kind: "rectangle" | "ellipse" | "rounded",
  a: V2,
  b: V2,
  radius = 12,
  minSize = 1,
): Sheet {
  const x = Math.min(a[0], b[0]),
    y = Math.min(a[1], b[1]),
    w = Math.abs(b[0] - a[0]),
    h = Math.abs(b[1] - a[1]);
  if (w < minSize || h < minSize) throw Error(`图形宽高至少为 ${minSize} mm`);
  const k = 0.5522847498307936;
  let nodes: PathNode[];
  if (kind === "ellipse") {
    const rx = w / 2,
      ry = h / 2,
      cx = x + rx,
      cy = y + ry;
    nodes = [
      {
        point: [cx + rx, cy],
        in: [cx + rx, cy - k * ry],
        out: [cx + rx, cy + k * ry],
      },
      {
        point: [cx, cy + ry],
        in: [cx + k * rx, cy + ry],
        out: [cx - k * rx, cy + ry],
      },
      {
        point: [cx - rx, cy],
        in: [cx - rx, cy + k * ry],
        out: [cx - rx, cy - k * ry],
      },
      {
        point: [cx, cy - ry],
        in: [cx - k * rx, cy - ry],
        out: [cx + k * rx, cy - ry],
      },
    ];
  } else if (kind === "rounded") {
    const r = Math.max(0.1, Math.min(radius, w / 2, h / 2));
    nodes = [
      { point: [x + r, y], in: [x + r - k * r, y] },
      { point: [x + w - r, y], out: [x + w - r + k * r, y] },
      { point: [x + w, y + r], in: [x + w, y + r - k * r] },
      { point: [x + w, y + h - r], out: [x + w, y + h - r + k * r] },
      { point: [x + w - r, y + h], in: [x + w - r + k * r, y + h] },
      { point: [x + r, y + h], out: [x + r - k * r, y + h] },
      { point: [x, y + h - r], in: [x, y + h - r + k * r] },
      { point: [x, y + r], out: [x, y + r - k * r] },
    ];
  } else
    nodes = [
      [x, y],
      [x + w, y],
      [x + w, y + h],
      [x, y + h],
    ].map((point) => ({ point: point as V2 }));
  const compact: PathNode[] = [];
  for (const n of nodes) {
    const prev = compact.at(-1);
    if (
      prev &&
      Math.hypot(prev.point[0] - n.point[0], prev.point[1] - n.point[1]) < 1e-10
    ) {
      if (n.out) prev.out = n.out;
    } else compact.push(n);
  }
  return pathSheet(
    compact,
    kind === "ellipse"
      ? "椭圆纸样"
      : kind === "rounded"
        ? "圆角矩形"
        : "矩形纸样",
  );
}
