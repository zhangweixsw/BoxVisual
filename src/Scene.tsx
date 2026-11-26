import { groupGeometry, type GroupMember } from "./groups";
import { inBox, segmentInBox, type BoxSelection } from "./boxSelection";
import { resizeEdgeByDrag } from "./edgeResize";
import type { HoleOverlay } from "./HoleBatchPanel";
import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { TransformControls } from "three/addons/controls/TransformControls.js";
import {
  meshData,
  resolveAssembly,
  panels,
  materialPoint,
  sheetMatrix,
  sheetCreaseSegments,
  creaseSegments,
  contains,
  nearestEdge,
} from "./geometry";
import {
  vertices,
  edgeList,
  sameRef,
  selectionFrame,
  selectionCenter,
  transformSelection,
  moveSelection3D,
  selectedMaterial,
  validateSheet,
} from "./editor";
import type { HoleDraft, EntityRef } from "./cadTypes";
import { faceEntities, faceById, holeShape, holeDraftError } from "./cad";
import { dragDraft, penNodes, penDraft } from "./holeSketch";
import { angledExtrude, type ExtrusionResult } from "./extrusion";
import { primitiveSheet, pathSheet, flattenPath } from "./shapes";
import {
  uid,
  type Project,
  type Sheet,
  type Tool,
  type Selection,
  type PathNode,
  type V2,
  type V3,
  type VertexRef,
  type EdgeRef,
} from "./model";
import {
  moveFoldedPaper,
  rotateFoldedPaper,
  createFoldSession,
  foldControl,
  type FoldSession,
  type FoldMoveResult,
} from "./folding";
import { createFoldMesh } from "./foldPreview";
export interface Pick {
  id: string;
  point: V2;
  vertex?: VertexRef;
  edge?: EdgeRef;
  face?: number;
  faceId?: string;
  shift: boolean;
}
export interface SceneHandle {
  isDragging: () => boolean;
  fit: () => void;
  view: (
    v: "top" | "front" | "right" | "back" | "left" | "bottom" | "iso",
  ) => void;
  finishDrawing: () => void;
  cancel: () => void;
}
interface Props {
  groupMembers?: GroupMember[];
  linkedFold: boolean;
  onContext: (x: number, y: number) => void;
  activeView?: "net" | "3d";
  visible?: boolean;
  hover: EntityRef | null;
  onHover: (ref: EntityRef | null) => void;
  holeTarget: { sheetId: string; faceId: string } | null;
  onHoleNode: (
    id: string,
    index: number,
    side: "point" | "in" | "out",
    point: V2,
    end?: boolean,
  ) => void;
  onEditHole: () => void;
  holeDraft: HoleDraft | null;
  onSketchFinish: (draft?: HoleDraft | null) => void;
  holeOverlays: HoleOverlay[];
  onHolePick: (id: string, shift?: boolean) => void;
  onHoleMove: (
    delta: V2,
    end?: boolean,
    copy?: boolean,
    cancel?: boolean,
  ) => void;
  onBoxSelect: (id: string, result: BoxSelection, shift?: boolean) => void;
  onHoleBox: (a: V2, b: V2, shift?: boolean) => void;
  onSketch: (draft: HoleDraft | null) => void;
  project: Project;
  selected: string;
  selection: Selection;
  selectedCrease: string | null;
  tool: Tool;
  transparent: boolean;
  displayMode: "edges" | "solid" | "wire";
  onMove: (delta: V3) => void;
  snap: boolean;
  snapStep: number;
  radius: number;
  draft: V2[];
  onPick: (p: Pick) => void;
  onCommit: (s: Sheet) => void;
  onObjectsCommit: (sheets: Sheet[], copy: boolean) => void;
  onExtrude: (distance: number) => void;
  extrudeAngle: number;
  onExtrusion: (result: ExtrusionResult) => void;
  onExtrusionProgress: (
    params: { length: number; angle: number } | null,
  ) => void;
  onFold: (angle: number) => void;
  onCreate: (s: Sheet) => void;
  onDrawing: (count: number) => void;
  onError: (s: string) => void;
  onWarnings: (w: string[]) => void;
  onStats: (s: { fps: number; triangles: number }) => void;
}
const colors = {
  x: "#df6860",
  y: "#6fb984",
  z: "#548ceb",
  selected: "#ed9c47",
};
function fatLine(
  points: number[],
  color: string,
  width: number,
  depthTest = true,
) {
  const geometry = new LineSegmentsGeometry().setPositions(points);
  const material = new LineMaterial({
    color,
    linewidth: width,
    depthTest,
    depthWrite: false,
  });
  const line = new LineSegments2(geometry, material);
  line.frustumCulled = false;
  return line;
}
const drawingTools = ["pen", "rectangle", "circle", "ellipse", "rounded"];
function dispose(group: THREE.Group) {
  group.traverse((o) => {
    if (
      o instanceof THREE.Mesh ||
      o instanceof THREE.Line ||
      o instanceof THREE.Points ||
      o instanceof THREE.Sprite
    ) {
      if ("geometry" in o) o.geometry.dispose();
      (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) =>
        (() => {
          if ("map" in m) (m.map as THREE.Texture | null)?.dispose();
          m.dispose();
        })(),
      );
    }
  });
  group.clear();
}
function geometry(s: Sheet, fold: number) {
  const { data } = meshData(s, fold),
    g = new THREE.BufferGeometry();
  g.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(data.positions, 3),
  );
  g.setAttribute("uv", new THREE.Float32BufferAttribute(data.uv, 2));
  g.setIndex(data.indices);
  g.computeVertexNormals();
  return g;
}
export default forwardRef<SceneHandle, Props>(function Scene(props, ref) {
  const host = useRef<HTMLDivElement>(null),
    label = useRef<HTMLDivElement>(null),
    axes = useRef<HTMLDivElement>(null),
    latest = useRef(props);
  latest.current = props;
  const state = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
    setCamera: (
      camera: THREE.PerspectiveCamera | THREE.OrthographicCamera,
    ) => void;
    renderer: THREE.WebGLRenderer;
    orbit: OrbitControls;
    transform: TransformControls;
    pivot: THREE.Object3D;
    paper: THREE.Group;
    overlay: THREE.Group;
    hoverOverlay: THREE.Group;
    drawing: THREE.Group;
    handle: THREE.Group;
    meshes: THREE.Mesh[];
    sheets: Sheet[];
    hoverEdges: {
      sheetId: string;
      id?: string;
      a: THREE.Vector3;
      b: THREE.Vector3;
    }[];
    drawNodes: PathNode[];
    drawStart: V2 | null;
    drawEnd: V2 | null;
    draftHandle: "in" | "out" | null;
    triangles: number;
    drawHover: V2 | null;
  } | null>(null);
  const refreshRef = useRef<() => void>(() => {}),
    cancelRef = useRef<() => void>(() => {}),
    finishRef = useRef<() => void>(() => {}),
    holePreviewRef = useRef<() => void>(() => {});
  const fit = (view?: string) => {
    const s = state.current;
    if (!s || !s.meshes.length) return;
    const box = new THREE.Box3();
    s.meshes.forEach((m) => box.expandByObject(m));
    const center = box.getCenter(new THREE.Vector3()),
      size = Math.max(80, box.getSize(new THREE.Vector3()).length()),
      distance = (size / (2 * Math.tan(THREE.MathUtils.degToRad(18)))) * 1.25,
      dir =
        view === undefined
          ? s.camera.position.clone().sub(s.orbit.target).normalize()
          : view === "top"
            ? new THREE.Vector3(0, 1, 0)
            : view === "front"
              ? new THREE.Vector3(0, 0, 1)
              : view === "right"
                ? new THREE.Vector3(1, 0, 0)
                : view === "left"
                  ? new THREE.Vector3(-1, 0, 0)
                  : view === "back"
                    ? new THREE.Vector3(0, 0, -1)
                    : view === "bottom"
                      ? new THREE.Vector3(0, -1, 0)
                      : new THREE.Vector3(1, 0.9, 1);
    const orthographic = view
      ? view !== "iso"
      : s.camera instanceof THREE.OrthographicCamera;
    const aspect =
      Math.max(1, host.current!.clientWidth) /
      Math.max(1, host.current!.clientHeight);
    const camera = orthographic
      ? new THREE.OrthographicCamera(
          (-size * aspect) / 2,
          (size * aspect) / 2,
          size / 2,
          -size / 2,
          0.1,
          50000,
        )
      : new THREE.PerspectiveCamera(36, aspect, 0.1, 50000);
    camera.up.copy(
      view === "top"
        ? new THREE.Vector3(0, 0, -1)
        : view === "bottom"
          ? new THREE.Vector3(0, 0, 1)
          : view === undefined
            ? s.camera.up
            : new THREE.Vector3(0, 1, 0),
    );
    if (camera instanceof THREE.OrthographicCamera) {
      const span = (size * 1.25) / Math.min(1, aspect);
      camera.left = (-span * aspect) / 2;
      camera.right = (span * aspect) / 2;
      camera.top = span / 2;
      camera.bottom = -span / 2;
    }
    camera.position.copy(center).add(dir.normalize().multiplyScalar(distance));
    camera.lookAt(center);
    camera.updateProjectionMatrix();
    s.orbit.target.copy(center);
    s.setCamera(camera);
    host.current!.dataset.projection = orthographic
      ? "orthographic"
      : "perspective";
    host.current!.dataset.view = view || host.current!.dataset.view || "iso";
  };
  useImperativeHandle(ref, () => ({
    isDragging: () => !!state.current?.transform.dragging,
    fit: () => fit(),
    view: (v) => fit(v),
    cancel: () => cancelRef.current(),
    finishDrawing: () => finishRef.current(),
  }));
  useEffect(() => {
    const el = host.current!;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: "high-performance",
      });
    } catch {
      latest.current.onError("无法启动 WebGL，请检查显卡驱动");
      return;
    }
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setClearColor("#e1e5eb");
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    let camera: THREE.PerspectiveCamera | THREE.OrthographicCamera =
      new THREE.PerspectiveCamera(36, 1, 0.1, 50000);
    let orbit = new OrbitControls(camera, renderer.domElement);
    orbit.enableDamping = true;
    orbit.dampingFactor = 0.1;
    orbit.mouseButtons = {
      LEFT: null as unknown as THREE.MOUSE,
      MIDDLE: THREE.MOUSE.PAN,
      RIGHT: THREE.MOUSE.ROTATE,
    };
    orbit.minDistance = 10;
    orbit.maxDistance = 15000;
    scene.add(new THREE.HemisphereLight("#ffffff", "#677386", 1.6));
    const key = new THREE.DirectionalLight("#fff8ee", 2.3);
    key.position.set(200, 500, 300);
    scene.add(key);
    const fill = new THREE.DirectionalLight("#dce9ff", 0.6);
    fill.position.set(-300, 300, -150);
    scene.add(fill);
    const grid = new THREE.GridHelper(4000, 200, "#aeb9c9", "#ced5df");
    // Subdivide long grid lines: WebView/SwiftShader can discard a whole line
    // when its endpoints straddle the near plane. Short spans render consistently.
    const gridPositions: number[] = [],
      gridColors: number[] = [];
    const positions = grid.geometry.getAttribute("position"),
      vertexColors = grid.geometry.getAttribute("color");
    for (let i = 0; i < positions.count; i += 2) {
      const a = new THREE.Vector3().fromBufferAttribute(positions, i),
        b = new THREE.Vector3().fromBufferAttribute(positions, i + 1);
      for (let j = 0; j < 40; j++) {
        gridPositions.push(
          ...a
            .clone()
            .lerp(b, j / 40)
            .toArray(),
          ...a
            .clone()
            .lerp(b, (j + 1) / 40)
            .toArray(),
        );
        for (let k = 0; k < 2; k++)
          gridColors.push(
            vertexColors.getX(i),
            vertexColors.getY(i),
            vertexColors.getZ(i),
          );
      }
    }
    grid.geometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(gridPositions, 3),
    );
    grid.geometry.setAttribute(
      "color",
      new THREE.Float32BufferAttribute(gridColors, 3),
    );
    (grid.material as THREE.LineBasicMaterial).toneMapped = false;
    (grid.material as THREE.LineBasicMaterial).transparent = true;
    (grid.material as THREE.LineBasicMaterial).opacity = 0.55;
    grid.position.y = -0.8;
    scene.add(grid);

    const paper = new THREE.Group(),
      overlay = new THREE.Group(),
      hoverOverlay = new THREE.Group(),
      drawing = new THREE.Group(),
      handle = new THREE.Group(),
      pivot = new THREE.Object3D();
    scene.add(paper, overlay, hoverOverlay, drawing, handle, pivot);
    const transform = new TransformControls(camera, renderer.domElement);
    transform.setSize(0.95);
    // Enlarge visible positive heads and shafts; retain the stock hit targets.
    const gizmo = transform
      .getHelper()
      .children.find((o) => o.type === "TransformControlsGizmo") as
      (THREE.Object3D & { gizmo: Record<string, THREE.Object3D> }) | undefined;
    gizmo?.gizmo.translate.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || !["X", "Y", "Z"].includes(o.name))
        return;
      const axis = ["X", "Y", "Z"].indexOf(o.name);
      o.geometry.computeBoundingBox();
      const center = o.geometry.boundingBox!.getCenter(new THREE.Vector3());
      const positions = o.geometry.getAttribute("position");
      const head = Math.abs(center.getComponent(axis)) > 0.2;
      for (let i = 0; i < positions.count; i++) {
        const v = new THREE.Vector3().fromBufferAttribute(positions, i);
        if (head)
          v.sub(center)
            .multiplyScalar(center.getComponent(axis) > 0 ? 1.45 : 0.45)
            .add(center);
        else
          for (let j = 0; j < 3; j++)
            if (j !== axis) v.setComponent(j, v.getComponent(j) * 2);
        positions.setXYZ(i, v.x, v.y, v.z);
      }
      positions.needsUpdate = true;
      o.geometry.computeBoundingSphere();
    });
    scene.add(transform.getHelper());
    const s = (state.current = {
      scene,
      camera,
      setCamera: (next: THREE.PerspectiveCamera | THREE.OrthographicCamera) => {
        const target = orbit.target.clone();
        orbit.dispose();
        camera = next;
        state.current!.camera = next;
        orbit = new OrbitControls(next, renderer.domElement);
        orbit.target.copy(target);
        orbit.enableDamping = true;
        orbit.dampingFactor = 0.1;
        orbit.mouseButtons = {
          LEFT: null as unknown as THREE.MOUSE,
          MIDDLE: THREE.MOUSE.PAN,
          RIGHT: THREE.MOUSE.ROTATE,
        };
        orbit.minDistance = 10;
        orbit.maxDistance = 15000;
        state.current!.orbit = orbit;
        transform.camera = next;
        orbit.update();
      },
      renderer,
      orbit,
      transform,
      pivot,
      paper,
      overlay,
      hoverOverlay,
      drawing,
      handle,
      meshes: [] as THREE.Mesh[],
      sheets: [] as Sheet[],
      hoverEdges: [] as {
        sheetId: string;
        id?: string;
        a: THREE.Vector3;
        b: THREE.Vector3;
      }[],
      drawNodes: [] as PathNode[],
      drawStart: null as V2 | null,
      drawEnd: null as V2 | null,
      draftHandle: null,
      triangles: 0,
      drawHover: null as V2 | null,
    });
    const ro = new ResizeObserver(() => {
      if (!el.clientWidth || !el.clientHeight) return;
      renderer.setSize(el.clientWidth, el.clientHeight);
      const aspect = el.clientWidth / el.clientHeight;
      if (camera instanceof THREE.PerspectiveCamera) camera.aspect = aspect;
      else {
        const halfHeight = (camera.top - camera.bottom) / 2;
        camera.left = -halfHeight * aspect;
        camera.right = halfHeight * aspect;
      }
      camera.updateProjectionMatrix();
    });
    ro.observe(el);
    const ray = new THREE.Raycaster(),
      mouse = new THREE.Vector2(),
      plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const boxElement = document.createElement("div");
    boxElement.className = "selection-marquee";
    boxElement.hidden = true;
    el.appendChild(boxElement);
    let objectGesture: {
      start: THREE.Vector3;
      plane: THREE.Plane;
      originals: Sheet[];
      outputs: Sheet[];
    } | null = null;
    let entityBox: { start: V2; shift: boolean } | null = null,
      copyRequested = false,
      previewObjects: Sheet[] | null = null;
    let down = { x: 0, y: 0 },
      special: {
        kind: "fold" | "extend";
        sheet: Sheet;
        angle: number;
        distance: number;
      } | null = null,
      holeGesture: { start: V2; node?: number } | null = null,
      batchGesture: {
        start: V2;
        box: boolean;
        copy: boolean;
        shift: boolean;
        moved: boolean;
        point?: V2;
      } | null = null,
      batchNode: {
        id: string;
        index: number;
        side: "point" | "in" | "out";
      } | null = null,
      penDrag = -1,
      handleDrag: {
        index: number;
        which: "in" | "out";
        sheet: Sheet;
        frame: THREE.Matrix4;
      } | null = null,
      transformBase: {
        foldSession?: FoldSession;
        foldMesh?: ReturnType<typeof createFoldMesh>;
        sheet: Sheet;
        pivot: THREE.Vector3;
        quaternion: THREE.Quaternion;
        selection: Selection;
        frame: THREE.Matrix4;
        extrusion: boolean;
        resize: boolean;
        axis: string | null;
        hingeId: string;
        error?: string;
      } | null = null,
      extrusionPreview: ExtrusionResult | null = null,
      extrusionErrorReported = false,
      ctrlRequested = false,
      resizeRequested = false,
      preview: Sheet | null = null,
      wasTransform = false,
      cancelled = false;
    const setRay = (e: PointerEvent) => {
      const r = renderer.domElement.getBoundingClientRect();
      mouse.set(
        ((e.clientX - r.left) / r.width) * 2 - 1,
        (-(e.clientY - r.top) / r.height) * 2 + 1,
      );
      ray.setFromCamera(mouse, camera);
    };
    const ground = (e: PointerEvent): V2 | null => {
      setRay(e);
      const p = new THREE.Vector3();
      if (!ray.ray.intersectPlane(plane, p)) return null;
      const step = latest.current.snap ? latest.current.snapStep : 0;
      return step
        ? [Math.round(p.x / step) * step, Math.round(p.z / step) * step]
        : [p.x, p.z];
    };
    const screen = (p: THREE.Vector3) => {
      const r = renderer.domElement.getBoundingClientRect(),
        v = p.clone().project(camera);
      return new THREE.Vector2(
        ((v.x + 1) * r.width) / 2 + r.left,
        ((1 - v.y) * r.height) / 2 + r.top,
      );
    };
    const dot = (
      group: THREE.Group,
      p: THREE.Vector3,
      color: string,
      size = 7,
    ) => {
      const g = new THREE.BufferGeometry().setFromPoints([p]);
      group.add(
        new THREE.Points(
          g,
          new THREE.PointsMaterial({
            color,
            size,
            sizeAttenuation: false,
            depthTest: false,
          }),
        ),
      );
    };
    const line = (
      group: THREE.Group,
      points: THREE.Vector3[],
      color: string,
    ) => {
      const obj = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(points),
        new THREE.LineBasicMaterial({
          color,
          depthTest: false,
          transparent: true,
          opacity: 0.9,
        }),
      );
      obj.renderOrder = 20;
      group.add(obj);
      return obj;
    };
    const drawPreview = () => {
      dispose(drawing);
      const p = latest.current;
      if (p.tool === "pen") {
        const nodes = s.drawNodes,
          points =
            nodes.length > 1
              ? flattenPath(nodes, 0.04, false).map(
                  (v) => new THREE.Vector3(v[0], 0.3, v[1]),
                )
              : nodes.map(
                  (n) => new THREE.Vector3(n.point[0], 0.3, n.point[1]),
                );
        if (points.length > 1) {
          if (s.drawHover)
            points.push(
              new THREE.Vector3(
                ...([s.drawHover[0], 0.3, s.drawHover[1]] as V3),
              ),
            );
          line(drawing, points, "#2e75e5");
        }
        nodes.forEach((n, i) => {
          dot(
            drawing,
            new THREE.Vector3(n.point[0], 0.5, n.point[1]),
            i === 0 ? "#ee9f44" : "#3979e9",
            9,
          );
          for (const q of [n.in, n.out])
            if (q) {
              line(
                drawing,
                [
                  new THREE.Vector3(...([n.point[0], 0.5, n.point[1]] as V3)),
                  new THREE.Vector3(q[0], 0.5, q[1]),
                ],
                "#91a9cf",
              );
              dot(drawing, new THREE.Vector3(q[0], 0.5, q[1]), "#7097d8", 6);
            }
        });
      } else if (s.drawStart && s.drawEnd) {
        try {
          const shape = primitiveSheet(
              (p.tool === "circle" ? "ellipse" : p.tool) as
                "rectangle" | "ellipse" | "rounded",
              s.drawStart,
              p.tool === "circle"
                ? [
                    s.drawStart[0] +
                      Math.sign(s.drawEnd[0] - s.drawStart[0] || 1) *
                        Math.hypot(
                          s.drawEnd[0] - s.drawStart[0],
                          s.drawEnd[1] - s.drawStart[1],
                        ),
                    s.drawStart[1] +
                      Math.sign(s.drawEnd[1] - s.drawStart[1] || 1) *
                        Math.hypot(
                          s.drawEnd[0] - s.drawStart[0],
                          s.drawEnd[1] - s.drawStart[1],
                        ),
                  ]
                : s.drawEnd,
              p.radius,
            ),
            g = geometry(shape, 0);
          drawing.add(
            new THREE.Mesh(
              g,
              new THREE.MeshBasicMaterial({
                color: "#92b4ea",
                side: THREE.DoubleSide,
                transparent: true,
                opacity: 0.32,
              }),
            ),
          );
          const r = shape.polygon[0];
          line(
            drawing,
            [...r, r[0]].map((v) => new THREE.Vector3(v[0], 0.3, v[1])),
            "#3979e9",
          );
          if (label.current) {
            label.current.textContent = `${Math.abs(s.drawStart[0] - s.drawEnd[0]).toFixed(1)} × ${Math.abs(s.drawStart[1] - s.drawEnd[1]).toFixed(1)} mm`;
            label.current.hidden = false;
          }
        } catch {}
      }
    };
    const holePoint = (e: PointerEvent): V2 | null => {
      const p = latest.current,
        target = p.holeTarget;
      if (!target) return null;
      const sheet = s.sheets.find((v) => v.id === target.sheetId);
      if (!sheet) return null;
      try {
        const face = faceById(sheet, target.faceId, p.project.view.fold),
          frame = sheetMatrix(sheet).multiply(face.matrix),
          plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0).applyMatrix4(
            frame,
          );
        setRay(e);
        const hit = ray.ray.intersectPlane(plane, new THREE.Vector3());
        if (!hit) return null;
        hit.applyMatrix4(frame.invert());
        return [hit.x, hit.z];
      } catch {
        return null;
      }
    };
    holePreviewRef.current = () => {
      const p = latest.current;
      if (!p.holeTarget) return;
      dispose(drawing);
      const sheet = s.sheets.find((v) => v.id === p.holeTarget!.sheetId);
      if (!sheet) return;
      try {
        const face = faceById(sheet, p.holeTarget.faceId, p.project.view.fold),
          frame = sheetMatrix(sheet).multiply(face.matrix),
          d = p.holeDraft;
        for (const h of p.holeOverlays) {
          const color = h.error
              ? "#df584f"
              : !h.enabled
                ? "#98a4b4"
                : h.selected
                  ? "#ef9b3b"
                  : "#347ce0",
            g = geometry(h.shape, 0);
          g.applyMatrix4(frame);
          const mesh = new THREE.Mesh(
            g,
            new THREE.MeshBasicMaterial({
              color,
              transparent: true,
              opacity: h.enabled ? 0.25 : 0.08,
              side: THREE.DoubleSide,
              depthTest: false,
              depthWrite: false,
            }),
          );
          mesh.renderOrder = 35;
          drawing.add(mesh);
          for (const r of h.shape.polygon) {
            const pts = r.flatMap((a, i) => [
              ...new THREE.Vector3(a[0], 0.1, a[1])
                .applyMatrix4(frame)
                .toArray(),
              ...new THREE.Vector3(
                r[(i + 1) % r.length][0],
                0.1,
                r[(i + 1) % r.length][1],
              )
                .applyMatrix4(frame)
                .toArray(),
            ]);
            const edge = fatLine(pts, color, h.selected ? 3 : 1.5, false);
            edge.renderOrder = 36;
            drawing.add(edge);
          }
          const canvas = document.createElement("canvas");
          canvas.width = 64;
          canvas.height = 64;
          const ctx = canvas.getContext("2d")!;
          ctx.fillStyle = "white";
          ctx.beginPath();
          ctx.arc(32, 32, 28, 0, Math.PI * 2);
          ctx.fill();
          ctx.font = "bold 30px sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillStyle = color;
          ctx.fillText(String(h.number), 32, 33);
          const texture = new THREE.CanvasTexture(canvas),
            label = new THREE.Sprite(
              new THREE.SpriteMaterial({
                map: texture,
                depthTest: false,
                depthWrite: false,
              }),
            );
          label.position.copy(
            new THREE.Vector3(h.center[0], 0.2, h.center[1]).applyMatrix4(
              frame,
            ),
          );
          label.scale.set(7, 7, 1);
          label.renderOrder = 38;
          drawing.add(label);
        }
        for (const h of p.holeOverlays.filter((h) => h.selected && h.nodes))
          for (const n of h.nodes!) {
            for (const side of ["in", "out"] as const)
              if (n[side])
                line(
                  drawing,
                  [
                    new THREE.Vector3(
                      n.point[0],
                      0.15,
                      n.point[1],
                    ).applyMatrix4(frame),
                    new THREE.Vector3(
                      n[side]![0],
                      0.15,
                      n[side]![1],
                    ).applyMatrix4(frame),
                  ],
                  "#7192c1",
                );
            for (const side of ["point", "in", "out"] as const)
              if (n[side])
                dot(
                  drawing,
                  new THREE.Vector3(n[side]![0], 0.2, n[side]![1]).applyMatrix4(
                    frame,
                  ),
                  side === "point" ? "#347ce0" : "#8aaee6",
                  side === "point" ? 8 : 6,
                );
          }
        if (batchGesture?.box && batchGesture.point) {
          const a = batchGesture.start,
            b = batchGesture.point;
          line(
            drawing,
            [
              [a[0], a[1]],
              [b[0], a[1]],
              [b[0], b[1]],
              [a[0], b[1]],
              [a[0], a[1]],
            ].map((v) =>
              new THREE.Vector3(v[0], 0.15, v[1]).applyMatrix4(frame),
            ),
            "#347ce0",
          );
        }
        if (!d) return;
        const color = holeDraftError(sheet, d) ? "#df584f" : "#347ce0";
        if (d.closed) {
          const shape = holeShape(d.profile, d.center),
            g = geometry(shape, 0);
          g.applyMatrix4(frame);
          const mesh = new THREE.Mesh(
            g,
            new THREE.MeshBasicMaterial({
              color,
              transparent: true,
              opacity: 0.32,
              side: THREE.DoubleSide,
              depthTest: false,
              depthWrite: false,
            }),
          );
          mesh.renderOrder = 35;
          drawing.add(mesh);
          for (const ring of shape.polygon) {
            const pts = ring.flatMap((a, i) => [
              ...new THREE.Vector3(a[0], 0.08, a[1])
                .applyMatrix4(frame)
                .toArray(),
              ...new THREE.Vector3(
                ring[(i + 1) % ring.length][0],
                0.08,
                ring[(i + 1) % ring.length][1],
              )
                .applyMatrix4(frame)
                .toArray(),
            ]);
            const outline = fatLine(pts, color, 2, false);
            outline.renderOrder = 36;
            drawing.add(outline);
          }
        } else {
          const nodes = penNodes(d);
          if (nodes.length > 1)
            line(
              drawing,
              flattenPath(nodes, 0.04, false).map((v) =>
                new THREE.Vector3(v[0], 0.1, v[1]).applyMatrix4(frame),
              ),
              "#347ce0",
            );
          for (const n of nodes)
            dot(
              drawing,
              new THREE.Vector3(n.point[0], 0.1, n.point[1]).applyMatrix4(
                frame,
              ),
              "#347ce0",
              7,
            );
        }
      } catch {}
    };
    const clearDrawing = () => {
      s.drawNodes = [];
      s.drawStart = null;
      s.drawEnd = null;
      s.drawHover = null;
      penDrag = -1;
      dispose(drawing);
      latest.current.onDrawing(0);
      if (label.current) label.current.hidden = true;
    };
    const finish = () => {
      try {
        if (latest.current.tool === "pen") {
          const sheet = pathSheet(s.drawNodes);
          validateSheet(sheet);
          latest.current.onCreate(sheet);
          clearDrawing();
        } else if (s.drawStart && s.drawEnd) {
          const sheet = primitiveSheet(
            (latest.current.tool === "circle"
              ? "ellipse"
              : latest.current.tool) as "rectangle" | "ellipse" | "rounded",
            s.drawStart,
            latest.current.tool === "circle"
              ? [
                  s.drawStart[0] +
                    Math.sign(s.drawEnd[0] - s.drawStart[0] || 1) *
                      Math.hypot(
                        s.drawEnd[0] - s.drawStart[0],
                        s.drawEnd[1] - s.drawStart[1],
                      ),
                  s.drawStart[1] +
                    Math.sign(s.drawEnd[1] - s.drawStart[1] || 1) *
                      Math.hypot(
                        s.drawEnd[0] - s.drawStart[0],
                        s.drawEnd[1] - s.drawStart[1],
                      ),
                ]
              : s.drawEnd,
            latest.current.radius,
          );
          validateSheet(sheet);
          latest.current.onCreate(sheet);
          clearDrawing();
        }
      } catch (e) {
        latest.current.onError(String(e));
      }
    };
    finishRef.current = () => {
      const p = latest.current;
      if (p.holeTarget && p.tool === "pen") {
        const nodes = penNodes(p.holeDraft),
          d = penDraft(
            p.holeTarget.sheetId,
            p.holeTarget.faceId,
            nodes,
            nodes.length >= 3,
          );
        p.onSketch(d);
        if (d.closed) p.onSketchFinish(d);
      } else finish();
    };
    const rebuildPreview = (sheet: Sheet, session?: FoldSession) => {
      preview = sheet;
      const mesh = s.meshes.find((m) => m.userData.id === sheet.id);
      if (!mesh) return;
      if (session && transformBase) {
        if (!transformBase.foldMesh) {
          mesh.geometry.dispose();
          transformBase.foldMesh = createFoldMesh(session, transformBase.sheet);
          mesh.geometry = transformBase.foldMesh.geometry;
        } else transformBase.foldMesh.update();
      } else {
        mesh.geometry.dispose();
        mesh.geometry = geometry(sheet, latest.current.project.view.fold);
      }
      paper.children
        .filter((o) => o.userData.paperLine === sheet.id)
        .forEach((o) => (o.visible = false));
      overlay.visible = false;
    };
    let transformFrame = 0;
    const operationMode = () =>
      latest.current.tool === "fold" && latest.current.linkedFold
        ? "rotate"
        : latest.current.tool;
    const cancel = () => {
      cancelAnimationFrame(transformFrame);
      transformFrame = 0;
      cancelled = true;
      objectGesture = null;
      dispose(drawing);
      entityBox = null;
      boxElement.hidden = true;
      previewObjects = null;
      if (batchGesture?.moved && !batchGesture.box)
        latest.current.onHoleMove([0, 0], true, batchGesture.copy, true);
      batchGesture = null;
      batchNode = null;
      holePreviewRef.current();
      holeGesture = null;
      if (latest.current.holeDraft) latest.current.onSketch(null);
      if (transformBase) latest.current.onMove([0, 0, 0]);
      extrusionPreview = null;
      latest.current.onExtrusionProgress(null);
      special = null;
      handleDrag = null;
      penDrag = -1;
      transform.reset();
      transformBase = null;
      preview = null;
      orbit.enabled = true;
      clearDrawing();
      refreshRef.current();
    };
    cancelRef.current = cancel;
    transform.addEventListener(
      "dragging-changed",
      (e) => (orbit.enabled = !e.value),
    );
    transform.addEventListener("mouseDown", () => {
      const sheet = s.sheets.find((v) => v.id === latest.current.selected);
      if (!sheet) return;
      wasTransform = true;
      el.dataset.dragAxis = transform.axis || "";
      latest.current.onMove([0, 0, 0]);
      cancelled = false;
      extrusionPreview = null;
      const error =
        ctrlRequested &&
        (latest.current.selection.edges.length !== 1 ||
          !["X", "Y", "Z"].includes(transform.axis || ""))
          ? "Ctrl 拉伸：请选择一条外边，并拖动单根方向轴"
          : ctrlRequested && latest.current.project.view.fold < 0.999
            ? "Ctrl 拉伸前请将底部折叠进度设为 100%"
            : undefined;
      if (error) latest.current.onError(error);
      extrusionErrorReported = false;
      previewObjects = null;
      transformBase = {
        extrusion: ctrlRequested,
        resize: resizeRequested,
        axis: transform.axis,
        hingeId: uid(),
        error,
        sheet: structuredClone(sheet),
        pivot: pivot.position.clone(),
        quaternion: pivot.quaternion.clone(),
        selection: structuredClone(latest.current.selection),
        frame: selectionFrame(
          sheet,
          latest.current.selection,
          latest.current.project.view.fold,
        ),
      };
      if (
        !ctrlRequested &&
        !resizeRequested &&
        latest.current.selection.mode !== "object" &&
        ["move", "rotate"].includes(operationMode())
      ) {
        try {
          const points =
            latest.current.tool === "fold" && latest.current.linkedFold
              ? foldControl(
                  sheet,
                  latest.current.selection,
                  latest.current.project.view.fold,
                ).points
              : selectedMaterial(sheet, latest.current.selection);
          transformBase.foldSession = createFoldSession(
            transformBase.sheet,
            points,
            latest.current.project.view.fold,
          );
        } catch (e) {
          transformBase.error = (e as Error).message;
          latest.current.onError(transformBase.error);
          extrusionErrorReported = true;
        }
      }
    });
    const updateTransform = (final = false) => {
      if (!transformBase || cancelled) return;
      const b = transformBase,
        mode = operationMode();
      try {
        const started = performance.now();
        if (b.error) throw Error(b.error);
        let out: Sheet;
        let foldedMove: FoldMoveResult | undefined;
        if (b.resize) {
          // Clear stale previews first: an invalid final drag must never commit
          // an earlier size that differs from the current pointer position.
          preview = null;
          const resized = resizeEdgeByDrag(
            b.sheet,
            b.selection,
            pivot.position.clone().sub(b.pivot),
            b.frame,
          );
          rebuildPreview(resized.sheet);
          latest.current.onMove([resized.distance, 0, 0]);
          if (label.current) {
            label.current.textContent = `改纸面尺寸 ${resized.distance >= 0 ? "+" : ""}${resized.distance.toFixed(2)} mm · 修改展开图 · Esc 取消`;
            label.current.hidden = false;
          }
          return;
        }
        if (b.extrusion) {
          if (b.error) throw Error(b.error);
          const delta = pivot.position
            .clone()
            .sub(b.pivot)
            .applyMatrix3(
              new THREE.Matrix3().setFromMatrix4(b.frame.clone().invert()),
            );
          const normal = b.axis === "Y",
            length = normal ? Math.abs(delta.y) : Math.hypot(delta.x, delta.z),
            angle = normal ? Math.sign(delta.y) * 90 : 0;
          if (length < 0.1) {
            extrusionPreview = null;
            preview = null;
            return;
          }
          extrusionPreview = angledExtrude(
            b.sheet,
            b.selection.edges[0],
            length,
            angle,
            normal ? undefined : [delta.x, delta.z],
            b.hingeId,
          );
          rebuildPreview(extrusionPreview.sheet);
          dispose(drawing);
          const edges = new THREE.EdgesGeometry(
            s.meshes.find((m) => m.userData.id === b.sheet.id)!.geometry,
          );
          drawing.add(
            fatLine(
              Array.from(edges.getAttribute("position").array),
              "#d77c12",
              2,
            ),
          );
          edges.dispose();
          latest.current.onExtrusionProgress({ length, angle });
          latest.current.onMove(delta.toArray());
          if (label.current) {
            label.current.textContent =
              "Ctrl 拉伸 " +
              length.toFixed(2) +
              " mm · 折起 " +
              angle +
              "° · Shift 关闭吸附 · Esc 取消";
            label.current.hidden = false;
          }
          return;
        }
        if (b.selection.mode === "object") {
          out = structuredClone(b.sheet);
          if (mode === "move") {
            const d = pivot.position.clone().sub(b.pivot);
            out.position = out.position.map(
              (v, i) => v + d.getComponent(i),
            ) as V3;
          } else if (mode === "rotate") {
            const delta = pivot.quaternion
                .clone()
                .multiply(b.quaternion.clone().invert()),
              original = new THREE.Quaternion().setFromEuler(
                new THREE.Euler(
                  ...(out.rotation.map(THREE.MathUtils.degToRad) as V3),
                ),
              ),
              q = delta.clone().multiply(original),
              angles = new THREE.Euler().setFromQuaternion(q);
            out.rotation = [angles.x, angles.y, angles.z].map(
              THREE.MathUtils.radToDeg,
            ) as V3;
            out.position = new THREE.Vector3(...b.sheet.position)
              .sub(b.pivot)
              .applyQuaternion(delta)
              .add(b.pivot)
              .toArray();
          } else {
            out = transformSelection(
              b.sheet,
              b.selection,
              [0, 0],
              [Math.max(0.01, pivot.scale.x), Math.max(0.01, pivot.scale.z)],
            );
            out.thickness = Math.max(
              0.05,
              b.sheet.thickness * Math.max(0.01, pivot.scale.y),
            );
          }
        } else {
          if (mode === "move") {
            el.dataset.dragDelta = JSON.stringify(
              pivot.position.clone().sub(b.pivot).toArray(),
            );
            foldedMove = b.foldSession!.move(
              pivot.position.clone().sub(b.pivot).toArray(),
              { preview: !final },
            );
            out = foldedMove.sheet;
            el.dataset.foldPreview = JSON.stringify(
              out.creases.map((c) => [c.angle, c.direction]),
            );
          } else if (mode === "rotate") {
            const rotation = pivot.quaternion
              .clone()
              .multiply(b.quaternion.clone().invert());
            foldedMove = b.foldSession!.rotate(rotation, b.pivot, {
              preview: !final,
            });
            out = foldedMove.sheet;
          } else
            out = transformSelection(
              b.sheet,
              b.selection,
              [0, 0],
              mode === "scale"
                ? [Math.max(0.01, pivot.scale.x), Math.max(0.01, pivot.scale.z)]
                : [1, 1],
              0,
            );
        }
        if (mode === "move") {
          const delta = pivot.position.clone().sub(b.pivot);
          if (b.selection.mode !== "object")
            delta.applyMatrix3(
              new THREE.Matrix3().setFromMatrix4(b.frame.clone().invert()),
            );
          latest.current.onMove(
            foldedMove
              ? new THREE.Vector3(...foldedMove.actual)
                  .applyMatrix3(
                    new THREE.Matrix3().setFromMatrix4(
                      b.frame.clone().invert(),
                    ),
                  )
                  .toArray()
              : delta.toArray(),
          );
        }
        if (b.selection.mode === "object") {
          const ids = b.selection.objects || [b.sheet.id],
            originals = latest.current.project.sheets.filter((sh) =>
              ids.includes(sh.id),
            );
          const delta = pivot.position.clone().sub(b.pivot),
            q = pivot.quaternion
              .clone()
              .multiply(b.quaternion.clone().invert());
          previewObjects = originals.map((sh) => {
            if (sh.id === out.id) return out;
            let o = structuredClone(sh);
            if (mode === "move")
              o.position = new THREE.Vector3(...sh.position)
                .add(delta)
                .toArray();
            else if (mode === "rotate") {
              o.position = new THREE.Vector3(...sh.position)
                .sub(b.pivot)
                .applyQuaternion(q)
                .add(b.pivot)
                .toArray();
              const angles = new THREE.Euler().setFromQuaternion(
                q
                  .clone()
                  .multiply(
                    new THREE.Quaternion().setFromEuler(
                      new THREE.Euler(
                        ...(sh.rotation.map(THREE.MathUtils.degToRad) as V3),
                      ),
                    ),
                  ),
              );
              o.rotation = [angles.x, angles.y, angles.z].map(
                THREE.MathUtils.radToDeg,
              ) as V3;
            } else {
              o = transformSelection(
                sh,
                b.selection,
                [0, 0],
                [Math.max(0.01, pivot.scale.x), Math.max(0.01, pivot.scale.z)],
              );
              o.thickness = Math.max(
                0.05,
                sh.thickness * Math.max(0.01, pivot.scale.y),
              );
              const center = materialPoint(
                  sh,
                  selectionCenter(sh, b.selection),
                  latest.current.project.view.fold,
                ),
                shifted = center
                  .clone()
                  .sub(b.pivot)
                  .applyQuaternion(b.quaternion.clone().invert())
                  .multiply(pivot.scale)
                  .applyQuaternion(b.quaternion)
                  .add(b.pivot)
                  .sub(center);
              o.position = new THREE.Vector3(...sh.position)
                .add(shifted)
                .toArray();
            }
            return o;
          });
          for (const sh of previewObjects) rebuildPreview(sh);
        }
        rebuildPreview(out, b.foldSession);
        if (foldedMove) {
          el.dataset.foldPreview = JSON.stringify(
            out.creases.map((c) => [c.angle, c.direction]),
          );
          dispose(drawing);
          for (const panel of b.foldSession?.pose() ||
            panels(out, latest.current.project.view.fold).panels) {
            const matrix = sheetMatrix(out).multiply(panel.matrix),
              points: number[] = [];
            for (const ring of panel.polygon)
              ring.forEach((a, i) => {
                const b = ring[(i + 1) % ring.length];
                points.push(
                  ...new THREE.Vector3(a[0], 0, a[1])
                    .applyMatrix4(matrix)
                    .toArray(),
                  ...new THREE.Vector3(b[0], 0, b[1])
                    .applyMatrix4(matrix)
                    .toArray(),
                );
              });
            drawing.add(fatLine(points, "#485568", 1.5));
          }
          for (const edge of edgeList(out).filter((e) =>
            b.selection.edges.some((ref) => sameRef(ref, e.ref)),
          ))
            drawing.add(
              fatLine(
                [
                  ...(
                    b.foldSession?.point(edge.a) ||
                    materialPoint(out, edge.a, 1)
                  ).toArray(),
                  ...(
                    b.foldSession?.point(edge.b) ||
                    materialPoint(out, edge.b, 1)
                  ).toArray(),
                ],
                "#f28a19",
                4,
                false,
              ),
            );
        }
        if (label.current) {
          label.current.textContent =
            mode === "move"
              ? foldedMove
                ? `折纸联动 ${Math.hypot(...foldedMove.actual).toFixed(2)} mm${foldedMove.limited ? " · 已到最近可达位置，纸样未拉长" : ""}`
                : `移动 ${pivot.position.clone().sub(b.pivot).length().toFixed(1)} mm`
              : mode === "scale"
                ? `缩放 X ${pivot.scale.x.toFixed(2)} · Z ${pivot.scale.z.toFixed(2)}`
                : foldedMove?.limited
                  ? "旋转已到最近可达姿态 · 展开图未改变"
                  : "旋转";
          label.current.hidden = false;
        }
        if (b.foldSession) {
          el.dataset.foldFrameMs = String(performance.now() - started);
          el.dataset.foldLimited = String(foldedMove?.limited || false);
        }
      } catch (e) {
        if (
          (b.extrusion || mode === "move" || mode === "rotate") &&
          !b.error &&
          !extrusionErrorReported
        ) {
          latest.current.onError(e instanceof Error ? e.message : String(e));
          extrusionErrorReported = true;
        }
        if (label.current) {
          label.current.textContent = String(e);
          label.current.hidden = false;
        }
        if (!b.foldSession) preview = null;
        extrusionPreview = null;
      }
    };
    transform.addEventListener("objectChange", () => {
      if (transformBase?.foldSession) {
        if (!transformFrame)
          transformFrame = requestAnimationFrame(() => {
            transformFrame = 0;
            updateTransform();
          });
      } else updateTransform();
    });
    transform.addEventListener("mouseUp", () => {
      if (
        transformBase?.foldSession &&
        !cancelled &&
        (transformFrame || preview)
      ) {
        cancelAnimationFrame(transformFrame);
        transformFrame = 0;
        updateTransform(true);
      }
      const result = preview,
        extrusion = extrusionPreview;
      const wasExtrusion = transformBase?.extrusion;
      const foldMove =
        !wasExtrusion &&
        !transformBase?.resize &&
        transformBase?.selection.mode !== "object" &&
        ["move", "rotate"].includes(operationMode());
      const objects = previewObjects;
      previewObjects = null;
      extrusionPreview = null;
      latest.current.onExtrusionProgress(null);
      if (wasExtrusion || foldMove) dispose(drawing);
      transformBase = null;
      preview = null;
      orbit.enabled = true;
      if (extrusion && !cancelled) latest.current.onExtrusion(extrusion);
      else if (objects && result && !cancelled)
        latest.current.onObjectsCommit(objects, copyRequested);
      else if (result && !cancelled) {
        const original = latest.current.project.sheets.find(
          (s) => s.id === result.id,
        );
        latest.current.onCommit(
          foldMove && original
            ? {
                ...result,
                position: original.position,
                rotation: original.rotation,
              }
            : result,
        );
      } else refreshRef.current();
      if (label.current) label.current.hidden = true;
    });
    const pick = (e: PointerEvent) => {
      setRay(e);
      const p = latest.current,
        rect = renderer.domElement.getBoundingClientRect(),
        cursor = new THREE.Vector2(e.clientX, e.clientY);
      const hit = ray.intersectObjects(s.meshes, false)[0];
      let sheet =
        s.sheets.find((v) => v.id === hit?.object.userData.id) ||
        s.sheets.find((v) => v.id === p.selected);
      if (!sheet) return;
      if (
        p.selection.mode === "point" &&
        !["crease", "hole", "cut", "assemble"].includes(p.tool)
      ) {
        let best:
          { id: string; point: V2; vertex: VertexRef; d: number } | undefined;
        for (const paper of s.sheets)
          for (const v of vertices(paper)) {
            const q = screen(
                materialPoint(paper, v.point, p.project.view.fold),
              ),
              d = q.distanceTo(cursor);
            if (d < 11 && (!best || d < best.d))
              best = { id: paper.id, point: v.point, vertex: v.ref, d };
          }
        if (best) {
          p.onPick({ ...best, shift: e.shiftKey });
          return;
        }
      }
      if (
        p.selection.mode === "edge" ||
        p.tool === "extend" ||
        p.tool === "fold"
      ) {
        let best:
          { id: string; point: V2; edge: EdgeRef; d: number } | undefined;
        for (const paper of s.sheets)
          for (const edge of edgeList(paper)) {
            const a = screen(materialPoint(paper, edge.a, p.project.view.fold)),
              b = screen(materialPoint(paper, edge.b, p.project.view.fold)),
              ab = b.clone().sub(a),
              t = THREE.MathUtils.clamp(
                cursor.clone().sub(a).dot(ab) / Math.max(ab.lengthSq(), 1e-9),
                0,
                1,
              ),
              d = a.clone().addScaledVector(ab, t).distanceTo(cursor);
            if (d < 10 && (!best || d < best.d))
              best = {
                id: paper.id,
                point: [
                  edge.a[0] + (edge.b[0] - edge.a[0]) * t,
                  edge.a[1] + (edge.b[1] - edge.a[1]) * t,
                ],
                edge: edge.ref,
                d,
              };
          }
        if (best) {
          p.onPick({ ...best, shift: e.shiftKey });
          return;
        }
      }
      if (hit?.uv) {
        sheet = s.sheets.find((v) => v.id === hit.object.userData.id)!;
        const point: V2 = [hit.uv.x, hit.uv.y],
          face = panels(sheet, p.project.view.fold).panels.findIndex((panel) =>
            contains(point, panel.polygon),
          );
        p.onPick({
          id: sheet.id,
          point,
          face: Math.max(0, face),
          faceId: faceEntities(sheet)[Math.max(0, face)]?.id,
          shift: e.shiftKey,
        });
      }
    };
    const downListener = (e: PointerEvent) => {
      down = { x: e.clientX, y: e.clientY };
      wasTransform = false;
      cancelled = false;
      orbit.mouseButtons.LEFT = null as unknown as THREE.MOUSE;
      if (e.button !== 0) return;
      const p = latest.current;
      if (
        e.altKey &&
        p.selection.mode === "object" &&
        ["select", "move"].includes(p.tool) &&
        !p.holeTarget &&
        !transform.axis
      ) {
        setRay(e);
        const hit = ray.intersectObjects(s.meshes, false)[0];
        if (hit) {
          const id = hit.object.userData.id,
            ids = (p.selection.objects || [p.selected]).includes(id)
              ? p.selection.objects || [p.selected]
              : [id];
          objectGesture = {
            start: hit.point.clone(),
            plane: new THREE.Plane().setFromNormalAndCoplanarPoint(
              camera.getWorldDirection(new THREE.Vector3()),
              hit.point,
            ),
            originals: p.project.sheets
              .filter((sh) => ids.includes(sh.id))
              .map((sh) => structuredClone(sh)),
            outputs: [],
          };
          orbit.enabled = false;
          transform.enabled = false;
          renderer.domElement.setPointerCapture(e.pointerId);
          return;
        }
      }
      if (p.holeTarget && (!drawingTools.includes(p.tool) || e.altKey)) {
        const point = holePoint(e);
        if (!point) return;
        const sh = s.sheets.find((v) => v.id === p.holeTarget!.sheetId)!;
        const frame = sheetMatrix(sh).multiply(
          faceById(sh, p.holeTarget.faceId, p.project.view.fold).matrix,
        );
        for (const h of p.holeOverlays.filter(
          (h) => h.selected && h.nodes && !e.altKey,
        ))
          for (let index = 0; index < h.nodes!.length; index++)
            for (const side of ["point", "in", "out"] as const) {
              const n = h.nodes![index][side];
              if (
                n &&
                screen(
                  new THREE.Vector3(n[0], 0.1, n[1]).applyMatrix4(frame),
                ).distanceTo(new THREE.Vector2(e.clientX, e.clientY)) < 8
              ) {
                batchNode = { id: h.id, index, side };
                orbit.enabled = false;
                transform.enabled = false;
                renderer.domElement.setPointerCapture(e.pointerId);
                return;
              }
            }
        const hit = [...p.holeOverlays]
          .reverse()
          .find(
            (h) =>
              contains(point, h.shape.polygon) ||
              nearestEdge(point, h.shape.polygon[0]).distance < 1,
          );
        if (hit) p.onHolePick(hit.id, e.shiftKey);
        batchGesture = {
          start: point,
          box: !hit,
          copy: e.altKey,
          shift: e.shiftKey,
          moved: false,
        };
        orbit.enabled = false;
        transform.enabled = false;
        renderer.domElement.setPointerCapture(e.pointerId);
        return;
      }
      copyRequested =
        e.altKey && p.selection.mode === "object" && p.tool === "move";
      resizeRequested =
        !e.altKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        p.selection.mode === "edge" &&
        p.tool === "move";
      ctrlRequested =
        (e.ctrlKey || e.metaKey) &&
        p.tool === "move" &&
        p.selection.mode === "edge";
      transform.setTranslationSnap(p.snap && !e.shiftKey ? p.snapStep : null);
      setRay(e);
      if (p.holeTarget && drawingTools.includes(p.tool)) {
        const point = holePoint(e);
        if (!point) return;
        renderer.domElement.setPointerCapture(e.pointerId);
        if (p.tool === "pen") {
          const nodes = penNodes(p.holeDraft);
          if (p.holeDraft?.closed) nodes.length = 0;
          const first = nodes[0];
          const sheet = s.sheets.find((v) => v.id === p.holeTarget!.sheetId)!;
          if (
            nodes.length >= 3 &&
            first &&
            screen(
              materialPoint(sheet, first.point, p.project.view.fold),
            ).distanceTo(new THREE.Vector2(e.clientX, e.clientY)) < 12
          ) {
            const d = penDraft(sheet.id, p.holeTarget.faceId, nodes, true);
            p.onSketch(d);
            p.onSketchFinish(d);
            return;
          }
          nodes.push({ point });
          holeGesture = { start: point, node: nodes.length - 1 };
          p.onSketch(penDraft(sheet.id, p.holeTarget.faceId, nodes));
        } else {
          holeGesture = { start: point };
          p.onSketch(
            dragDraft(
              p.holeTarget.sheetId,
              p.holeTarget.faceId,
              p.tool,
              point,
              point,
              p.radius,
            ),
          );
        }
        return;
      }
      if (drawingTools.includes(p.tool)) {
        const point = ground(e);
        if (!point) return;
        orbit.enabled = false;
        transform.enabled = false;
        renderer.domElement.setPointerCapture(e.pointerId);
        if (p.tool === "pen") {
          if (
            s.drawNodes.length >= 3 &&
            screen(
              new THREE.Vector3(
                s.drawNodes[0].point[0],
                0,
                s.drawNodes[0].point[1],
              ),
            ).distanceTo(new THREE.Vector2(e.clientX, e.clientY)) < 12
          ) {
            finish();
            return;
          }
          s.drawNodes.push({ point });
          penDrag = s.drawNodes.length - 1;
          p.onDrawing(s.drawNodes.length);
          drawPreview();
        } else {
          if (!s.drawStart) s.drawStart = point;
          s.drawEnd = point;
          drawPreview();
        }
        return;
      }
      if (p.selection.mode === "point" && p.tool === "move") {
        const paper = s.sheets.find((v) => v.id === p.selected);
        if (paper?.outlinePath)
          for (const v of p.selection.points)
            if (v.ring === 0) {
              const node = paper.outlinePath[v.index];
              for (const which of ["in", "out"] as const) {
                const q = node?.[which];
                if (
                  q &&
                  screen(
                    materialPoint(paper, q, p.project.view.fold),
                  ).distanceTo(new THREE.Vector2(e.clientX, e.clientY)) < 9
                ) {
                  handleDrag = {
                    index: v.index,
                    which,
                    sheet: structuredClone(paper),
                    frame: selectionFrame(
                      paper,
                      { ...p.selection, points: [v] },
                      p.project.view.fold,
                    ),
                  };
                  orbit.enabled = false;
                  transform.enabled = false;
                  renderer.domElement.setPointerCapture(e.pointerId);
                  return;
                }
              }
            }
      }
      const hit = ray.intersectObjects(handle.children, true)[0];
      if (hit) {
        const paper = s.sheets.find((v) => v.id === p.selected);
        if (paper) {
          special = {
            kind: hit.object.userData.kind,
            sheet: structuredClone(paper),
            angle:
              paper.creases.find((c) => c.id === p.selectedCrease)?.angle || 0,
            distance: 0,
          };
          orbit.enabled = false;
          transform.enabled = false;
          renderer.domElement.setPointerCapture(e.pointerId);
        }
      }
      if (
        !special &&
        !handleDrag &&
        !transform.axis &&
        !p.holeTarget &&
        p.selection.mode !== "face" &&
        ["select", "move", "rotate", "scale"].includes(p.tool)
      ) {
        entityBox = { start: [e.clientX, e.clientY], shift: e.shiftKey };
        orbit.enabled = false;
        transform.enabled = false;
        renderer.domElement.setPointerCapture(e.pointerId);
      }
    };
    const moveListener = (e: PointerEvent) => {
      const p = latest.current;
      if (objectGesture) {
        setRay(e);
        const pt = ray.ray.intersectPlane(
          objectGesture.plane,
          new THREE.Vector3(),
        );
        if (pt) {
          const d = pt.sub(objectGesture.start);
          objectGesture.outputs = objectGesture.originals.map((sh) => ({
            ...structuredClone(sh),
            position: new THREE.Vector3(...sh.position).add(d).toArray(),
          }));
          dispose(drawing);
          for (const sh of objectGesture.outputs) {
            const mesh = new THREE.Mesh(
              geometry(sh, p.project.view.fold),
              new THREE.MeshBasicMaterial({
                color: 0x3c88ed,
                side: THREE.DoubleSide,
                transparent: true,
                opacity: 0.55,
              }),
            );
            drawing.add(mesh);
          }
        }
        return;
      }
      if (entityBox) {
        const r = renderer.domElement.getBoundingClientRect(),
          a = entityBox.start;
        boxElement.hidden = false;
        Object.assign(boxElement.style, {
          left: Math.min(a[0], e.clientX) - r.left + "px",
          top: Math.min(a[1], e.clientY) - r.top + "px",
          width: Math.abs(e.clientX - a[0]) + "px",
          height: Math.abs(e.clientY - a[1]) + "px",
        });
        return;
      }
      if (batchNode) {
        const pt = holePoint(e);
        if (pt) p.onHoleNode(batchNode.id, batchNode.index, batchNode.side, pt);
        return;
      }
      if (batchGesture) {
        const pt = holePoint(e);
        if (pt) {
          batchGesture.moved ||=
            Math.hypot(
              pt[0] - batchGesture.start[0],
              pt[1] - batchGesture.start[1],
            ) > 0.2;
          batchGesture.point = pt;
          if (batchGesture.box) holePreviewRef.current();
          if (!batchGesture.box && batchGesture.moved)
            p.onHoleMove(
              [pt[0] - batchGesture.start[0], pt[1] - batchGesture.start[1]],
              false,
              batchGesture.copy,
            );
        }
        return;
      }
      if (p.holeTarget && holeGesture) {
        const point = holePoint(e);
        if (!point) return;
        if (p.tool === "pen") {
          const nodes = penNodes(p.holeDraft),
            n = nodes[holeGesture.node!];
          if (n) {
            n.out = point;
            n.in = [2 * n.point[0] - point[0], 2 * n.point[1] - point[1]];
            p.onSketch(
              penDraft(p.holeTarget.sheetId, p.holeTarget.faceId, nodes),
            );
          }
        } else
          p.onSketch(
            dragDraft(
              p.holeTarget.sheetId,
              p.holeTarget.faceId,
              p.tool,
              holeGesture.start,
              point,
              p.radius,
            ),
          );
        return;
      }
      if (
        e.buttons === 0 &&
        !transform.dragging &&
        !special &&
        !drawingTools.includes(p.tool)
      ) {
        const cursor = new THREE.Vector2(e.clientX, e.clientY);
        let best: { sheetId: string; id: string; d: number } | undefined;
        for (const edge of s.hoverEdges) {
          const a = screen(edge.a),
            b = screen(edge.b),
            ab = b.clone().sub(a),
            t = THREE.MathUtils.clamp(
              cursor.clone().sub(a).dot(ab) / Math.max(1e-9, ab.lengthSq()),
              0,
              1,
            ),
            d = a.addScaledVector(ab, t).distanceTo(cursor);
          if (d < 9 && edge.id && (!best || d < best.d))
            best = { sheetId: edge.sheetId, id: edge.id, d };
        }
        p.onHover(
          best ? { sheetId: best.sheetId, id: best.id, kind: "edge" } : null,
        );
      }
      if (handleDrag) {
        setRay(e);
        const point = new THREE.Vector3(),
          frame = handleDrag.frame,
          normal = new THREE.Vector3(0, 1, 0).transformDirection(frame),
          handlePlane = new THREE.Plane().setFromNormalAndCoplanarPoint(
            normal,
            new THREE.Vector3().setFromMatrixPosition(frame),
          );
        if (!ray.ray.intersectPlane(handlePlane, point)) return;
        const out = structuredClone(handleDrag.sheet),
          node = out.outlinePath![handleDrag.index];
        const v = point.applyMatrix4(frame.clone().invert());
        node[handleDrag.which] = [node.point[0] + v.x, node.point[1] + v.z];
        out.polygon[0] = flattenPath(out.outlinePath!);
        rebuildPreview(out);
        return;
      }
      if (special) {
        try {
          if (special.kind === "fold") {
            const angle = THREE.MathUtils.clamp(
                Math.round(special.angle + (down.y - e.clientY) * 0.6),
                0,
                180,
              ),
              out = structuredClone(special.sheet),
              c = out.creases.find((c) => c.id === p.selectedCrease);
            if (c) c.angle = angle;
            rebuildPreview(out);
            if (label.current) {
              label.current.hidden = false;
              label.current.textContent = `${angle}°`;
            }
          } else {
            const edge = p.selection.edges[0];
            special.distance = Math.max(
              0.1,
              p.snap && !e.shiftKey
                ? Math.round(((e.clientX - down.x) * 0.5) / p.snapStep) *
                    p.snapStep
                : (e.clientX - down.x) * 0.5,
            );
            if (edge) {
              const out = angledExtrude(
                special.sheet,
                edge,
                special.distance,
                p.extrudeAngle,
              );
              rebuildPreview(out.sheet);
              if (label.current) {
                label.current.hidden = false;
                label.current.textContent = `拉伸 ${special.distance} mm`;
              }
            }
          }
        } catch {}
        return;
      }
      if (drawingTools.includes(p.tool)) {
        const point = ground(e);
        if (!point) return;
        s.drawHover = point;
        if (p.tool === "pen") {
          if (
            penDrag >= 0 &&
            e.buttons === 1 &&
            Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4
          ) {
            const n = s.drawNodes[penDrag];
            n.out = point;
            n.in = [2 * n.point[0] - point[0], 2 * n.point[1] - point[1]];
          }
          drawPreview();
        } else if (s.drawStart) {
          s.drawEnd = point;
          drawPreview();
        }
      }
    };
    const upListener = (e: PointerEvent) => {
      const p = latest.current;
      if (
        e.button === 2 &&
        !e.shiftKey &&
        Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5
      ) {
        p.onContext(e.clientX, e.clientY);
        return;
      }
      if (objectGesture) {
        const g = objectGesture;
        objectGesture = null;
        dispose(drawing);
        orbit.enabled = true;
        transform.enabled = true;
        if (
          g.outputs.length &&
          Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4
        )
          p.onObjectsCommit(g.outputs, true);
        else pick(e);
        return;
      }
      if (entityBox) {
        const a = entityBox.start,
          b: V2 = [e.clientX, e.clientY],
          shift = entityBox.shift;
        entityBox = null;
        boxElement.hidden = true;
        orbit.enabled = true;
        transform.enabled = true;
        if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 5) {
          pick(e);
          return;
        }
        const projected = (sh: Sheet, point: V2): V2 => {
          const v = materialPoint(sh, point, p.project.view.fold).project(
              camera,
            ),
            rect = renderer.domElement.getBoundingClientRect();
          return v.z < -1 || v.z > 1
            ? [Infinity, Infinity]
            : [
                rect.left + ((v.x + 1) * rect.width) / 2,
                rect.top + ((1 - v.y) * rect.height) / 2,
              ];
        };
        const sh = s.sheets.find((sh) => sh.id === p.selected)!;
        const edges = edgeList(sh)
          .filter((v) =>
            segmentInBox(projected(sh, v.a), projected(sh, v.b), a, b),
          )
          .map((v) => v.ref);
        const points = vertices(sh)
          .filter((v) => inBox(projected(sh, v.point), a, b))
          .map((v) => v.ref);
        const objects = s.sheets
          .filter((sh) =>
            b[0] >= a[0]
              ? sh.polygon.flat().every((v) => inBox(projected(sh, v), a, b))
              : edgeList(sh).some((v) =>
                  segmentInBox(projected(sh, v.a), projected(sh, v.b), a, b),
                ),
          )
          .map((sh) => sh.id);
        p.onBoxSelect(sh.id, { objects, edges, points }, shift);
        return;
      }
      if (batchNode) {
        const pt = holePoint(e);
        if (pt)
          p.onHoleNode(batchNode.id, batchNode.index, batchNode.side, pt, true);
        batchNode = null;
        orbit.enabled = true;
        transform.enabled = true;
        return;
      }
      if (batchGesture) {
        const pt = holePoint(e),
          g = batchGesture;
        if (pt) {
          if (g.box) p.onHoleBox(g.start, pt, g.shift);
          else if (g.moved)
            p.onHoleMove(
              [pt[0] - g.start[0], pt[1] - g.start[1]],
              true,
              g.copy,
            );
        }
        batchGesture = null;
        holePreviewRef.current();
        orbit.enabled = true;
        transform.enabled = true;
        return;
      }
      if (p.holeTarget && drawingTools.includes(p.tool)) {
        if (holeGesture && p.tool !== "pen") p.onSketchFinish(p.holeDraft);
        holeGesture = null;
        return;
      }
      if (e.button !== 0) return;
      if (handleDrag) {
        const result = preview;
        handleDrag = null;
        preview = null;
        orbit.enabled = true;
        transform.enabled = true;
        if (result) {
          try {
            validateSheet(result);
            p.onCommit(result);
          } catch (e) {
            p.onError(String(e));
            refreshRef.current();
          }
        }
        return;
      }
      if (special) {
        const result = preview,
          kind = special.kind,
          distance = special.distance;
        special = null;
        preview = null;
        orbit.enabled = true;
        transform.enabled = true;
        if (result && kind === "fold") {
          const c = result.creases.find((c) => c.id === p.selectedCrease);
          if (c) p.onFold(c.angle);
        } else if (kind === "extend" && distance >= 0.1) p.onExtrude(distance);
        else refreshRef.current();
        if (label.current) label.current.hidden = true;
        return;
      }
      if (drawingTools.includes(p.tool)) {
        penDrag = -1;
        orbit.enabled = true;
        if (
          p.tool !== "pen" &&
          Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4
        )
          finish();
        return;
      }
      if (
        wasTransform ||
        transform.dragging ||
        e.altKey ||
        Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5
      )
        return;
      pick(e);
    };
    // Capture phase establishes selection/drawing intent before OrbitControls sees the event.
    renderer.domElement.addEventListener("pointerdown", downListener, true);
    const snapListener = (e: PointerEvent) => {
      const p = latest.current;
      transform.setTranslationSnap(p.snap && !e.shiftKey ? p.snapStep : null);
      transform.setRotationSnap(
        p.snap && !e.shiftKey ? THREE.MathUtils.degToRad(5) : null,
      );
      transform.setScaleSnap(p.snap && !e.shiftKey ? 0.05 : null);
    };
    renderer.domElement.addEventListener("pointermove", snapListener, true);
    renderer.domElement.addEventListener("pointermove", moveListener);
    const doubleClick = () => {
      if (!latest.current.holeTarget) latest.current.onEditHole();
    };
    renderer.domElement.addEventListener("dblclick", doubleClick);
    renderer.domElement.addEventListener("pointerup", upListener);
    renderer.domElement.addEventListener("pointercancel", cancel);
    const keyListener = (e: KeyboardEvent) => {
      if (
        latest.current.activeView === "net" &&
        !latest.current.holeTarget &&
        e.key !== "Escape"
      )
        return;
      if ((e.target as HTMLElement).closest("input,textarea,select")) return;
      if (e.key === "Escape") cancel();
      if (
        latest.current.holeTarget &&
        latest.current.tool === "pen" &&
        (e.key === "Enter" || e.key === "Backspace")
      ) {
        const p = latest.current,
          nodes = penNodes(p.holeDraft);
        if (e.key === "Backspace") {
          e.preventDefault();
          nodes.pop();
        }
        const d = penDraft(
          p.holeTarget!.sheetId,
          p.holeTarget!.faceId,
          nodes,
          e.key === "Enter" && nodes.length >= 3,
        );
        p.onSketch(d);
        if (d.closed) p.onSketchFinish(d);
        return;
      }
      if (e.key === "Enter" && drawingTools.includes(latest.current.tool))
        finish();
      if (
        e.key === "Backspace" &&
        latest.current.tool === "pen" &&
        s.drawNodes.length
      ) {
        e.preventDefault();
        s.drawNodes.pop();
        latest.current.onDrawing(s.drawNodes.length);
        drawPreview();
      }
    };
    window.addEventListener("keydown", keyListener);
    let frame = 0,
      last = performance.now(),
      count = 0;
    const animate = () => {
      frame = requestAnimationFrame(animate);
      orbit.update();
      if (latest.current.visible !== false) renderer.render(scene, camera);
      if (axes.current) {
        const visible =
          transform.enabled && ["move", "rotate"].includes(operationMode());
        axes.current.hidden = !visible;
        if (visible) {
          const factor =
            camera instanceof THREE.OrthographicCamera
              ? (((camera.top - camera.bottom) / camera.zoom) *
                  transform.size) /
                4
              : (camera.position.distanceTo(pivot.position) *
                  Math.min(
                    1.9 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)),
                    7,
                  ) *
                  transform.size) /
                4;
          [...axes.current.children].forEach((node, i) => {
            const dir = new THREE.Vector3().setComponent(i, 1);
            if (transform.space === "local")
              if (latest.current.tool !== "rotate")
                dir.applyQuaternion(pivot.quaternion);
            const at = dir
              .multiplyScalar(factor * 0.68)
              .add(pivot.position)
              .project(camera);
            const element = node as HTMLElement;
            element.style.left = ((at.x + 1) / 2) * el.clientWidth + "px";
            element.style.top = ((1 - at.y) / 2) * el.clientHeight + "px";
          });
        }
      }
      count++;
      const now = performance.now();
      if (now - last > 1000) {
        latest.current.onStats({
          fps: Math.round((count * 1000) / (now - last)),
          triangles: s.triangles,
        });
        count = 0;
        last = now;
      }
    };
    animate();
    return () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(transformFrame);
      ro.disconnect();
      window.removeEventListener("keydown", keyListener);
      orbit.dispose();
      transform.dispose();
      [paper, overlay, hoverOverlay, drawing, handle].forEach(dispose);
      grid.geometry.dispose();
      (grid.material as THREE.Material).dispose();
      renderer.dispose();
      boxElement.remove();
      renderer.domElement.remove();
      state.current = null;
    };
  }, []);
  const render = () => {
    const s = state.current;
    if (!s) return;
    const p = latest.current,
      first = !s.meshes.length;
    dispose(s.paper);
    dispose(s.overlay);
    dispose(s.handle);
    s.overlay.visible = true;
    s.meshes = [];
    s.triangles = 0;
    try {
      const assembly = resolveAssembly(p.project);
      s.sheets = assembly.sheets;
      s.hoverEdges = [];
      const warnings = [...assembly.warnings];
      for (const member of p.groupMembers || []) {
        const g = groupGeometry({ ...p.project, sheets: s.sheets }, member);
        if (!g) continue;
        const pos = (v: V2) => materialPoint(g.sheet, v, p.project.view.fold);
        for (const [a, b] of g.segments) {
          const l = fatLine(
            [...pos(a).toArray(), ...pos(b).toArray()],
            "#13a38e",
            4,
            false,
          );
          l.renderOrder = 28;
          s.overlay.add(l);
        }
        if (g.points.length) {
          const pts = new THREE.Points(
            new THREE.BufferGeometry().setFromPoints(g.points.map(pos)),
            new THREE.PointsMaterial({
              color: "#13a38e",
              size: 12,
              sizeAttenuation: false,
              depthTest: false,
            }),
          );
          pts.renderOrder = 28;
          s.overlay.add(pts);
        }
        if (g.face) {
          const vs = g.face.map((r) => r.map((v) => new THREE.Vector2(...v))),
            flat = g.face.flat();
          const arr = THREE.ShapeUtils.triangulateShape(
            vs[0],
            vs.slice(1),
          ).flatMap((t) => t.flatMap((i) => pos(flat[i]).toArray()));
          const mesh = new THREE.Mesh(
            new THREE.BufferGeometry().setAttribute(
              "position",
              new THREE.Float32BufferAttribute(arr, 3),
            ),
            new THREE.MeshBasicMaterial({
              color: "#13a38e",
              transparent: true,
              opacity: 0.25,
              side: THREE.DoubleSide,
              depthTest: false,
            }),
          );
          mesh.renderOrder = 27;
          s.overlay.add(mesh);
        }
      }
      for (const sheet of s.sheets) {
        s.hoverEdges.push(
          ...edgeList(sheet).map((e) => ({
            sheetId: sheet.id,
            id: e.ref.id,
            a: materialPoint(sheet, e.a, p.project.view.fold),
            b: materialPoint(sheet, e.b, p.project.view.fold),
          })),
        );
        const result = meshData(sheet, p.project.view.fold);
        warnings.push(...result.warnings);
        const g = geometry(sheet, p.project.view.fold),
          selected =
            sheet.id === p.selected ||
            (p.selection.mode === "object" &&
              !!p.selection.objects?.includes(sheet.id)),
          mesh = new THREE.Mesh(
            g,
            new THREE.MeshStandardMaterial({
              color: sheet.color,
              roughness: 0.88,
              metalness: 0,
              side: THREE.DoubleSide,
              transparent: p.transparent || p.displayMode === "wire",
              opacity:
                p.displayMode === "wire" ? 0.07 : p.transparent ? 0.38 : 1,
              depthWrite: p.displayMode !== "wire",
              polygonOffset: true,
              polygonOffsetFactor: 0,
              polygonOffsetUnits: 1,
            }),
          );
        mesh.userData.id = sheet.id;
        s.paper.add(mesh);
        s.meshes.push(mesh);
        s.triangles += result.data.indices.length / 3;
        // Draw each material boundary segment in its own folded panel.
        for (const panel of panels(sheet, p.project.view.fold).panels) {
          const matrix = sheetMatrix(sheet).multiply(panel.matrix);
          const points: number[] = [];
          for (const r of panel.polygon)
            r.forEach((a, i) => {
              const b = r[(i + 1) % r.length];
              points.push(
                ...new THREE.Vector3(a[0], 0, a[1])
                  .applyMatrix4(matrix)
                  .toArray(),
                ...new THREE.Vector3(b[0], 0, b[1])
                  .applyMatrix4(matrix)
                  .toArray(),
              );
            });
          const boundary = fatLine(
            points,
            selected && p.selection.mode === "object" ? "#dd841c" : "#485568",
            selected ? 1.8 : 1.35,
            p.displayMode !== "wire",
          );
          boundary.visible = p.displayMode !== "solid" || selected;
          boundary.userData.paperLine = sheet.id;
          s.paper.add(boundary);
        }
        if (selected) {
          const selection = p.selection;
          const panelSet = panels(sheet, p.project.view.fold).panels;
          if (
            selection.mode === "face" &&
            selection.face !== null &&
            panelSet[selection.face]
          ) {
            const panel = panelSet[selection.face],
              tmp = { ...sheet, polygon: panel.polygon, creases: [] } as Sheet;
            const g = geometry(tmp, 0);
            const matrix = sheetMatrix(sheet)
              .multiply(panel.matrix)
              .multiply(sheetMatrix(sheet).invert());
            g.applyMatrix4(matrix);
            const face = new THREE.Mesh(
              g,
              new THREE.MeshBasicMaterial({
                color: "#eeab64",
                transparent: true,
                opacity: 0.25,
                side: THREE.DoubleSide,
                depthTest: false,
              }),
            );
            s.overlay.add(face);
          }
          if (selection.mode === "point") {
            for (const v of vertices(sheet)) {
              const chosen = selection.points.some((r) => sameRef(r, v.ref)),
                g = new THREE.BufferGeometry().setFromPoints([
                  materialPoint(sheet, v.point, p.project.view.fold),
                ]);
              const points = new THREE.Points(
                g,
                new THREE.PointsMaterial({
                  color: chosen ? colors.selected : "#697d9b",
                  size: chosen ? 10 : 7,
                  sizeAttenuation: false,
                  depthTest: false,
                }),
              );
              points.renderOrder = 25;
              s.overlay.add(points);
              if (chosen && v.ref.ring === 0 && sheet.outlinePath) {
                const n = sheet.outlinePath[v.ref.index];
                for (const pt of [n.in, n.out])
                  if (pt) {
                    const pos = materialPoint(sheet, pt, p.project.view.fold),
                      geo = new THREE.BufferGeometry().setFromPoints([
                        materialPoint(sheet, n.point, p.project.view.fold),
                        pos,
                      ]);
                    s.overlay.add(
                      new THREE.Line(
                        geo,
                        new THREE.LineBasicMaterial({
                          color: "#819ec9",
                          depthTest: false,
                        }),
                      ),
                    );
                    s.overlay.add(
                      new THREE.Points(
                        new THREE.BufferGeometry().setFromPoints([pos]),
                        new THREE.PointsMaterial({
                          color: "#548bea",
                          size: 7,
                          sizeAttenuation: false,
                          depthTest: false,
                        }),
                      ),
                    );
                  }
              }
            }
          }
          const edgePoints = edgeList(sheet).filter((e) =>
            selection.edges.some((r) => sameRef(r, e.ref)),
          );
          for (const edge of edgePoints) {
            const obj = fatLine(
              [
                ...materialPoint(sheet, edge.a, p.project.view.fold).toArray(),
                ...materialPoint(sheet, edge.b, p.project.view.fold).toArray(),
              ],
              "#f28a19",
              4,
              false,
            );
            obj.renderOrder = 22;
            s.overlay.add(obj);
          }
        }
        for (const cut of sheet.cuts || []) {
          const obj = fatLine(
            [
              ...materialPoint(sheet, cut.a, p.project.view.fold).toArray(),
              ...materialPoint(sheet, cut.b, p.project.view.fold).toArray(),
            ],
            "#8e44ad",
            2,
            false,
          );
          obj.renderOrder = 22;
          s.overlay.add(obj);
        }
        for (const c of sheet.creases)
          for (const [a, b] of sheetCreaseSegments(sheet, c)) {
            const obj = fatLine(
              [
                ...materialPoint(sheet, a, p.project.view.fold).toArray(),
                ...materialPoint(sheet, b, p.project.view.fold).toArray(),
              ],
              c.id === p.selectedCrease
                ? "#ed8314"
                : c.direction === "valley"
                  ? "#2165bd"
                  : "#8b419f",
              c.id === p.selectedCrease ? 3 : 1.8,
              !(
                p.transparent ||
                p.displayMode === "wire" ||
                c.id === p.selectedCrease
              ),
            );
            obj.material.dashed = true;
            obj.material.dashSize = 3;
            obj.material.gapSize = 2;
            obj.computeLineDistances();
            obj.userData.paperLine = sheet.id;
            s.paper.add(obj);
          }
      }
      p.onWarnings([...new Set(warnings)]);
      if (first) fit("iso");
      const sheet = s.sheets.find((v) => v.id === p.selected),
        has =
          sheet &&
          (p.selection.mode === "object" ||
            (p.selection.mode === "point" && p.selection.points.length) ||
            (p.selection.mode === "edge" && p.selection.edges.length) ||
            (p.selection.mode === "face" && p.selection.face !== null));
      s.transform.detach();
      s.transform.enabled = false;
      const linked = p.tool === "fold" && p.linkedFold;
      let control: ReturnType<typeof foldControl> | undefined;
      if (linked && sheet)
        try {
          control = foldControl(sheet, p.selection, p.project.view.fold);
        } catch {}
      if (
        sheet &&
        has &&
        (p.selection.mode !== "object" || p.selection.objects?.length !== 0) &&
        (["move", "rotate", "scale"].includes(p.tool) || (linked && !!control))
      ) {
        const matrix = selectionFrame(sheet, p.selection, p.project.view.fold);
        s.pivot.position.setFromMatrixPosition(matrix);
        if (control) s.pivot.position.copy(control.pivot);
        s.pivot.quaternion.setFromRotationMatrix(matrix);
        s.pivot.scale.set(1, 1, 1);
        s.transform.setMode(
          p.tool === "move"
            ? "translate"
            : p.tool === "rotate" || linked
              ? "rotate"
              : "scale",
        );
        s.transform.setSpace(
          p.tool === "rotate" ||
            linked ||
            (p.selection.mode === "object" && p.tool === "move")
            ? "world"
            : "local",
        );
        s.transform.showX = true;
        s.transform.showY =
          p.tool === "move" ||
          p.tool === "rotate" ||
          linked ||
          p.selection.mode === "object";
        s.transform.showZ = true;
        s.transform.setTranslationSnap(p.snap ? p.snapStep : null);
        s.transform.setRotationSnap(
          p.snap ? THREE.MathUtils.degToRad(5) : null,
        );
        s.transform.setScaleSnap(p.snap ? 0.05 : null);
        s.transform.attach(s.pivot);
        s.transform.enabled = true;
      }
      if (sheet && p.tool === "fold" && !p.linkedFold && p.selectedCrease) {
        const c = sheet.creases.find((v) => v.id === p.selectedCrease);
        if (c) {
          const segments = sheetCreaseSegments(sheet, c);
          if (segments.length) {
            const [a, b] = segments[0],
              pa = materialPoint(sheet, a, p.project.view.fold),
              pb = materialPoint(sheet, b, p.project.view.fold),
              mid = pa.clone().add(pb).multiplyScalar(0.5),
              axis = pb.clone().sub(pa).normalize(),
              radius = Math.max(12, Math.min(35, pa.distanceTo(pb) / 3));
            const ring = new THREE.Mesh(
              new THREE.TorusGeometry(radius, 1, 8, 64),
              new THREE.MeshBasicMaterial({
                color: "#e99e4e",
                depthTest: false,
              }),
            );
            ring.quaternion.setFromUnitVectors(
              new THREE.Vector3(0, 0, 1),
              axis,
            );
            ring.position.copy(mid);
            ring.userData.kind = "fold";
            ring.renderOrder = 30;
            s.handle.add(ring);
          }
        }
      }
      if (
        sheet &&
        p.tool === "extend" &&
        p.selection.edges[0]?.kind === "boundary"
      ) {
        const edge = p.selection.edges[0],
          r =
            edge.ring === 0 && sheet.outlinePath
              ? sheet.outlinePath.map((n) => n.point)
              : sheet.polygon[edge.ring],
          a = r[edge.index],
          b = r[(edge.index + 1) % r.length],
          m: V2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        const direction = new THREE.Vector2(
          b[1] - a[1],
          a[0] - b[0],
        ).normalize();
        const base = materialPoint(sheet, m, p.project.view.fold),
          d = materialPoint(
            sheet,
            [m[0] + direction.x * 10, m[1] + direction.y * 10],
            p.project.view.fold,
          )
            .sub(base)
            .normalize(),
          arrow = new THREE.ArrowHelper(d, base, 40, "#eaa14d", 8, 5);
        arrow.cone.userData.kind = "extend";
        arrow.line.userData.kind = "extend";
        s.handle.add(arrow);
      }
      if (p.draft.length) {
        const points = p.draft.map((v) =>
          sheet
            ? materialPoint(sheet, v, p.project.view.fold)
            : new THREE.Vector3(v[0], 0, v[1]),
        );
        s.overlay.add(
          new THREE.Line(
            new THREE.BufferGeometry().setFromPoints(points),
            new THREE.LineBasicMaterial({ color: "#3f7ce6", depthTest: false }),
          ),
        );
        for (const pt of points)
          s.overlay.add(
            new THREE.Points(
              new THREE.BufferGeometry().setFromPoints([pt]),
              new THREE.PointsMaterial({
                color: "#397be8",
                size: 8,
                sizeAttenuation: false,
                depthTest: false,
              }),
            ),
          );
      }
    } catch (e) {
      p.onError(String(e));
    }
  };
  refreshRef.current = render;
  useEffect(
    () => render(),
    [
      props.project.sheets,
      props.project.view.fold,
      props.project.attachments,
      props.selected,
      props.groupMembers,
      props.selection,
      props.selectedCrease,
      props.tool,
      props.linkedFold,
      props.transparent,
      props.displayMode,
      props.snap,
      props.snapStep,
      props.draft,
    ],
  );
  useEffect(() => {
    cancelRef.current();
  }, [
    props.tool,
    props.linkedFold,
    props.selected,
    props.selection,
    props.project.updated,
  ]);
  useEffect(() => {
    holePreviewRef.current();
  }, [
    props.holeDraft,
    props.holeOverlays,
    props.holeTarget,
    props.project.sheets,
    props.project.view.fold,
  ]);
  useEffect(() => {
    const s = state.current;
    if (!s) return;
    dispose(s.hoverOverlay);
    const h = props.hover,
      sheet = h && props.project.sheets.find((v) => v.id === h.sheetId);
    if (sheet)
      for (const e of edgeList(sheet).filter((e) => e.ref.id === h.id)) {
        const l = fatLine(
          [
            ...materialPoint(sheet, e.a, props.project.view.fold).toArray(),
            ...materialPoint(sheet, e.b, props.project.view.fold).toArray(),
          ],
          "#80a6d6",
          2,
          false,
        );
        l.renderOrder = 21;
        s.hoverOverlay.add(l);
      }
  }, [props.hover, props.project.sheets, props.project.view.fold]);
  return (
    <div
      className={`scene-host cursor-${props.tool}`}
      ref={host}
      aria-label="三维纸结构工作区"
    >
      <div ref={axes} className="gizmo-labels" hidden>
        <span className="axis-x">X</span>
        <span className="axis-y">Y</span>
        <span className="axis-z">Z</span>
      </div>
      <div ref={label} hidden className="gesture-label" />
    </div>
  );
});
