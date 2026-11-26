import pc from "polygon-clipping";
import type { Sheet, V2, Polygon } from "./model";
const cross = (a: V2, b: V2) => a[0] * b[1] - a[1] * b[0];
const sub = (a: V2, b: V2): V2 => [a[0] - b[0], a[1] - b[1]];
const signed = (r: V2[]) =>
  r.reduce((n, a, i) => n + cross(a, r[(i + 1) % r.length]), 0) / 2;
/** Walk bounded half-edge faces after noding actual finite segments. */
export function finitePieces(s: Sheet): Polygon[] {
  const segments = s.polygon[0].map((a, i) => ({
    a,
    b: s.polygon[0][(i + 1) % s.polygon[0].length],
    ts: [0, 1],
  }));
  segments.push(...(s.cuts || []).map((c) => ({ a: c.a, b: c.b, ts: [0, 1] })));
  segments.push(...s.creases.map((c) => ({ a: c.a, b: c.b, ts: [0, 1] })));
  const at = (e: (typeof segments)[number], t: number): V2 => [
    e.a[0] + (e.b[0] - e.a[0]) * t,
    e.a[1] + (e.b[1] - e.a[1]) * t,
  ];
  for (let i = 0; i < segments.length; i++)
    for (let j = i + 1; j < segments.length; j++) {
      const a = segments[i],
        b = segments[j],
        u = sub(a.b, a.a),
        v = sub(b.b, b.a),
        w = sub(b.a, a.a),
        d = cross(u, v);
      if (Math.abs(d) > 1e-10) {
        const t = cross(w, v) / d,
          q = cross(w, u) / d;
        if (t >= -1e-8 && t <= 1 + 1e-8 && q >= -1e-8 && q <= 1 + 1e-8) {
          a.ts.push(Math.max(0, Math.min(1, t)));
          b.ts.push(Math.max(0, Math.min(1, q)));
        }
      } else
        for (const [e, ps] of [
          [a, [b.a, b.b]],
          [b, [a.a, a.b]],
        ] as const) {
          const u = sub(e.b, e.a),
            l = u[0] ** 2 + u[1] ** 2;
          for (const p of ps) {
            const w = sub(p, e.a),
              t = (w[0] * u[0] + w[1] * u[1]) / l;
            if (t > 0 && t < 1 && Math.abs(cross(w, u)) < 1e-7) e.ts.push(t);
          }
        }
    }
  const points: V2[] = [],
    ids = new Map<string, number>(),
    links: number[][] = [];
  const node = (p: V2) => {
    const k = p.map((x) => Math.round(x * 1e6)).join(",");
    if (!ids.has(k)) {
      ids.set(k, points.length);
      points.push(p);
      links.push([]);
    }
    return ids.get(k)!;
  };
  for (const e of segments) {
    const ts = [...e.ts]
      .sort((a, b) => a - b)
      .filter((t, i, arr) => i === 0 || t - arr[i - 1] > 1e-9);
    for (let i = 1; i < ts.length; i++) {
      const a = node(at(e, ts[i - 1])),
        b = node(at(e, ts[i]));
      if (a !== b && !links[a].includes(b)) {
        links[a].push(b);
        links[b].push(a);
      }
    }
  }
  links.forEach((ls, i) =>
    ls.sort(
      (a, b) =>
        Math.atan2(points[a][1] - points[i][1], points[a][0] - points[i][0]) -
        Math.atan2(points[b][1] - points[i][1], points[b][0] - points[i][0]),
    ),
  );
  const seen = new Set<string>(),
    out: Polygon[] = [];
  for (let a = 0; a < points.length; a++)
    for (const b of links[a]) {
      if (seen.has(`${a}:${b}`)) continue;
      let u = a,
        v = b;
      const ring: V2[] = [];
      for (let n = 0; n < segments.length * 8 + 16; n++) {
        const key = `${u}:${v}`;
        if (seen.has(key)) break;
        seen.add(key);
        ring.push(points[u]);
        const ls = links[v],
          next = ls[(ls.indexOf(u) + ls.length - 1) % ls.length];
        u = v;
        v = next;
        if (u === a && v === b) break;
      }
      if (ring.length >= 3 && signed(ring) > 1e-7)
        for (const p of pc.intersection([ring], s.polygon)) {
          const poly = p.map((r) => r.slice(0, -1) as V2[]);
          if (poly[0].length >= 3 && Math.abs(signed(poly[0])) > 1e-6)
            out.push(poly);
        }
    }
  if (!out.length) throw Error("有限折痕未形成有效纸面");
  if (out.length > 512) throw Error("导入纸面超过 512 个，请分批发送");
  return out;
}
