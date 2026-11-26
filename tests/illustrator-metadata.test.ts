import { it, expect } from "vitest";
import source from "../illustrator-bridge/SendToBoxVisual.jsx?raw";
const helper = source.slice(
  source.indexOf(" function metadata"),
  source.indexOf(" function walk"),
);
const metadata = new Function(helper + ";return metadata;")() as (
  o: unknown,
) => { name: string; layer: string; stroke: string };
it("reads host color getter only once and preserves RGB, CMYK, Gray and Spot metadata", () => {
  for (const [color, expected] of [
    [{ typename: "RGBColor", red: 255, green: 0, blue: 0 }, "RGB(255,0,0)"],
    [
      { typename: "CMYKColor", cyan: 0, magenta: 100, yellow: 0, black: 20 },
      "CMYK(0,100,0,20)",
    ],
    [{ typename: "GrayColor", gray: 25 }, "Gray(25)"],
    [{ typename: "SpotColor", spot: { name: "Cut" } }, "Spot:Cut"],
  ]) {
    let reads = 0;
    const o = {
      stroked: true,
      name: "刀模",
      layer: { name: "结构" },
      get strokeColor() {
        if (++reads > 1) throw Error("host proxy unavailable");
        return color;
      },
    };
    const result = metadata(o);
    expect(result.stroke).toBe(expected);
    expect(result.name).toBe("刀模");
    expect(reads).toBe(1);
  }
});
it("optional metadata never prevents geometry import", () => {
  expect(metadata({ stroked: false }).stroke).toBe("none");
  expect(metadata({ stroked: true }).stroke).toBe("unknown");
  expect(
    metadata({ stroked: true, strokeColor: { typename: "SpotColor" } }).stroke,
  ).toBe("SpotColor");
  expect(
    metadata({
      get name() {
        throw Error("host");
      },
      get layer() {
        throw Error("host");
      },
      get strokeColor() {
        throw Error("host");
      },
      stroked: true,
    }),
  ).toEqual({ name: "", layer: "", stroke: "unknown" });
});
