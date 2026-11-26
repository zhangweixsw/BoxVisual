import { it, expect } from "vitest";
import {
  recognizeAi,
  illustratorOutput,
  type AiTask,
  type AiPath,
} from "../src/illustrator";
import { compilePanels, materialPoint, area } from "../src/geometry";
import { blankProject, validateProject, type V2 } from "../src/model";
import { hydrateProject } from "../src/cad";
const rect = (id: string, x: number, w = 100): AiPath => ({
  id,
  closed: true,
  nodes: (
    [
      [x, 0],
      [x + w, 0],
      [x + w, 100],
      [x, 100],
    ] as V2[]
  ).map((point) => ({ point })),
});
const task = (paths: AiPath[]): AiTask => ({
  protocol: 1,
  id: "test",
  document: "刀模",
  ignored: 0,
  paths,
});
for (const gap of [0, 0.05, 0.1, 0.2])
  it(`recognizes adjacent panel edges at ${gap}mm with explicit tolerance`, () => {
    const r = recognizeAi(task([rect("a", 0), rect("b", 100 + gap)]));
    expect(r.errors).toEqual([]);
    if (gap <= 0.1) {
      expect(r.sheets.length).toBe(1);
      expect(r.sheets[0].creases.length).toBe(1);
      expect(compilePanels(r.sheets[0]).pieces.length).toBe(2);
    } else {
      expect(r.sheets.length).toBe(2);
      expect(r.sheets.every((s) => !s.creases.length)).toBe(true);
    }
  });
it("does not turn duplicate outer frames into folds", () => {
  const r = recognizeAi(task([rect("a", 0), rect("b", 0)]));
  expect(r.errors).toEqual([]);
  expect(r.sheets[0].creases).toHaveLength(0);
});
it("imports manually confirmed internal lines, holes, flat pose and round trip IDs", () => {
  const p = rect("outer", 0, 200),
    line: AiPath = {
      id: "fold",
      closed: false,
      nodes: [{ point: [100, 0] }, { point: [100, 100] }],
    };
  const r = recognizeAi(task([p, line]), 0.1, { "fold:0": "fold" });
  expect(r.errors).toEqual([]);
  const s = r.sheets[0];
  expect(s.creases[0].angle).toBe(0);
  expect(materialPoint(s, [150, 50], 1).y).toBeCloseTo(0);
  const project = blankProject();
  project.sheets = r.sheets;
  project.version = 9;
  expect(() => validateProject(project)).not.toThrow();
  const out = hydrateProject(JSON.parse(JSON.stringify(project)));
  expect(out.sheets[0].topology).toEqual(s.topology);
  expect(
    illustratorOutput(out).paths.filter((p) => p.role === "cut")[0].nodes[1]
      .point[0],
  ).toBe(200);
});
it("does not extend a local hinge into unrelated panels", () => {
  const r = recognizeAi(
    task([
      rect("left", 0),
      {
        id: "rightbottom",
        closed: true,
        nodes: (
          [
            [100, 50],
            [200, 50],
            [200, 100],
            [100, 100],
          ] as V2[]
        ).map((point) => ({ point })),
      },
    ]),
  );
  expect(r.errors).toEqual([]);
  const s = r.sheets[0],
    compiled = compilePanels(s);
  expect(compiled.pieces.length).toBe(2);
  expect(
    compiled.pieces.map((p) => Math.abs(area(p[0]))).sort((a, b) => a - b),
  ).toEqual([5000, 10000]);
});
it("handles 100 shared straight folds", () => {
  const r = recognizeAi(
    task(Array.from({ length: 101 }, (_, i) => rect("p" + i, i * 10, 10))),
  );
  expect(r.errors).toEqual([]);
  expect(r.sheets[0].creases).toHaveLength(100);
  expect(compilePanels(r.sheets[0]).pieces).toHaveLength(101);
});
it('merges reversed and triple internal duplicates and folds around the actual hinge',()=>{
 const source=task([rect('outer',0,200),...['a','b','c'].map((id,i)=>({id,closed:false,nodes:(i===1?[[100,100],[100,0]]:[[100,0],[100,100]]).map(p=>({point:p as V2}))}))]);
 const r=recognizeAi(source);expect(r.errors).toEqual([]);const s=r.sheets[0];expect(s.creases).toHaveLength(1);s.creases[0].angle=90;expect(Math.abs(materialPoint(s,[150,50],1).y)).toBeCloseTo(50,5);
});
it('retains a closed hole and curve samples without snapping adjacent curve points',()=>{
 const hole:AiPath={id:'hole',closed:true,nodes:[{point:[40,50],out:[40,40]},{point:[50,40],in:[40,40],out:[60,40]},{point:[60,50],in:[60,40],out:[60,60]},{point:[50,60],in:[60,60],out:[40,60]}]};
 const r=recognizeAi(task([rect('outer',0),hole]));expect(r.errors).toEqual([]);expect(r.sheets[0].polygon).toHaveLength(2);expect(r.sheets[0].polygon[1].length).toBeGreaterThan(20);
});
it('requires confirmation of single internal lines and preserves explicitly assigned internal cuts',()=>{
 const data=task([rect('outer',0),{id:'line',closed:false,nodes:[{point:[50,0]},{point:[50,100]}]}]);
 expect(recognizeAi(data).errors.join()).toContain('未确认');expect(recognizeAi(data,.1,{'line:0':'cut'}).errors).toEqual([]);expect(recognizeAi(data,.1,{'line:0':'cut'}).sheets[0].cuts).toHaveLength(1);expect(recognizeAi(data,.1,{'line:0':'ignore'}).errors).toEqual([]);
});
it('rejects invalid data and unclosed outlines without running content as code',()=>{
 expect(()=>recognizeAi({...task([]),id:'../bad'})).toThrow();expect(recognizeAi(task([{id:'open',closed:false,nodes:[{point:[0,0]},{point:[100,0]}]}])).errors.join()).toContain('闭合外轮廓');
});
