import { it, expect } from "vitest";
import task from "./fixtures/illustrator-carton.json";
import { recognizeAi, type AiTask } from "../src/illustrator";
it("recovers rounded open boundaries without concealing unresolved slit geometry", () => {
  const r = recognizeAi(task as AiTask, 0.2);
  expect(r.sheets).toHaveLength(1);
  expect(r.errors.some((e) => e.includes("曲线"))).toBe(false);
  expect(r.errors.length).toBeGreaterThan(0);
  expect(r.sheets[0].creases.length).toBeGreaterThan(0);
});
it("traces branched open panels independently of source order", () => {
  const paths = [
    [
      [0, 0],
      [100, 0],
    ],
    [
      [100, 0],
      [200, 0],
      [200, 100],
      [100, 100],
    ],
    [
      [100, 0],
      [100, 100],
    ],
    [
      [100, 100],
      [0, 100],
      [0, 0],
    ],
  ];
  const r = recognizeAi({
    protocol: 1,
    id: "branch",
    document: "branch",
    ignored: 0,
    paths: paths.map((ps, i) => ({
      id: "p" + i,
      closed: false,
      nodes: ps.map((p) => ({ point: p as [number, number] })),
    })),
  });
  expect(r.errors).toEqual([]);
  expect(r.sheets).toHaveLength(1);
  expect(r.sheets[0].creases).toHaveLength(1);
});

it('preserves holes traced from disconnected open loops',()=>{
const r=recognizeAi({protocol:1,id:'holes',document:'holes',ignored:0,paths:[[[0,0],[100,0],[100,100],[0,100],[0,0]],[[20,20],[40,20],[40,40],[20,40],[20,20]]].map((ps,i)=>({id:'p'+i,closed:false,nodes:ps.map(point=>({point:point as [number,number]}))}))});expect(r.errors).toEqual([]);expect(r.sheets[0].polygon).toHaveLength(2);
});

it('honors manual overrides on split source lines',()=>{const r=recognizeAi(task as AiTask,0.2,{'path6:2~2':'ignore'});expect(r.lines.find(l=>l.id==='path6:2~2')?.role).toBe('ignore');expect(r.errors.some(e=>e.includes('内部线 path6:2~2'))).toBe(false);});
