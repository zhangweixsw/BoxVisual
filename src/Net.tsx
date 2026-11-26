import { groupGeometry, type GroupMember } from "./groups";
import type { NetLineRef } from "./netLines";
import { netOrigin, toNet, fromNet, netBounds } from "./netLayout";
import {
  paperDimensions,
  layoutDimensions,
  selectionPosition,
  dimensionNumber,
  type NetDimension,
} from "./netDimensions";
import { constraintGeometry } from "./placement";
import { inBox, segmentInBox, type BoxSelection } from "./boxSelection";
import type { HoleOverlay } from "./HoleBatchPanel";
import {
  forwardRef,
  useImperativeHandle,
  useEffect,
  useRef,
  useState,
  useMemo,
} from "react";
import {
  bounds,
  type Project,
  type V2,
  type Selection,
  type Tool,
  type Sheet,
} from "./model";
import type { NetCamera, HoleDraft, EntityRef } from "./cadTypes";
import {
  sheetCreaseSegments,
  creaseSegments,
  nearestEdge,
  contains,
} from "./geometry";
import { sheetPath, polygonPath } from "./export";
import { vertices, edgeList, sameRef, validateSheet } from "./editor";
import { faceEntities, holeShape, holeDraftError } from "./cad";
import { dragDraft, penNodes, penDraft, sketchTools } from "./holeSketch";
export interface NetHandle {
  selectLines: (refs: NetLineRef[]) => void;
  deleteLines: () => boolean;
  fit: () => void;
  focus: () => void;
  finishDrawing: () => void;
}
interface Props {
  groupMembers?: GroupMember[];
  onLineSelection?: (refs: NetLineRef[]) => void;
  onDeleteLines: (refs: NetLineRef[]) => boolean;
  showLengths: boolean;
  showAngles: boolean;
  onDimension: (dimension: NetDimension, value: number) => Promise<boolean>;
  onContext: (x: number, y: number) => void;
  active: boolean;
  project: Project;
  selected: string;
  crease: string | null;
  onPick: (id: string, p: V2, shift?: boolean, tolerance?: number) => void;
  draft: V2[];
  selection: Selection;
  onCamera: (id: string, camera: NetCamera) => void;
  onActive: () => void;
  hover: EntityRef | null;
  onHover: (ref: EntityRef | null) => void;
  tool: Tool;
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
  onObjectDrag: (id: string, delta: V2, copy: boolean) => void;
  onCreate: (sheet: Sheet) => void;
  onError: (message: string) => void;
  onDrawing: (count: number) => void;
  onHoleBox: (a: V2, b: V2, shift?: boolean) => void;
  onSketch: (draft: HoleDraft | null) => void;
  radius: number;
}
export default forwardRef<NetHandle, Props>(function Net(
  {
    groupMembers = [],
    onLineSelection,
    onDeleteLines,
    showLengths,
    showAngles,
    onDimension,
    project,
    onContext,
    active,
    selected,
    crease,
    onPick,
    draft,
    selection,
    onCamera,
    onActive,
    hover,
    onHover,
    tool,
    holeTarget,
    holeDraft,
    onHoleNode,
    onEditHole,
    holeOverlays,
    onHolePick,
    onHoleMove,
    onBoxSelect,
    onObjectDrag,
    onCreate,
    onError,
    onDrawing,
    onHoleBox,
    onSketchFinish,
    onSketch,
    radius,
  },
  ref,
) {
  const [lineMode, setLineMode] = useState(false),
    [lineKind, setLineKind] = useState("all"),
    [lineSelection, setLineSelection] = useState<NetLineRef[]>([]),
    [lineBox, setLineBox] = useState<{ a: V2; b: V2 } | null>(null);
  useEffect(() => {
    onLineSelection?.(lineMode ? lineSelection : []);
  }, [lineMode, lineSelection]);
  const lineGesture = useRef<{
    start: V2;
    client: V2;
    shift: boolean;
    alt: boolean;
  } | null>(null);
  const equalLine = (a: NetLineRef, b: NetLineRef) =>
    a.sheetId === b.sheetId && a.kind === b.kind && a.id === b.id;
  const availableLines = project.sheets.flatMap((sh) => [
    ...sh.creases.flatMap((cr) =>
      sheetCreaseSegments(sh, cr).map(([a, b]) => ({
        ref: { sheetId: sh.id, kind: "crease", id: cr.id } as NetLineRef,
        a: toNet(sh, a),
        b: toNet(sh, b),
      })),
    ),
    ...(sh.cuts || []).map((c) => ({
      ref: { sheetId: sh.id, kind: "cut", id: c.id } as NetLineRef,
      a: toNet(sh, c.a),
      b: toNet(sh, c.b),
    })),
  ]);
  const visibleLines = availableLines.filter(
    (l) => lineKind === "all" || l.ref.kind === lineKind,
  );
  useEffect(() => {
    setLineSelection((old) =>
      old.filter((r) => availableLines.some((l) => equalLine(r, l.ref))),
    );
  }, [project.updated, project.sheets]);
  useEffect(() => {
    if (!lineMode) return;
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        lineGesture.current = null;
        setLineBox(null);
        setLineSelection([]);
      }
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [lineMode]);
  const deleteLines = () => {
    if (!lineMode || holeTarget) return false;
    if (!lineSelection.length) {
      onError("请先点击或框选折线、内部切线；外轮廓不能直接删除");
      return true;
    }
    if (onDeleteLines(lineSelection)) setLineSelection([]);
    return true;
  };
  const [dimensionEdit, setDimensionEdit] = useState<{
    dimension: NetDimension;
    text: string;
    x: number;
    y: number;
    error?: string;
    busy?: boolean;
  } | null>(null);
  const startDimension = (dimension: NetDimension, x: number, y: number) =>
    setDimensionEdit({
      dimension: {
        ...dimension,
        revision: project.updated,
        selection: structuredClone(selection),
      },
      text: dimensionNumber(dimension.value),
      x: Math.max(8, Math.min(window.innerWidth - 276, x)),
      y: Math.max(8, Math.min(window.innerHeight - 290, y)),
    });
  const dimensionEditingAllowed =
    !holeTarget &&
    !sketchTools.includes(tool) &&
    !["crease", "cut", "hole"].includes(tool);
  const submitDimension = async () => {
    if (!dimensionEdit || dimensionEdit.busy) return;
    const value = Number(dimensionEdit.text.trim());
    if (!dimensionEdit.text.trim() || !Number.isFinite(value)) {
      setDimensionEdit({ ...dimensionEdit, error: "请输入有效数值" });
      return;
    }
    setDimensionEdit({ ...dimensionEdit, busy: true, error: undefined });
    try {
      if (await onDimension(dimensionEdit.dimension, value))
        setDimensionEdit(null);
      else
        setDimensionEdit({
          ...dimensionEdit,
          error: "未应用，请检查当前草图或尺寸约束",
        });
    } catch (e) {
      setDimensionEdit({ ...dimensionEdit, error: (e as Error).message });
    }
  };
  const svg = useRef<SVGSVGElement>(null),
    host = useRef<HTMLDivElement>(null),
    sheet = project.sheets.find((s) => s.id === selected) || project.sheets[0],
    b = bounds(sheet.polygon),
    origin = netOrigin(sheet),
    sceneBounds = netBounds(project.sheets),
    size = useRef({ width: 500, height: 200 }),
    [camera, setCamera] = useState<NetCamera | undefined>(
      project.view.netCamera,
    );
  const camRef = useRef(camera);
  const dimensionItems = useMemo(
    () =>
      project.sheets.map((sh) => ({
        sheet: sh,
        items: paperDimensions(
          project,
          sh,
          sh.id === selected ? selection : undefined,
        ),
      })),
    [project.sheets, project.parameters, selection, selected],
  );
  camRef.current = camera;
  const latest = useRef({ holeDraft, tool, holeTarget });
  latest.current = { holeDraft, tool, holeTarget };
  const holeNodeDrag = useRef<{
    id: string;
    index: number;
    side: "point" | "in" | "out";
  } | null>(null);
  const holeGesture = useRef<{
      start: V2;
      box: boolean;
      copy: boolean;
      shift: boolean;
      moved: boolean;
    } | null>(null),
    [holeBox, setHoleBox] = useState<{ a: V2; b: V2 } | null>(null);
  const entityGesture = useRef<{
    start: V2;
    screen: V2;
    copy: boolean;
    move?: boolean;
    sheetId?: string;
    shift: boolean;
    moved: boolean;
  } | null>(null);
  const [copyOffset, setCopyOffset] = useState<V2 | null>(null);
  const pan = useRef<{ x: number; y: number; camera: NetCamera } | null>(null),
    draw = useRef<{ start: V2; node?: number; free?: boolean } | null>(null),
    suppressed = useRef(false);
  const [freeDraft, setFreeDraft] = useState<HoleDraft | null>(null),
    freeRef = useRef(freeDraft);
  freeRef.current = freeDraft;
  const setFree = (d: HoleDraft | null) => {
    if (d?.profile.kind === "rounded")
      d = {
        ...d,
        profile: {
          ...d.profile,
          radius: Math.min(
            d.profile.radius,
            d.profile.width / 2,
            d.profile.height / 2,
          ),
        },
      };
    freeRef.current = d;
    setFreeDraft(d);
    onDrawing(d?.profile.kind === "pen" ? d.profile.nodes?.length || 0 : 0);
  };
  const finishFree = (d = freeRef.current) => {
    if (!d) return;
    try {
      if (d.profile.kind === "pen" && (d.profile.nodes?.length || 0) < 3)
        throw Error("钢笔至少需要 3 个节点");
      const sh = holeShape(d.profile, [0, 0]);
      validateSheet(sh);
      sh.netPosition = [...d.center];
      sh.position = [d.center[0], 0, d.center[1]];
      onCreate(sh);
      setFree(null);
      draw.current = null;
    } catch (e) {
      onError((e as Error).message);
    }
  };
  useEffect(() => {
    if (!sketchTools.includes(tool)) {
      setFree(null);
      draw.current = null;
    }
  }, [tool]);
  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (
        freeRef.current &&
        active &&
        !(e.target as Element).closest("input,textarea,select")
      ) {
        if (e.key === "Enter") {
          e.preventDefault();
          e.stopImmediatePropagation();
          finishFree();
          return;
        }
        if (e.key === "Backspace" && freeRef.current.profile.kind === "pen") {
          e.preventDefault();
          e.stopImmediatePropagation();
          const nodes = penNodes(freeRef.current);
          nodes.pop();
          setFree(nodes.length ? penDraft("", "", nodes) : null);
          return;
        }
      }
      if (
        document.querySelector(".dieline-editor") ||
        e.key !== "Escape" ||
        (e.target as Element).closest("input,textarea,select")
      )
        return;
      if (holeGesture.current?.moved && !holeGesture.current.box)
        onHoleMove([0, 0], true, holeGesture.current.copy, true);
      setFree(null);
      setCopyOffset(null);
      holeGesture.current = null;
      entityGesture.current = null;
      setHoleBox(null);
      pan.current = null;
      draw.current = null;
      suppressed.current = true;
    };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, [onHoleMove]);
  const fitCamera = (): NetCamera => ({
    center: [
      sceneBounds.x + sceneBounds.w / 2,
      sceneBounds.y + sceneBounds.h / 2,
    ],
    scale:
      Math.max(
        Math.max(10, sceneBounds.w) / Math.max(1, size.current.width),
        Math.max(10, sceneBounds.h) / Math.max(1, size.current.height),
      ) * 1.15,
    manual: false,
  });
  const update = (c: NetCamera) => {
    setCamera(c);
    camRef.current = c;
    onCamera("workspace", c);
  };
  useEffect(() => {
    setCamera(
      project.view.netCamera?.manual ? project.view.netCamera : fitCamera(),
    );
  }, [project.view.netCamera]);
  useEffect(() => {
    const ro = new ResizeObserver((entries) => {
      const r = entries[0].contentRect;
      if (!r.width || !r.height) return;
      size.current = { width: r.width, height: r.height };
      setCamera((c) => (c?.manual ? { ...c } : fitCamera()));
    });
    if (host.current) ro.observe(host.current);
    return () => ro.disconnect();
  }, [sceneBounds.w, sceneBounds.h, sceneBounds.x, sceneBounds.y]);
  useImperativeHandle(ref, () => ({
    selectLines: (refs) => {
      setLineMode(true);
      setLineSelection(refs);
    },
    deleteLines,
    fit: () => update(fitCamera()),
    finishDrawing: () => finishFree(),
    focus: () => {
      const points =
        selection.mode === "face" && selection.face !== null
          ? faceEntities(sheet)[selection.face]?.polygon[0] || []
          : selection.mode === "point"
            ? vertices(sheet)
                .filter((v) => selection.points.some((r) => sameRef(r, v.ref)))
                .map((v) => v.point)
            : edgeList(sheet)
                .filter((v) => selection.edges.some((r) => sameRef(r, v.ref)))
                .flatMap((v) => [v.a, v.b]);
      if (
        !points.length &&
        (selection.mode !== "object" || selection.objects?.length === 0)
      ) {
        update(fitCamera());
        return;
      }
      const box =
        selection.mode === "object"
          ? netBounds(
              project.sheets.filter((s) =>
                (selection.objects || [sheet.id]).includes(s.id),
              ),
            )
          : bounds([points.map((v) => toNet(sheet, v))]);
      update({
        center: [box.x + box.w / 2, box.y + box.h / 2],
        scale:
          Math.max(
            Math.max(box.w, 20) / size.current.width,
            Math.max(box.h, 20) / size.current.height,
          ) * 1.5,
        manual: true,
      });
    },
  }));
  const c = camera || fitCamera(),
    w = size.current.width * c.scale,
    h = size.current.height * c.scale;
  const worldPoint = (e: { clientX: number; clientY: number }): V2 => {
    const m = svg.current!.getScreenCTM();
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m!.inverse());
    return [p.x, p.y];
  };
  const point = (e: { clientX: number; clientY: number }): V2 =>
    fromNet(sheet, worldPoint(e));
  const hitSheet = (e: { clientX: number; clientY: number }) => {
    const w = worldPoint(e);
    const ordered = [
      sheet,
      ...project.sheets.filter((s) => s.id !== sheet.id).reverse(),
    ];
    const candidates = ordered.map((s) => {
      const p = fromNet(s, w),
        edge = edgeList(s).reduce(
          (best, e) => Math.min(best, nearestEdge(p, [e.a, e.b]).distance),
          Infinity,
        ),
        vertex = vertices(s).reduce(
          (best, v) =>
            Math.min(best, Math.hypot(p[0] - v.point[0], p[1] - v.point[1])),
          Infinity,
        );
      return { s, p, edge, vertex };
    });
    if (selection.mode === "edge" || selection.mode === "point") {
      const key = selection.mode === "edge" ? "edge" : "vertex",
        near = [...candidates].sort((a, b) => a[key] - b[key])[0];
      if (near && near[key] < c.scale * 8) return near.s;
    }
    const material = candidates.find((v) => contains(v.p, v.s.polygon));
    if (material) return material.s;
    const near = [...candidates].sort((a, b) => a.edge - b.edge)[0];
    return near && near.edge < c.scale * 8 ? near.s : undefined;
  };
  useEffect(() => {
    const el = host.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      onActive();
      const r = el.getBoundingClientRect(),
        old = camRef.current || fitCamera(),
        x = e.clientX - r.left,
        y = e.clientY - r.top,
        scale = Math.max(
          0.0001,
          Math.min(1000, old.scale * Math.exp(e.deltaY * 0.0015)),
        ),
        world: V2 = [
          old.center[0] + (x - r.width / 2) * old.scale,
          old.center[1] + (y - r.height / 2) * old.scale,
        ];
      update({
        center: [
          world[0] - (x - r.width / 2) * scale,
          world[1] - (y - r.height / 2) * scale,
        ],
        scale,
        manual: true,
      });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [sheet.id, b.x, b.y, b.w, b.h]);
  let preview: ReturnType<typeof holeShape> | undefined,
    error: string | undefined;
  if (holeDraft && holeDraft.sheetId === sheet.id && holeDraft.closed) {
    try {
      preview = holeShape(holeDraft.profile, holeDraft.center);
      error = holeDraftError(sheet, holeDraft);
    } catch (e) {
      error = String(e);
    }
  }
  return (
    <div
      className="net-stage"
      ref={host}
      onPointerEnter={onActive}
      onContextMenu={(e) => {
        e.preventDefault();
        if (!e.shiftKey && !holeTarget) onContext(e.clientX, e.clientY);
      }}
    >
      <div className="net-line-toolbar">
        <button
          aria-pressed={lineMode}
          disabled={!!holeTarget}
          onClick={() => {
            setLineMode((v) => !v);
            setLineSelection([]);
            setLineBox(null);
            lineGesture.current = null;
          }}
        >
          线条编辑
        </button>
        {lineMode && (
          <>
            <select
              aria-label="展开图线条类型"
              value={lineKind}
              onChange={(e) => setLineKind(e.target.value)}
            >
              <option value="all">折线与内部切线</option>
              <option value="crease">仅折线</option>
              <option value="cut">仅内部切线</option>
            </select>
            <button disabled={!lineSelection.length} onClick={deleteLines}>
              删除选中线 ({lineSelection.length})
            </button>
            <span>Shift 多选 · 拖动框选 · Delete 删除 · Ctrl 减选</span>
          </>
        )}
      </div>
      <svg
        ref={svg}
        className="net-svg"
        tabIndex={lineMode ? 0 : -1}
        viewBox={`${c.center[0] - w / 2} ${c.center[1] - h / 2} ${w} ${h}`}
        preserveAspectRatio="none"
        role="img"
        aria-label="可编辑二维展开图"
        onDoubleClick={() => {
          if (!holeTarget) onEditHole();
        }}
        onPointerDown={(e) => {
          onActive();
          suppressed.current = false;
          if (lineMode && !holeTarget && e.button === 0 && !e.altKey) {
            e.currentTarget.focus();
            lineGesture.current = {
              start: worldPoint(e),
              client: [e.clientX, e.clientY],
              shift: e.shiftKey,
              alt: e.ctrlKey || e.metaKey,
            };
            setLineBox(null);
            suppressed.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            return;
          }
          if (e.button === 1 || (e.button === 2 && e.shiftKey)) {
            e.preventDefault();
            pan.current = {
              x: e.clientX,
              y: e.clientY,
              camera: camRef.current || fitCamera(),
            };
            e.currentTarget.setPointerCapture(e.pointerId);
            suppressed.current = true;
            return;
          }
          if (e.button !== 0) return;
          e.preventDefault();
          if (!holeTarget && sketchTools.includes(tool)) {
            e.currentTarget.setPointerCapture(e.pointerId);
            suppressed.current = true;
            const p = worldPoint(e);
            if (tool === "pen") {
              const nodes = penNodes(freeRef.current);
              if (
                nodes.length >= 3 &&
                Math.hypot(p[0] - nodes[0].point[0], p[1] - nodes[0].point[1]) <
                  c.scale * 10
              ) {
                finishFree(penDraft("", "", nodes, true));
                return;
              }
              nodes.push({ point: p });
              draw.current = { start: p, node: nodes.length - 1, free: true };
              setFree(penDraft("", "", nodes));
            } else {
              draw.current = { start: p, free: true };
              setFree(dragDraft("", "", tool, p, p, radius));
            }
            return;
          }
          if (
            !holeTarget &&
            ["select", "move", "rotate", "scale"].includes(tool)
          ) {
            const hit = hitSheet(e);
            const local = hit && fromNet(hit, worldPoint(e));
            // Inside a 2D shape, dragging translates the whole paper even in
            // component modes. Keep the edge/point hit zone for component picks.
            const interior =
              !!hit &&
              !!local &&
              contains(local, hit.polygon) &&
              edgeList(hit).every(
                (edge) =>
                  nearestEdge(local, [edge.a, edge.b]).distance > c.scale * 8,
              );
            if (selection.mode === "face" && !interior) return;
            entityGesture.current = {
              sheetId: hit?.id,
              move:
                !!hit &&
                (selection.mode === "object" || interior) &&
                !e.shiftKey,
              copy:
                e.altKey && !!hit && (selection.mode === "object" || interior),
              start: point(e),
              screen: [e.clientX, e.clientY],
              shift: e.shiftKey,
              moved: false,
            };
            e.currentTarget.setPointerCapture(e.pointerId);
            return;
          }
          const node = (e.target as Element).closest(
            "[data-hole-node]",
          ) as SVGElement | null;
          if (node && !e.altKey) {
            holeNodeDrag.current = {
              id: node.dataset.holeId!,
              index: Number(node.dataset.index),
              side: node.dataset.side as "point" | "in" | "out",
            };
            suppressed.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            return;
          }
          if (holeTarget && (!sketchTools.includes(tool) || e.altKey)) {
            const p = point(e),
              hit = [...holeOverlays]
                .reverse()
                .find(
                  (h) =>
                    contains(p, h.shape.polygon) ||
                    nearestEdge(p, h.shape.polygon[0]).distance < c.scale * 8,
                );
            if (hit) onHolePick(hit.id, e.shiftKey);
            holeGesture.current = {
              start: p,
              box: !hit,
              copy: e.altKey,
              shift: e.shiftKey,
              moved: false,
            };
            suppressed.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            return;
          }
          if (
            holeTarget &&
            holeTarget.sheetId === sheet.id &&
            sketchTools.includes(tool)
          ) {
            e.currentTarget.setPointerCapture(e.pointerId);
            suppressed.current = true;
            const p = point(e);
            if (tool === "pen") {
              const nodes = penNodes(holeDraft);
              if (holeDraft?.closed) nodes.length = 0;
              if (
                nodes.length >= 3 &&
                Math.hypot(p[0] - nodes[0].point[0], p[1] - nodes[0].point[1]) <
                  c.scale * 10
              ) {
                const d = penDraft(sheet.id, holeTarget.faceId, nodes, true);
                onSketch(d);
                onSketchFinish(d);
                return;
              }
              nodes.push({ point: p });
              draw.current = { start: p, node: nodes.length - 1 };
              onSketch(penDraft(sheet.id, holeTarget.faceId, nodes));
            } else {
              draw.current = { start: p };
              onSketch(
                dragDraft(sheet.id, holeTarget.faceId, tool, p, p, radius),
              );
            }
          }
        }}
        onPointerMove={(e) => {
          if (lineGesture.current) {
            setLineBox({ a: lineGesture.current.start, b: worldPoint(e) });
            return;
          }
          if (pan.current) {
            const g = pan.current;
            update({
              ...g.camera,
              center: [
                g.camera.center[0] - (e.clientX - g.x) * g.camera.scale,
                g.camera.center[1] - (e.clientY - g.y) * g.camera.scale,
              ],
              manual: true,
            });
            return;
          }
          if (draw.current?.free) {
            const p = worldPoint(e);
            if (tool === "pen") {
              const nodes = penNodes(freeRef.current),
                n = nodes[draw.current.node!];
              if (n) {
                n.out = p;
                n.in = [2 * n.point[0] - p[0], 2 * n.point[1] - p[1]];
                setFree(penDraft("", "", nodes));
              }
            } else
              setFree(dragDraft("", "", tool, draw.current.start, p, radius));
            return;
          }
          const p = point(e);
          if (entityGesture.current) {
            const g = entityGesture.current;
            g.moved ||=
              Math.hypot(e.clientX - g.screen[0], e.clientY - g.screen[1]) > 4;
            if (g.moved && (g.copy || g.move))
              setCopyOffset([p[0] - g.start[0], p[1] - g.start[1]]);
            else if (g.moved) setHoleBox({ a: g.start, b: p });
            return;
          }
          if (holeNodeDrag.current) {
            const g = holeNodeDrag.current;
            onHoleNode(g.id, g.index, g.side, p);
            return;
          }
          if (holeGesture.current) {
            const g = holeGesture.current;
            g.moved ||=
              Math.hypot(p[0] - g.start[0], p[1] - g.start[1]) > c.scale * 2;
            if (g.box) setHoleBox({ a: g.start, b: p });
            else if (g.moved)
              onHoleMove([p[0] - g.start[0], p[1] - g.start[1]], false, g.copy);
            return;
          }
          if (draw.current && holeTarget) {
            if (tool === "pen") {
              const nodes = penNodes(latest.current.holeDraft),
                n = nodes[draw.current.node!];
              if (n) {
                n.out = p;
                n.in = [2 * n.point[0] - p[0], 2 * n.point[1] - p[1]];
                onSketch(penDraft(sheet.id, holeTarget.faceId, nodes));
              }
            } else
              onSketch(
                dragDraft(
                  sheet.id,
                  holeTarget.faceId,
                  tool,
                  draw.current.start,
                  p,
                  radius,
                ),
              );
            return;
          }
          const w = worldPoint(e),
            edges = project.sheets
              .flatMap((sh) =>
                edgeList(sh).map((v) => ({
                  ...v,
                  sheetId: sh.id,
                  d: nearestEdge(fromNet(sh, w), [v.a, v.b]).distance,
                })),
              )
              .sort((a, b) => a.d - b.d),
            e2 = edges[0];
          onHover(
            e2 && e2.d < c.scale * 8
              ? { sheetId: e2.sheetId, id: e2.ref.id || "", kind: "edge" }
              : null,
          );
        }}
        onPointerUp={(e) => {
          if (lineGesture.current) {
            const g = lineGesture.current;
            lineGesture.current = null;
            setLineBox(null);
            const p = worldPoint(e),
              click =
                Math.hypot(e.clientX - g.client[0], e.clientY - g.client[1]) <
                4;
            let picked: NetLineRef[] = [];
            if (click) {
              const hit = visibleLines
                .map((l) => ({ ...l, d: nearestEdge(p, [l.a, l.b]).distance }))
                .sort((a, b) => a.d - b.d)[0];
              if (hit && hit.d < c.scale * 8) picked = [hit.ref];
              else if (
                project.sheets.some(
                  (sh) =>
                    nearestEdge(fromNet(sh, p), sh.polygon[0]).distance <
                    c.scale * 8,
                )
              )
                onError("外轮廓不能直接删除，请使用轮廓编辑、切割或开孔");
            } else {
              const contain = p[0] >= g.start[0];
              picked = visibleLines
                .filter((l) =>
                  contain
                    ? inBox(l.a, g.start, p) && inBox(l.b, g.start, p)
                    : segmentInBox(l.a, l.b, g.start, p),
                )
                .map((l) => l.ref);
            }
            setLineSelection((old) => {
              let next = g.shift || g.alt ? [...old] : [];
              for (const r of picked) {
                const index = next.findIndex((v) => equalLine(v, r));
                if (g.alt || (click && g.shift && index >= 0)) {
                  if (index >= 0) next.splice(index, 1);
                } else if (index < 0) next.push(r);
              }
              return next;
            });
            return;
          }

          if (draw.current?.free) {
            if (tool !== "pen") finishFree();
            draw.current = null;
            return;
          }
          if (entityGesture.current) {
            const g = entityGesture.current,
              p = point(e);
            entityGesture.current = null;
            setCopyOffset(null);
            setHoleBox(null);
            setCopyOffset(null);
            if (g.moved && (g.copy || g.move) && g.sheetId) {
              onObjectDrag(
                g.sheetId,
                [p[0] - g.start[0], p[1] - g.start[1]],
                g.copy,
              );
              return;
            }
            if (g.moved) {
              const es = edgeList(sheet),
                vs = vertices(sheet);
              const objectHit =
                p[0] >= g.start[0]
                  ? sheet.polygon.flat().every((v) => inBox(v, g.start, p))
                  : es.some((v) => segmentInBox(v.a, v.b, g.start, p)) ||
                    contains(g.start, sheet.polygon) ||
                    contains(p, sheet.polygon);
              onBoxSelect(
                sheet.id,
                {
                  objects: project.sheets
                    .filter((sh) => {
                      const es = edgeList(sh),
                        local = (v: V2) => fromNet(sheet, toNet(sh, v));
                      return p[0] >= g.start[0]
                        ? sh.polygon
                            .flat()
                            .every((v) => inBox(local(v), g.start, p))
                        : es.some((v) =>
                            segmentInBox(local(v.a), local(v.b), g.start, p),
                          ) ||
                            contains(fromNet(sh, toNet(sheet, p)), sh.polygon);
                    })
                    .map((sh) => sh.id),
                  points: vs
                    .filter((v) => inBox(v.point, g.start, p))
                    .map((v) => v.ref),
                  edges: es
                    .filter((v) => segmentInBox(v.a, v.b, g.start, p))
                    .map((v) => v.ref),
                },
                g.shift,
              );
            } else {
              const hit = hitSheet(e);
              if (hit)
                onPick(
                  hit.id,
                  fromNet(hit, worldPoint(e)),
                  g.shift,
                  c.scale * 8,
                );
              else if (selection.mode === "object")
                onBoxSelect(
                  sheet.id,
                  { objects: [], points: [], edges: [] },
                  g.shift,
                );
            }
            return;
          }
          if (holeNodeDrag.current) {
            const g = holeNodeDrag.current;
            onHoleNode(g.id, g.index, g.side, point(e), true);
            holeNodeDrag.current = null;
            return;
          }
          if (holeGesture.current) {
            const g = holeGesture.current,
              p = point(e);
            if (g.box) onHoleBox(g.start, p, g.shift);
            else if (g.moved)
              onHoleMove([p[0] - g.start[0], p[1] - g.start[1]], true, g.copy);
            holeGesture.current = null;
            setHoleBox(null);
            return;
          }
          if (draw.current && tool !== "pen")
            onSketchFinish(latest.current.holeDraft);
          if (pan.current || draw.current) {
            pan.current = null;
            draw.current = null;
            return;
          }
          if (!suppressed.current && e.button === 0) {
            const hit = hitSheet(e);
            if (hit)
              onPick(
                hit.id,
                fromNet(hit, worldPoint(e)),
                e.shiftKey,
                c.scale * 8,
              );
          }
        }}
        onPointerCancel={() => {
          lineGesture.current = null;
          setLineBox(null);
          entityGesture.current = null;
          setCopyOffset(null);
          if (draw.current?.free) setFree(null);
          suppressed.current = true;
          if (holeGesture.current?.moved && !holeGesture.current.box)
            onHoleMove([0, 0], true, holeGesture.current.copy, true);
          holeGesture.current = null;
          setHoleBox(null);
          pan.current = null;
          draw.current = null;
        }}
        onPointerLeave={() => onHover(null)}
      >
        <defs>
          <pattern
            id="net-grid"
            width="10"
            height="10"
            patternUnits="userSpaceOnUse"
          >
            <path
              d="M 10 0 H 0 V 10"
              fill="none"
              stroke="#cad5e333"
              strokeWidth={0.5 * c.scale}
            />
          </pattern>
        </defs>
        <rect
          x={c.center[0] - w / 2}
          y={c.center[1] - h / 2}
          width={w}
          height={h}
          fill="url(#net-grid)"
          pointerEvents="none"
        />
        {project.sheets
          .filter((sh) => sh.id !== sheet.id)
          .map((sh) => {
            const o = netOrigin(sh),
              bb = bounds(sh.polygon),
              chosen =
                selection.mode === "object" &&
                selection.objects?.includes(sh.id);
            return (
              <g
                key={sh.id}
                data-net-sheet={sh.id}
                transform={`translate(${o[0]} ${o[1]})`}
              >
                <path
                  d={sheetPath(sh)}
                  fill="#f4f0e8"
                  fillRule="evenodd"
                  stroke={chosen ? "#ec941e" : "#8c919b"}
                  strokeWidth={chosen ? 2.5 : 1.2}
                  vectorEffect="non-scaling-stroke"
                />
                <text
                  x={bb.x}
                  y={bb.y - 7 * c.scale}
                  fill="#79899e"
                  fontSize={11 * c.scale}
                >
                  {sh.name}
                </text>
                {sh.creases.flatMap((cr) =>
                  sheetCreaseSegments(sh, cr).map(([a, b], i) => (
                    <line
                      key={cr.id + i}
                      data-net-crease={cr.id}
                      x1={a[0]}
                      y1={a[1]}
                      x2={b[0]}
                      y2={b[1]}
                      stroke={cr.direction === "valley" ? "#5489d5" : "#ad75c4"}
                      strokeDasharray="5 3"
                      strokeWidth={1}
                      vectorEffect="non-scaling-stroke"
                    />
                  )),
                )}
                {hover?.sheetId === sh.id &&
                  edgeList(sh)
                    .filter((v) => v.ref.id === hover.id)
                    .map((v, i) => (
                      <line
                        key={i}
                        x1={v.a[0]}
                        y1={v.a[1]}
                        x2={v.b[0]}
                        y2={v.b[1]}
                        stroke="#83a7da"
                        strokeWidth={2}
                        vectorEffect="non-scaling-stroke"
                      />
                    ))}
              </g>
            );
          })}
        <g
          data-net-sheet={sheet.id}
          transform={`translate(${origin[0]} ${origin[1]})`}
        >
          <text
            x={b.x}
            y={b.y - 7 * c.scale}
            fill="#4f739f"
            fontSize={11 * c.scale}
          >
            {sheet.name}
          </text>
          <path
            d={sheetPath(sheet)}
            fill="#faf6ed"
            fillRule="evenodd"
            stroke={
              selection.mode === "object" &&
              (selection.objects || [sheet.id]).includes(sheet.id)
                ? "#ec941e"
                : "#807866"
            }
            strokeWidth={1.2}
            vectorEffect="non-scaling-stroke"
          />
          {selection.mode === "face" &&
            selection.face !== null &&
            faceEntities(sheet)[selection.face] && (
              <path
                d={polygonPath(faceEntities(sheet)[selection.face].polygon)}
                fill="#ffbb6640"
                fillRule="evenodd"
                stroke="none"
              />
            )}
          {holeTarget?.sheetId === sheet.id && (
            <text
              x={b.x}
              y={b.y - 8 * c.scale}
              fill="#3879d4"
              fontSize={11 * c.scale}
            >
              面上绘孔 · 确定后扣除
            </text>
          )}
          {selection.mode === "point" &&
            vertices(sheet).map((v) => (
              <circle
                key={v.ref.ring + "-" + v.ref.index}
                cx={v.point[0]}
                cy={v.point[1]}
                r={4 * c.scale}
                fill={
                  selection.points.some((r) => sameRef(r, v.ref))
                    ? "#ed9c47"
                    : "#7b8da9"
                }
              />
            ))}
          {edgeList(sheet)
            .filter(
              (v) =>
                (selection.mode === "edge" &&
                  selection.edges.some((r) => sameRef(r, v.ref))) ||
                (hover?.sheetId === sheet.id && hover.id === v.ref.id),
            )
            .map((v, i) => (
              <line
                key={"sel" + i}
                x1={v.a[0]}
                y1={v.a[1]}
                x2={v.b[0]}
                y2={v.b[1]}
                stroke={
                  selection.edges.some((r) => sameRef(r, v.ref))
                    ? "#ec941e"
                    : "#83a7da"
                }
                strokeWidth={
                  selection.edges.some((r) => sameRef(r, v.ref)) ? 3 : 2
                }
                vectorEffect="non-scaling-stroke"
              />
            ))}
          {sheet.creases.flatMap((c) =>
            sheetCreaseSegments(sheet, c).map(([a, b], i) => (
              <line
                key={c.id + i}
                data-net-crease={c.id}
                x1={a[0]}
                y1={a[1]}
                x2={b[0]}
                y2={b[1]}
                stroke={
                  c.id === crease
                    ? "#165fe7"
                    : c.direction === "valley"
                      ? "#5489d5"
                      : "#ad75c4"
                }
                strokeWidth={c.id === crease ? 2 : 1}
                strokeDasharray={c.direction === "valley" ? "5 3" : "6 2 1 2"}
                vectorEffect="non-scaling-stroke"
              />
            )),
          )}
          {holeOverlays.map((h) => (
            <g key={h.id} data-hole-overlay={h.id} pointerEvents="none">
              <path
                d={sheetPath(h.shape)}
                fill={
                  h.error
                    ? "#ed605d33"
                    : !h.enabled
                      ? "#9aa6b511"
                      : h.selected
                        ? "#ef9b3b44"
                        : "#347ce033"
                }
                fillRule="evenodd"
                stroke={
                  h.error ? "#df584f" : h.selected ? "#ef9b3b" : "#347ce0"
                }
                strokeWidth={h.selected ? 2.5 : 1.5}
                strokeDasharray={h.enabled ? undefined : "5 4"}
                vectorEffect="non-scaling-stroke"
              />
              <text
                x={h.center[0]}
                y={h.center[1]}
                textAnchor="middle"
                fill={h.error ? "#d64444" : "#285e9a"}
                fontSize={11 * c.scale}
                stroke="white"
                strokeWidth={3 * c.scale}
                paintOrder="stroke"
              >
                {h.number}
                {h.enabled ? "" : " · 停用"}
              </text>
            </g>
          ))}
          {holeOverlays
            .filter((h) => h.selected && h.nodes)
            .map((h) => (
              <g key={h.id + "nodes"}>
                {h.nodes!.map((n, i) => (
                  <g key={i}>
                    {(["in", "out"] as const).map(
                      (side) =>
                        n[side] && (
                          <line
                            key={side}
                            x1={n.point[0]}
                            y1={n.point[1]}
                            x2={n[side]![0]}
                            y2={n[side]![1]}
                            stroke="#7192c1"
                            strokeWidth={1}
                            vectorEffect="non-scaling-stroke"
                            pointerEvents="none"
                          />
                        ),
                    )}
                    {(["point", "in", "out"] as const).map(
                      (side) =>
                        n[side] && (
                          <circle
                            key={side}
                            data-hole-node="true"
                            data-hole-id={h.id}
                            data-index={i}
                            data-side={side}
                            cx={n[side]![0]}
                            cy={n[side]![1]}
                            r={(side === "point" ? 4 : 3) * c.scale}
                            fill={side === "point" ? "#347ce0" : "white"}
                            stroke="#347ce0"
                            strokeWidth={1}
                            vectorEffect="non-scaling-stroke"
                            style={{ cursor: "move" }}
                          />
                        ),
                    )}
                  </g>
                ))}
              </g>
            ))}
          {holeBox && (
            <rect
              x={Math.min(holeBox.a[0], holeBox.b[0])}
              y={Math.min(holeBox.a[1], holeBox.b[1])}
              width={Math.abs(holeBox.a[0] - holeBox.b[0])}
              height={Math.abs(holeBox.a[1] - holeBox.b[1])}
              fill="#347ce022"
              stroke="#347ce0"
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
              pointerEvents="none"
            />
          )}
          {copyOffset && (
            <path
              d={sheetPath(
                project.sheets.find(
                  (sh) => sh.id === entityGesture.current?.sheetId,
                ) || sheet,
              )}
              transform={`translate(${copyOffset[0] + netOrigin(project.sheets.find((sh) => sh.id === entityGesture.current?.sheetId) || sheet)[0] - origin[0]} ${copyOffset[1] + netOrigin(project.sheets.find((sh) => sh.id === entityGesture.current?.sheetId) || sheet)[1] - origin[1]})`}
              fill="#3c88ed33"
              stroke="#347ce6"
              strokeWidth={2}
              fillRule="evenodd"
              vectorEffect="non-scaling-stroke"
              pointerEvents="none"
            />
          )}
          {preview && (
            <path
              d={sheetPath(preview)}
              fill={error ? "#e44f4833" : "#3c88ed33"}
              stroke={error ? "#dc564b" : "#347ce6"}
              strokeWidth={2}
              fillRule="evenodd"
              vectorEffect="non-scaling-stroke"
            />
          )}
          {holeDraft?.profile.kind === "pen" && !holeDraft.closed && (
            <polyline
              points={penNodes(holeDraft)
                .map((n) => n.point.join(","))
                .join(" ")}
              fill="none"
              stroke="#347ce6"
              strokeWidth={2}
              vectorEffect="non-scaling-stroke"
            />
          )}
          {draft.length > 0 && (
            <polyline
              points={draft.map((p) => p.join(",")).join(" ")}
              fill="none"
              stroke="#2475ed"
              strokeWidth={1.5}
              vectorEffect="non-scaling-stroke"
            />
          )}
        </g>
        {freeDraft &&
          (() => {
            if (!freeDraft.closed)
              return (
                <polyline
                  points={penNodes(freeDraft)
                    .map((n) => n.point.join(","))
                    .join(" ")}
                  fill="none"
                  stroke="#347ce6"
                  strokeWidth={2}
                  vectorEffect="non-scaling-stroke"
                />
              );
            try {
              const preview = holeShape(freeDraft.profile, freeDraft.center);
              return freeDraft.closed ? (
                <path
                  d={sheetPath(preview)}
                  fill="#3c88ed22"
                  stroke="#347ce6"
                  strokeWidth={2}
                  vectorEffect="non-scaling-stroke"
                  pointerEvents="none"
                />
              ) : (
                <polyline
                  points={penNodes(freeDraft)
                    .map((n) => n.point.join(","))
                    .join(" ")}
                  fill="none"
                  stroke="#347ce6"
                  strokeWidth={2}
                  vectorEffect="non-scaling-stroke"
                />
              );
            } catch {
              return null;
            }
          })()}
        {(project.placementConstraints || [])
          .filter((lock) => lock.enabled)
          .map((lock) => {
            try {
              const g = constraintGeometry(project, lock),
                a = g.target.point;
              let b: V2 = g.reference.point;
              if (lock.mode === "x") b = [b[0], a[1]];
              if (lock.mode === "y") b = [a[0], b[1]];
              if (
                lock.mode === "normal" ||
                (lock.mode === "center" && lock.alsoGap)
              ) {
                const d =
                  (a[0] - b[0]) * g.normal[0] + (a[1] - b[1]) * g.normal[1];
                b = [a[0] - g.normal[0] * d, a[1] - g.normal[1] * d];
              }
              return (
                <g key={lock.id} pointerEvents="none" data-placement={lock.id}>
                  <line
                    x1={a[0]}
                    y1={a[1]}
                    x2={b[0]}
                    y2={b[1]}
                    stroke="#397dd1"
                    strokeWidth={1.2}
                    strokeDasharray="4 3"
                    vectorEffect="non-scaling-stroke"
                  />
                  <text
                    x={(a[0] + b[0]) / 2}
                    y={(a[1] + b[1]) / 2 - 5 * c.scale}
                    fontSize={11 * c.scale}
                    fill="#286fc5"
                    stroke="white"
                    strokeWidth={3 * c.scale}
                    paintOrder="stroke"
                    textAnchor="middle"
                  >
                    {lock.mode === "center"
                      ? "居中" +
                        (lock.alsoGap
                          ? " · " + Math.abs(lock.distance).toFixed(2) + " mm"
                          : "")
                      : lock.mode === "coincident"
                        ? "中心对齐"
                        : Math.abs(lock.distance).toFixed(2) + " mm"}{" "}
                    🔒
                  </text>
                </g>
              );
            } catch {
              return null;
            }
          })}
        {dimensionItems.map(({ sheet: sh, items }) => (
          <g
            key={"dimensions-" + sh.id}
            transform={`translate(${netOrigin(sh).join(" ")})`}
            className="net-dimensions"
            pointerEvents={dimensionEditingAllowed ? "auto" : "none"}
          >
            {layoutDimensions(items, c.scale, showLengths, showAngles).map(
              ({ d, x, y, angle, text }) => (
                <g
                  key={d.kind + d.id}
                  data-dimension-kind={d.kind}
                  data-dimension-id={d.id}
                  data-dimension-sheet={sh.id}
                  transform={`translate(${x} ${y}) rotate(${angle})`}
                  onPointerDown={(e) => e.stopPropagation()}
                  onPointerUp={(e) => e.stopPropagation()}
                  onPointerMove={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    if (!d.readOnly) startDimension(d, e.clientX, e.clientY);
                  }}
                >
                  <title>
                    {d.label} · {dimensionNumber(d.value)} {d.unit} ·{" "}
                    {d.readOnly ? "交点间实际长度" : "双击修改"}
                  </title>
                  <rect
                    x={(-(text.length * 6 + 8) * c.scale) / 2}
                    y={-8 * c.scale}
                    width={(text.length * 6 + 8) * c.scale}
                    height={16 * c.scale}
                    fill="transparent"
                  />
                  <text
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize={10 * c.scale}
                    fill={d.selected ? "#687e98" : "#87929f"}
                    stroke="#fafbfce0"
                    strokeWidth={3 * c.scale}
                    paintOrder="stroke"
                  >
                    {text}
                  </text>
                </g>
              ),
            )}
          </g>
        ))}
        {lineMode && (
          <g pointerEvents="none">
            {availableLines
              .filter((l) => lineSelection.some((r) => equalLine(r, l.ref)))
              .map((l, i) => (
                <line
                  key={i}
                  data-net-selected-line={l.ref.id}
                  x1={l.a[0]}
                  y1={l.a[1]}
                  x2={l.b[0]}
                  y2={l.b[1]}
                  stroke="#ed951e"
                  strokeWidth={4}
                  vectorEffect="non-scaling-stroke"
                />
              ))}
            {lineBox && (
              <rect
                x={Math.min(lineBox.a[0], lineBox.b[0])}
                y={Math.min(lineBox.a[1], lineBox.b[1])}
                width={Math.abs(lineBox.a[0] - lineBox.b[0])}
                height={Math.abs(lineBox.a[1] - lineBox.b[1])}
                fill="#2879df16"
                stroke="#2879df"
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
              />
            )}
          </g>
        )}
        <g pointerEvents="none" data-group-highlights="true">
          {groupMembers.map((m, i) => {
            const g = groupGeometry(project, m);
            if (!g) return null;
            const tr = (p: V2) => toNet(g.sheet, p);
            return (
              <g key={i}>
                {g.face && (
                  <path
                    d={polygonPath(g.face.map((r) => r.map(tr)))}
                    fill="#18a99933"
                    fillRule="evenodd"
                  />
                )}
                {g.segments.map(([a, b], j) => (
                  <line
                    key={j}
                    x1={tr(a)[0]}
                    y1={tr(a)[1]}
                    x2={tr(b)[0]}
                    y2={tr(b)[1]}
                    stroke="#13a38e"
                    strokeWidth={4}
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
                {g.points.map((p, j) => (
                  <circle
                    key={j}
                    cx={tr(p)[0]}
                    cy={tr(p)[1]}
                    r={5 * c.scale}
                    fill="#13a38e"
                  />
                ))}
              </g>
            );
          })}
        </g>
      </svg>
      {dimensionEditingAllowed && (
        <div
          className="net-coordinate-strip"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <span title="世界坐标；对象显示定位基点，组件显示选区中心。三维组件移动通过折角联动，展开图不变。">
            {selection.mode === "object" ? "对象位置" : "选区位置"}
          </span>
          {(() => {
            let pos: number[];
            try {
              pos = selectionPosition(sheet, selection, project.view.fold);
            } catch {
              pos = sheet.position;
            }
            return pos.map((v, i) => (
              <button
                key={i}
                title={`修改世界位置 ${"XYZ"[i]}`}
                onClick={(e) =>
                  startDimension(
                    {
                      sheetId: sheet.id,
                      kind: "position",
                      id: String(i),
                      value: v,
                      label: "世界位置 " + "XYZ"[i],
                      unit: "mm",
                      a: [0, 0],
                      b: [0, 0],
                    },
                    e.clientX,
                    e.clientY,
                  )
                }
              >
                {"XYZ"[i]} {dimensionNumber(v)}
              </button>
            ));
          })()}
          <span>mm</span>
          {showAngles &&
            selection.mode === "object" &&
            sheet.rotation.map((v, i) => (
              <button
                key={"r" + i}
                title={`修改对象旋转 ${"XYZ"[i]}`}
                onClick={(e) =>
                  startDimension(
                    {
                      sheetId: sheet.id,
                      kind: "rotation",
                      id: String(i),
                      value: v,
                      label: "对象旋转 " + "XYZ"[i],
                      unit: "°",
                      a: [0, 0],
                      b: [0, 0],
                    },
                    e.clientX,
                    e.clientY,
                  )
                }
              >
                R{"XYZ"[i]} {dimensionNumber(v)}°
              </button>
            ))}
        </div>
      )}
      {dimensionEdit && (
        <form
          className="net-dimension-editor"
          style={{ left: dimensionEdit.x, top: dimensionEdit.y }}
          onSubmit={(e) => {
            e.preventDefault();
            void submitDimension();
          }}
          onPointerDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Escape" && !dimensionEdit.busy)
              setDimensionEdit(null);
          }}
        >
          <strong>
            {dimensionEdit.dimension.label}{" "}
            <small>{dimensionEdit.dimension.unit}</small>
          </strong>
          <input
            autoFocus
            aria-label="展开图尺寸数值"
            inputMode="decimal"
            value={dimensionEdit.text}
            disabled={dimensionEdit.busy}
            onFocus={(e) => e.target.select()}
            onChange={(e) =>
              setDimensionEdit({
                ...dimensionEdit,
                text: e.target.value,
                error: undefined,
              })
            }
          />
          {dimensionEdit.dimension.kind === "edge" &&
            dimensionEdit.dimension.extrusionId && (
              <label className="net-dimension-link">
                <input
                  type="checkbox"
                  aria-label="拉伸两侧等长联动"
                  checked={dimensionEdit.dimension.linkedSides !== false}
                  disabled={dimensionEdit.busy}
                  onChange={(e) =>
                    setDimensionEdit({
                      ...dimensionEdit,
                      error: undefined,
                      dimension: {
                        ...dimensionEdit.dimension,
                        linkedSides: e.target.checked,
                      },
                    })
                  }
                />
                拉伸两侧等长联动
              </label>
            )}
          <small>
            {dimensionEdit.dimension.extrusionId &&
            dimensionEdit.dimension.linkedSides === false
              ? "已解锁：只改当前边，另一侧保持原长，连接位置和夹角可调整。应用后生效；取消不改变模型。"
              : dimensionEdit.dimension.kind === "edge" ||
                  dimensionEdit.dimension.kind === "extrusion"
                ? "修改纸样尺寸；关联结构同步重算"
                : "修改三维姿态；展开轮廓不变"}
          </small>
          {dimensionEdit.error && <p role="alert">{dimensionEdit.error}</p>}
          <div>
            <button
              type="button"
              disabled={dimensionEdit.busy}
              onClick={() => setDimensionEdit(null)}
            >
              取消
            </button>
            <button type="submit" disabled={dimensionEdit.busy}>
              {dimensionEdit.busy ? "计算中…" : "应用尺寸"}
            </button>
          </div>
        </form>
      )}
      <div className="net-scale">
        {project.sheets.length} 个图形 · {(1 / c.scale).toFixed(2)} px/mm ·
        滚轮缩放 · 中键平移
      </div>
    </div>
  );
});
