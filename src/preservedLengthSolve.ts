import type { V2 } from "./model";
import { qrSolve } from "./qr";
export type LengthRow = { a: number; b: number; length: number };
export type LineRow = { a: number; b: number; p: number };
/** Rigid bars may turn and move; only explicitly driven bar lengths can change. */
export function solvePreservedLengths(
  points: V2[],
  lengths: LengthRow[],
  lines: LineRow[],
  targets: number[],
  fixed: V2,
): V2[] {
  const graph = points.map(() => new Set<number>());
  const join = (a: number, b: number) => {
    graph[a].add(b);
    graph[b].add(a);
  };
  lengths.forEach((c) => join(c.a, c.b));
  lines.forEach((c) => {
    join(c.a, c.p);
    join(c.b, c.p);
  });
  const active = new Set(targets),
    queue = [...targets];
  while (queue.length)
    for (const next of graph[queue.shift()!])
      if (!active.has(next)) {
        active.add(next);
        queue.push(next);
      }
  let count = 0;
  const slots = points.map((p, i) =>
    !active.has(i) || Math.hypot(p[0] - fixed[0], p[1] - fixed[1]) < 1e-7
      ? [-1, -1]
      : [count++, count++],
  );
  const initial = Array(count).fill(0);
  slots.forEach((s, i) =>
    s.forEach((n, a) => {
      if (n >= 0) initial[n] = points[i][a];
    }),
  );
  const variable = (i: number) => slots[i].some((n) => n >= 0);
  lengths = lengths.filter((c) => variable(c.a) || variable(c.b));
  lines = lines.filter((c) => variable(c.a) || variable(c.b) || variable(c.p));
  const evaluate = (x: number[], jacobian = false) => {
    const value = (i: number, a: number) =>
        slots[i][a] < 0 ? points[i][a] : x[slots[i][a]],
      r: number[] = [],
      rows: number[][] = [];
    const row = (terms: [number, number, number][]) => {
      if (!jacobian) return;
      const out = Array(count).fill(0);
      for (const [i, a, v] of terms)
        if (slots[i][a] >= 0) out[slots[i][a]] += v;
      rows.push(out);
    };
    for (const c of lengths) {
      const dx = value(c.b, 0) - value(c.a, 0),
        dy = value(c.b, 1) - value(c.a, 1),
        len = Math.hypot(dx, dy);
      if (len < 1e-9) return { r: [1e10], rows: [] };
      r.push(len - c.length);
      row([
        [c.a, 0, -dx / len],
        [c.a, 1, -dy / len],
        [c.b, 0, dx / len],
        [c.b, 1, dy / len],
      ]);
    }
    for (const c of lines) {
      const ax = value(c.a, 0),
        ay = value(c.a, 1),
        bx = value(c.b, 0),
        by = value(c.b, 1),
        px = value(c.p, 0),
        py = value(c.p, 1),
        dx = bx - ax,
        dy = by - ay,
        len = Math.hypot(dx, dy);
      if (len < 1e-9) return { r: [1e10], rows: [] };
      const cross = dx * (py - ay) - dy * (px - ax),
        n = cross / (len * len * len);
      r.push(cross / len);
      row([
        [c.a, 0, (by - py) / len + n * dx],
        [c.a, 1, (px - bx) / len + n * dy],
        [c.b, 0, (py - ay) / len - n * dx],
        [c.b, 1, (ax - px) / len - n * dy],
        [c.p, 0, -dy / len],
        [c.p, 1, dx / len],
      ]);
    }
    return { r, rows };
  };
  if (!count) {
    if (evaluate(initial).r.some((v) => Math.abs(v) > 0.001))
      throw Error("尺寸与固定基准冲突");
    return points.map((p) => [...p]);
  }
  const cost = (x: number[], r: number[]) =>
    r.reduce((v, n) => v + n * n, 0) +
    x.reduce((v, n, i) => v + 1e-10 * (n - initial[i]) ** 2, 0);
  let best = [...initial],
    error = Infinity;
  const deadline = performance.now() + 4000;
  for (const seed of [0, 0.01, -0.01]) {
    let x = initial.map((v, i) => v + seed * Math.sin(i * 1.7)),
      damping = 0.01;
    for (
      let iteration = 0;
      iteration < 140 && performance.now() < deadline;
      iteration++
    ) {
      const { r, rows } = evaluate(x, true),
        max = Math.max(0, ...r.map(Math.abs));
      if (max < error) {
        error = max;
        best = [...x];
      }
      if (max < 1e-7) break;
      if (rows.length !== r.length) break;
      const rhs = r.map((v) => -v);
      for (let i = 0; i < count; i++) {
        const row = Array(count).fill(0);
        row[i] = Math.sqrt(damping);
        rows.push(row);
        rhs.push(0);
        const rest = Array(count).fill(0);
        rest[i] = 1e-5;
        rows.push(rest);
        rhs.push(1e-5 * (initial[i] - x[i]));
      }
      const step = qrSolve(rows, rhs),
        trial = x.map((v, i) => v + Math.max(-25, Math.min(25, step[i]))),
        nr = evaluate(trial).r;
      if (cost(trial, nr) < cost(x, r)) {
        x = trial;
        damping = Math.max(1e-9, damping * 0.4);
      } else damping = Math.min(1e8, damping * 8);
      if (damping >= 1e8) break;
    }
    if (error < 1e-7) break;
  }
  if (error > 0.0005)
    throw Error(
      "无法只修改此边并保持其他边长，请调整尺寸或解除冲突约束；其他边未改动",
    );
  return points.map((p, i) => [
    slots[i][0] < 0 ? p[0] : best[slots[i][0]],
    slots[i][1] < 0 ? p[1] : best[slots[i][1]],
  ]);
}
