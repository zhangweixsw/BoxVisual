import { it, expect } from "vitest";
import reviewed from "./fixtures/illustrator-carton-reviewed.json";
import {
  initialState,
  generateManual,
  joinEndpoints,
  curvePoint,
  addLine,
} from "../src/manualDieline";
import type { AiTask } from "../src/illustrator";
it("reports genuine gaps in a real legacy carton without snapping or inventing classifications", () => {
  const t = reviewed as unknown as AiTask,
    s = initialState(t);
  s.segments.forEach((e) => {
    const role = t.segmentRoles?.[e.id];
    e.role = role && role !== "auto" ? role : "unknown";
  });
  const r = generateManual(t, s);
  expect(r.issues.some((i) => i.message.includes("未闭合"))).toBe(true);
  expect(r.issues.some((i) => i.ids.length > 0)).toBe(true);
  expect(r.result).toBeNull();
  expect(s.nodes["path11@0"].point).toEqual(
    t.paths.find((p) => p.id === "path11")!.nodes[0].point,
  );
});
it("connects reversed cubic endpoints without changing existing curves", () => {
  const t: AiTask = {
    protocol: 1,
    id: "join",
    document: "join",
    ignored: 0,
    paths: [
      {
        id: "a",
        closed: false,
        nodes: [
          { point: [0, 0], out: [1, 8] },
          { point: [10, 0], in: [8, 4] },
        ],
      },
      {
        id: "b",
        closed: false,
        nodes: [
          { point: [20, 0], out: [22, 6] },
          { point: [30, 0], in: [28, 2] },
        ],
      },
    ],
  };
  const s = initialState(t),
    before = structuredClone(s);
  joinEndpoints(s, "a@0", "b@0");
  for (const e of before.segments) {
    const changed = s.segments.find((x) => x.id === e.id)!;
    for (const t of [0, 0.2, 0.5, 0.8, 1]) {
      const a = curvePoint(before, e, t),
        b = curvePoint(s, changed, changed.a === e.a ? t : 1 - t);
      expect(b[0]).toBeCloseTo(a[0], 8);
      expect(b[1]).toBeCloseTo(a[1], 8);
    }
  }
  const added = s.segments.at(-1)!;
  expect(added.role).toBe("unknown");
  const mid = curvePoint(s, added, 0.5);
  expect(mid[1]).toBeCloseTo(0);
});
