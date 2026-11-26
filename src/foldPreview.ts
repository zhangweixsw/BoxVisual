import * as THREE from "three";
import type { FoldSession } from "./folding";
import type { Sheet } from "./model";
import { sheetMatrix } from "./geometry";
/** Triangulate once for a gesture; only vertex coordinates and normals change. */
export function createFoldMesh(session: FoldSession, sheet: Sheet) {
  const geometry = new THREE.BufferGeometry(),
    pose = session.pose(),
    uv: number[] = [],
    indices: number[] = [];
  for (const panel of pose) {
    const offset = uv.length / 2;
    panel.polygon.flat().forEach((p) => uv.push(...p));
    const contour = panel.polygon[0].map((p) => new THREE.Vector2(...p)),
      holes = panel.polygon
        .slice(1)
        .map((r) => r.map((p) => new THREE.Vector2(...p)));
    for (const t of THREE.ShapeUtils.triangulateShape(contour, holes))
      indices.push(offset + t[0], offset + t[2], offset + t[1]);
  }
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geometry.setAttribute(
    "position",
    new THREE.BufferAttribute(
      new Float32Array((uv.length / 2) * 3),
      3,
    ).setUsage(THREE.DynamicDrawUsage),
  );
  geometry.setIndex(indices);
  const world = sheetMatrix(sheet),
    point = new THREE.Vector3();
  const update = () => {
    let i = 0;
    const attr = geometry.getAttribute("position") as THREE.BufferAttribute;
    for (const panel of session.pose()) {
      const m = world.clone().multiply(panel.matrix);
      for (const p of panel.polygon.flat()) {
        point.set(p[0], 0, p[1]).applyMatrix4(m);
        attr.setXYZ(i++, point.x, point.y, point.z);
      }
    }
    attr.needsUpdate = true;
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
  };
  update();
  return { geometry, update };
}
