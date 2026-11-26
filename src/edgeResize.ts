import * as THREE from "three";
import { blankProject, type Sheet, type Selection, type V2 } from "./model";
import { captureCadChanges, edgeEntity, replaySheet } from "./cad";
import { transformSelection, validateSheet } from "./editor";
import { area } from "./geometry";

/** Plain edge drag changes material dimensions; Alt retains folded movement. */
export function resizeEdgeByDrag(
  sheet: Sheet,
  selection: Selection,
  worldDelta: THREE.Vector3,
  frame: THREE.Matrix4,
) {
  if (selection.mode !== "edge" || selection.edges.length !== 1)
    throw Error("改纸面尺寸：请选择一条外轮廓直边");
  const ref = selection.edges[0];
  if (ref.kind !== "boundary" || ref.ring !== 0)
    throw Error("改尺寸适用于外轮廓边；内部折痕请按住 Alt 拖动进行折纸联动");
  const edge = edgeEntity(sheet, ref);
  if (edge.curved) throw Error("拖动改尺寸暂不支持曲线边");
  const len = Math.hypot(edge.b[0] - edge.a[0], edge.b[1] - edge.a[1]);
  const sign = area(sheet.polygon[0]) > 0 ? 1 : -1;
  const outward: V2 = [
    (sign * (edge.b[1] - edge.a[1])) / len,
    (-sign * (edge.b[0] - edge.a[0])) / len,
  ];
  const local = worldDelta
    .clone()
    .applyMatrix3(new THREE.Matrix3().setFromMatrix4(frame.clone().invert()));
  const distance = local.x * outward[0] + local.z * outward[1];
  if (worldDelta.length() > 0.01 && Math.abs(distance) < 0.001)
    throw Error("该轴与纸面生长方向垂直，请换一根轴拖动");
  const out = structuredClone(sheet);
  const feature = out.cad?.features.find(
    (f) => f.kind === "extrude" && edge.id === f.id + ":outer",
  );
  let result: Sheet;
  if (feature?.kind === "extrude") {
    if (feature.independentSides)
      throw Error("该纸面两侧已独立调整，请使用展开图中的单边尺寸编辑");
    const projection =
      feature.direction[0] * outward[0] + feature.direction[1] * outward[1];
    feature.length += distance / projection;
    if (
      !Number.isFinite(feature.length) ||
      feature.length < 0.1 ||
      feature.length > 10000
    )
      throw Error("纸面长度需为 0.1～10000 mm，不能穿过连接边");
    result = replaySheet(out);
  } else {
    result = transformSelection(sheet, selection, [
      outward[0] * distance,
      outward[1] * distance,
    ]);
    // Do not let shrinking invert the material across the opposite edge.
    if (area(result.polygon[0]) * area(sheet.polygon[0]) <= 0)
      throw Error("不能越过纸面的对边，请减小缩短距离");
    const before = { ...blankProject(), sheets: [structuredClone(sheet)] };
    const next = { ...structuredClone(before), sheets: [result] };
    captureCadChanges(before, next);
    result = replaySheet(next.sheets[0]);
  }
  validateSheet(result);
  return { sheet: result, distance };
}
