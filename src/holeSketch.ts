import { bounds, type V2, type PathNode, type Tool } from "./model";
import { flattenPath } from "./shapes";
import type { HoleDraft, HoleProfile } from "./cadTypes";
export const sketchTools = ["rectangle", "circle", "ellipse", "rounded", "pen"];
export function dragDraft(
  sheetId: string,
  faceId: string,
  tool: Tool,
  a: V2,
  b: V2,
  radius: number,
): HoleDraft {
  const circle = tool === "circle",
    width = circle
      ? 2 * Math.hypot(b[0] - a[0], b[1] - a[1])
      : Math.abs(b[0] - a[0]),
    height = circle ? width : Math.abs(b[1] - a[1]),
    center: V2 = circle ? a : [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  return {
    sheetId,
    faceId,
    center,
    closed: true,
    profile: { kind: tool as HoleProfile["kind"], width, height, radius },
  };
}
export function penNodes(d: HoleDraft | null): PathNode[] {
  return (
    d?.profile.nodes?.map((n) => ({
      point: [n.point[0] + d.center[0], n.point[1] + d.center[1]],
      ...(n.in
        ? { in: [n.in[0] + d.center[0], n.in[1] + d.center[1]] as V2 }
        : {}),
      ...(n.out
        ? { out: [n.out[0] + d.center[0], n.out[1] + d.center[1]] as V2 }
        : {}),
    })) || []
  );
}
export function penDraft(
  sheetId: string,
  faceId: string,
  nodes: PathNode[],
  closed = false,
): HoleDraft {
  const center: V2 = nodes.length
    ? [
        nodes.reduce((a, n) => a + n.point[0], 0) / nodes.length,
        nodes.reduce((a, n) => a + n.point[1], 0) / nodes.length,
      ]
    : [0, 0];
  const b = nodes.length
    ? bounds([flattenPath(nodes, 0.04, closed)])
    : { w: 0, h: 0 };
  return {
    sheetId,
    faceId,
    center,
    closed,
    profile: {
      kind: "pen",
      width: Math.max(0.1, b.w),
      height: Math.max(0.1, b.h),
      radius: 0,
      nodes: nodes.map((n) => ({
        point: [n.point[0] - center[0], n.point[1] - center[1]],
        ...(n.in
          ? { in: [n.in[0] - center[0], n.in[1] - center[1]] as V2 }
          : {}),
        ...(n.out
          ? { out: [n.out[0] - center[0], n.out[1] - center[1]] as V2 }
          : {}),
      })),
    },
  };
}

export function resizeHoleProfile(
  profile: HoleProfile,
  property: "width" | "height" | "radius",
  value: number,
): HoleProfile {
  const out = structuredClone(profile),
    factor = value / profile[property];
  out[property] = value;
  if (profile.kind === "circle") out.height = out.width;
  if (profile.kind === "pen" && property !== "radius" && out.nodes) {
    const axis = property === "width" ? 0 : 1;
    out.nodes.forEach((n) => {
      n.point[axis] *= factor;
      if (n.in) n.in[axis] *= factor;
      if (n.out) n.out[axis] *= factor;
    });
  }
  return out;
}
