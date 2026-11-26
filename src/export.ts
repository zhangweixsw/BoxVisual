import { jsPDF } from "jspdf";
import { bounds, type Project, type Polygon, type Sheet } from "./model";
import { sheetCreaseSegments } from "./geometry";
import { pathData } from "./shapes";
import { pathBounds } from "./path";
import { netOrigin } from "./netLayout";
const cutPath = (s: Sheet) =>
  (s.cuts || [])
    .map((c) => `M ${c.a.map(num).join(" ")} L ${c.b.map(num).join(" ")}`)
    .join(" ");
export const sheetPath = (s: Sheet) =>
  cutPath(s) +
  " " +
  (s.outlinePath
    ? pathData(s.outlinePath) +
      " " +
      (s.polygon.length > 1 ? polygonPath(s.polygon.slice(1)) : "")
    : polygonPath(s.polygon));
const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&apos;",
      })[c]!,
  );
const num = (n: number) => Number(n.toFixed(6));
export const polygonPath = (p: Polygon) =>
  p
    .map((r) => `M ${r.map((v) => v.map(num).join(" ")).join(" L ")} Z`)
    .join(" ");
export function svgSheet(s: Sheet, dimensions = false): string {
  const b = s.outlinePath ? pathBounds(s.outlinePath) : bounds(s.polygon),
    pad = dimensions ? 12 : 0,
    w = b.w + pad * 2,
    h = b.h + pad * 2;
  const lines = (kind: string) =>
    s.creases
      .filter((c) => c.direction === kind)
      .flatMap((c) =>
        sheetCreaseSegments(s, c).map(
          ([a, b]) =>
            `<path d="M ${a.map(num).join(" ")} L ${b.map(num).join(" ")}"/>`,
        ),
      )
      .join("");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${num(w)}mm" height="${num(h)}mm" viewBox="${num(b.x - pad)} ${num(b.y - pad)} ${num(w)} ${num(h)}"><title>${esc(s.name)}</title><desc>BoxVisual. Units: mm. Structural paths, no print artwork. Mountain and valley referenced to paper front.</desc><g fill="none" stroke-width="0.15" stroke-linejoin="round"><g id="CUT" stroke="#e14c4c"><path d="${sheetPath(s)}"/></g><g id="FOLD_MOUNTAIN" stroke="#9564ce" stroke-dasharray="3 1 0.5 1">${lines("mountain")}</g><g id="FOLD_VALLEY" stroke="#3578da" stroke-dasharray="3 2">${lines("valley")}</g><g id="GUIDE" stroke="#a4aab4"/>${dimensions ? `<g id="DIMENSION" stroke="#767e8b"><path d="M ${b.x} ${b.y - 6} H ${b.x + b.w} M ${b.x - 6} ${b.y} V ${b.y + b.h}"/><g fill="#555" stroke="none" font-family="Arial" font-size="3"><text x="${b.x + b.w / 2}" y="${b.y - 7}" text-anchor="middle">${num(b.w)} mm</text><text x="${b.x - 7}" y="${b.y + b.h / 2}" text-anchor="middle" transform="rotate(-90 ${b.x - 7} ${b.y + b.h / 2})">${num(b.h)} mm</text></g></g>` : ""}</g></svg>`;
}
export function pdfProject(p: Project, dimensions = false): Uint8Array {
  let doc: jsPDF | undefined;
  for (const s of p.sheets) {
    const b = s.outlinePath ? pathBounds(s.outlinePath) : bounds(s.polygon),
      pad = dimensions ? 12 : 0,
      w = b.w + pad * 2,
      h = b.h + pad * 2;
    if (w > 5000 || h > 5000)
      throw Error("PDF 页面超过 5000 mm，请使用 SVG 导出");
    const orientation = w > h ? "landscape" : "portrait";
    if (!doc)
      doc = new jsPDF({
        unit: "mm",
        format: [w, h],
        orientation,
        precision: 8,
        compress: true,
      });
    else doc.addPage([w, h], orientation);
    const x = (v: number) => v - b.x + pad,
      y = (v: number) => v - b.y + pad;
    doc.setLineWidth(0.15);
    doc.setDrawColor("#e14c4c");
    doc.setLineDashPattern([], 0);
    if (s.outlinePath) {
      const nodes = s.outlinePath;
      const ops: any[] = [
        { op: "m", c: [x(nodes[0].point[0]), y(nodes[0].point[1])] },
      ];
      nodes.forEach((a, i) => {
        const b = nodes[(i + 1) % nodes.length];
        if (a.out || b.in) {
          const c1 = a.out || a.point,
            c2 = b.in || b.point;
          ops.push({
            op: "c",
            c: [
              x(c1[0]),
              y(c1[1]),
              x(c2[0]),
              y(c2[1]),
              x(b.point[0]),
              y(b.point[1]),
            ],
          });
        } else ops.push({ op: "l", c: [x(b.point[0]), y(b.point[1])] });
      });
      ops.push({ op: "h", c: [] });
      doc.path(ops).stroke();
    }
    for (const ring of s.outlinePath ? s.polygon.slice(1) : s.polygon) {
      const start = ring[0];
      doc.lines(
        ring.slice(1).map((q, i) => [q[0] - ring[i][0], q[1] - ring[i][1]]),
        x(start[0]),
        y(start[1]),
        [1, 1],
        "S",
        true,
      );
    }
    for (const c of s.cuts || []) {
      doc.setDrawColor("#e14c4c");
      doc.setLineDashPattern([], 0);
      doc.line(x(c.a[0]), y(c.a[1]), x(c.b[0]), y(c.b[1]));
    }
    for (const c of s.creases) {
      doc.setDrawColor(c.direction === "mountain" ? "#9564ce" : "#3578da");
      doc.setLineDashPattern(
        c.direction === "mountain" ? [3, 1, 0.5, 1] : [3, 2],
        0,
      );
      for (const [a, b] of sheetCreaseSegments(s, c))
        doc.line(x(a[0]), y(a[1]), x(b[0]), y(b[1]));
    }
    if (dimensions) {
      doc.setFontSize(8);
      doc.setTextColor("#555555");
      doc.text(`${num(b.w)} x ${num(b.h)} mm`, w / 2, 7, { align: "center" });
    }
  }
  if (!doc) throw Error("没有可导出的纸张");
  doc.setProperties({ title: p.name, creator: "BoxVisual" });
  return new Uint8Array(doc.output("arraybuffer"));
}
/** Export all material patterns in the same millimetre workspace, preserving locked gaps. */
export function svgWorkspace(p: Project, dimensions = false): string {
  const boxes = p.sheets.map((s) => {
    const b = s.outlinePath ? pathBounds(s.outlinePath) : bounds(s.polygon),
      o = netOrigin(s);
    return { ...b, x: b.x + o[0], y: b.y + o[1] };
  });
  const pad = dimensions ? 16 : 4,
    x = Math.min(...boxes.map((b) => b.x)) - pad,
    y = Math.min(...boxes.map((b) => b.y)) - pad,
    w = Math.max(...boxes.map((b) => b.x + b.w)) - x + pad,
    h = Math.max(...boxes.map((b) => b.y + b.h)) - y + pad;
  const body = p.sheets
    .map((s) => {
      const inner = svgSheet(s, dimensions)
          .match(/<svg[^>]*>([\s\S]*)<\/svg>/)![1]
          .replace(/id="([^"]+)"/g, (_, id) => `id="${esc(id + "_" + s.id)}"`),
        o = netOrigin(s);
      return `<g id="OBJECT_${esc(s.id)}" data-name="${esc(s.name)}" transform="translate(${num(o[0])} ${num(o[1])})">${inner}</g>`;
    })
    .join("");
  return `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="${num(w)}mm" height="${num(h)}mm" viewBox="${num(x)} ${num(y)} ${num(w)} ${num(h)}"><title>${esc(p.name)}</title><desc>Unified BoxVisual net workspace. Units: mm.</desc>${body}</svg>`;
}
