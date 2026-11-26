import GroupsPanel from "./GroupsPanel";
import OnlineUpdate from "./OnlineUpdate";
import { version } from "../package.json";
import {
  groupGeometry,
  selectionForMember,
  selectionForMembers,
  type GroupMember,
} from "./groups";
import { deleteSheetLines, type NetLineRef } from "./netLines";
import AutoFormationPanel from "./AutoFormationPanel";
import { formationSignature } from "./autoFormation";
import PlacementPanel, { type PlacementHandle } from "./PlacementPanel";
import IllustratorPanel from "./IllustratorPanel";
import SpatialPanel, { type SpatialHandle } from "./SpatialPanel";
import {
  applySpatialConstraints,
  spatialLabels,
  type SpatialKind,
  type SpatialRef,
} from "./spatial";
import { applyPlacementConstraints } from "./placement";
import { netOrigin, netBounds, syncNetMovement } from "./netLayout";
import {
  canonicalBinding,
  otherEdgeLengths,
  setExtrusionSideLink,
  extrusionSide,
} from "./dimensionRules";
import {
  editFeatureDimension,
  selectionPosition,
  type NetDimension,
} from "./netDimensions";
import { Vector3, Quaternion, Euler, MathUtils } from "three";
import { sheetMatrix } from "./geometry";
import { duplicateSheet } from "./duplicate";
import DockPanel from "./DockPanel";
import type { BoxSelection } from "./boxSelection";
import { rememberProject } from "./RenderBoundary";
import HoleBatchPanel, { type HoleOverlay } from "./HoleBatchPanel";
import {
  asBatch,
  batchBefore,
  newBatch,
  itemFromDraft,
  resolveBatch,
  batchErrors,
  detachHoles,
  duplicateHoleSelection,
} from "./holeBatch";
import type { HoleBatchFeature } from "./cadTypes";
import { measureBinding } from "./solver";
import { resizeHoleProfile } from "./holeSketch";
import { useCallback, useEffect, useRef, useState, useMemo } from "react";
import {
  MousePointer2,
  Move3D,
  Rotate3D,
  Scaling,
  MoveUpRight,
  SquareDashed,
  CircleDashed,
  Scissors,
  PenTool,
  Square,
  RectangleHorizontal,
  Circle,
  Box,
  Plus,
  Undo2,
  Redo2,
  FolderOpen,
  Save,
  Download,
  ChevronDown,
  ChevronUp,
  ChevronRight,
  Maximize,
  Eye,
  EyeOff,
  Trash2,
  X,
  Check,
  Keyboard,
  PanelBottom,
  Info,
  Copy,
  Layers3,
  GitCommitHorizontal,
  Dot,
  Scan,
  Link2,
} from "lucide-react";
import Scene, { type SceneHandle, type Pick } from "./Scene";
import Net, { type NetHandle } from "./Net";
import {
  fixPaperFace,
  fixedPanel,
  paperFacePoint,
  foldControl,
  createFoldSession,
  moveFoldedPaper,
} from "./folding";
import ParameterPanel, { type ParameterHandle } from "./ParameterPanel";
import type {
  HoleDraft,
  EntityRef,
  DimensionBinding,
  Feature,
} from "./cadTypes";
import {
  edgeLabel,
  hydrateProject,
  initProject,
  initCad,
  captureCadChanges,
  resolveSelection,
  edgeEntity,
  edgeLength,
  faceEntities,
  faceById,
  holeDraftError,
  holeFeature,
  appendFeature,
  extrusionFeature,
  extrusionEndEdge,
  createCut,
  replaySheet,
} from "./cad";
import { sketchTools } from "./holeSketch";
import {
  blankProject,
  example,
  createSheet,
  uid,
  bounds,
  circle,
  emptySelection,
  validateProject,
  type Project,
  type Sheet,
  type Tool,
  type SelectionMode,
  type V2,
  type V3,
  type Crease,
  type PathNode,
} from "./model";
import {
  contains,
  nearestEdge,
  centroid,
  panels,
  subtract,
  splitPolyline,
  replacePolygons,
  area,
  resolveAssembly,
  materialPoint,
} from "./geometry";
import {
  vertices,
  edgeList,
  sameRef,
  selectionCenter,
  selectedMaterial,
  transformSelection,
  moveSelection3D,
  movePaperSelection,
  rotateSelection3D,
  transformMaterial,
  validateSheet,
  addCrease,
} from "./editor";
import { angledExtrude, type ExtrusionResult } from "./extrusion";
import { primitiveSheet, flattenPath } from "./shapes";
import { saveProject, openProject, saveBytes } from "./files";
import { svgSheet, pdfProject, svgWorkspace } from "./export";
import { isTauri } from "@tauri-apps/api/core";
const tools: {
  id: Tool;
  label: string;
  key: string;
  icon: typeof MousePointer2;
  hint: string;
}[] = [
  {
    id: "select",
    label: "选择",
    key: "V",
    icon: MousePointer2,
    hint: "拖框选择 · Shift 加选 · 从右向左框选相交元素 · 右键旋转",
  },
  {
    id: "move",
    label: "移动",
    key: "E",
    icon: Move3D,
    hint: "边：拖轴改尺寸 · Alt＋拖轴折纸移动 · Ctrl＋拖轴长出纸面 · Shift 关闭吸附 · Esc 取消",
  },
  {
    id: "rotate",
    label: "旋转",
    key: "R",
    icon: Rotate3D,
    hint: "拖动 X/Y/Z 旋转环 · 边面通过折痕联动 · 右侧输入精确角度",
  },
  {
    id: "scale",
    label: "缩放",
    key: "T",
    icon: Scaling,
    hint: "拖动轴端方块缩放 · 编辑点线面会同步修改二维纸样",
  },
  {
    id: "extend",
    label: "拉伸",
    key: "D",
    icon: MoveUpRight,
    hint: "先选外边缘，再拖动橙色箭头拉伸 · 连接处自动生成折痕",
  },
  {
    id: "crease",
    label: "折痕",
    key: "C",
    icon: SquareDashed,
    hint: "按选中面或边生成折痕，也可在纸面点击两点 · 折痕贯穿当前纸样",
  },
  {
    id: "fold",
    label: "折叠",
    key: "F",
    icon: Rotate3D,
    hint: "XYZ 联动折叠 · 连接折痕为支点 · 可切换单折痕模式",
  },
  {
    id: "hole",
    label: "开孔",
    key: "H",
    icon: CircleDashed,
    hint: "点击纸面定位孔中心，设置形状与尺寸后应用",
  },
  {
    id: "cut",
    label: "切割",
    key: "K",
    icon: Scissors,
    hint: "点击两点直线切断；折线首尾放在外边缘后完成",
  },
  {
    id: "pen",
    label: "钢笔",
    key: "P",
    icon: PenTool,
    hint: "点击添加直线节点 · 按住拖动拉出曲线手柄 · 点击起点或 Enter 闭合",
  },
];
const modes: {
  id: SelectionMode;
  label: string;
  icon: typeof Box;
  key: string;
}[] = [
  { id: "object", label: "对象", icon: Box, key: "1" },
  { id: "point", label: "点", icon: Dot, key: "2" },
  { id: "edge", label: "边", icon: GitCommitHorizontal, key: "3" },
  { id: "face", label: "面", icon: Scan, key: "4" },
];
const shapeTools = [
  { id: "rectangle", label: "矩形", icon: Square },
  { id: "circle", label: "圆形", icon: Circle },
  { id: "ellipse", label: "椭圆", icon: Circle },
  { id: "rounded", label: "圆角矩形", icon: RectangleHorizontal },
] as const;
function NumberField({
  label,
  value,
  onCommit,
  min = -10000,
  max = 10000,
  unit = "mm",
  live = false,
}: {
  label: string;
  value: number;
  onCommit: (v: number) => void;
  min?: number;
  max?: number;
  unit?: string;
  live?: boolean;
}) {
  const [text, setText] = useState(String(Math.round(value * 1000) / 1000));
  useEffect(() => setText(String(Math.round(value * 1000) / 1000)), [value]);
  return (
    <label className="number-field">
      <span>{label}</span>
      <div>
        <input
          type="number"
          aria-label={label}
          value={text}
          min={min}
          max={max}
          onChange={(e) => {
            setText(e.target.value);
            const n = Number(e.target.value);
            if (live && e.target.value !== "" && Number.isFinite(n))
              onCommit(Math.max(min, Math.min(max, n)));
          }}
          onBlur={() => {
            const n = Number(text);
            if (text !== "" && Number.isFinite(n)) {
              const v = Math.max(min, Math.min(max, n));
              setText(String(v));
              if (Math.abs(value - v) > 1e-8) onCommit(v);
            } else setText(String(value));
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            e.stopPropagation();
          }}
        />
        <small>{unit}</small>
      </div>
    </label>
  );
}
function Button({
  children,
  onClick,
  className = "",
  title,
  disabled = false,
}: {
  children: React.ReactNode;
  onClick: () => void;
  className?: string;
  title?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className={className}
      onClick={onClick}
      title={title}
      disabled={disabled}
    >
      {children}
    </button>
  );
}
const RECOVERY = "boxvisual.recovery.v1";
export default function App() {
  const [groupHighlight, setGroupHighlight] = useState<GroupMember[]>([]);
  const [groupLineMembers, setGroupLineMembers] = useState<GroupMember[]>([]);
  const [project, setProject] = useState<Project>(() =>
      initProject(blankProject()),
    ),
    [selected, setSelected] = useState(""),
    [selection, setSelection] = useState(() => emptySelection("edge")),
    [selectedCrease, setSelectedCrease] = useState<string | null>(null),
    [tool, setTool] = useState<Tool>("move");
  const [linkedFold, setLinkedFold] = useState(true);
  const [past, setPast] = useState<Project[]>([]),
    [future, setFuture] = useState<Project[]>([]),
    [dirty, setDirty] = useState(false),
    [toast, setToast] = useState(""),
    [draft, setDraft] = useState<V2[]>([]),
    [drawingCount, setDrawingCount] = useState(0);
  const [snap, setSnap] = useState(true),
    [snapStep, setSnapStep] = useState(5),
    [transparent, setTransparent] = useState(false),
    [displayMode, setDisplayMode] = useState<"edges" | "solid" | "wire">(
      "edges",
    ),
    [moveDelta, setMoveDelta] = useState<V3>([0, 0, 0]),
    [lastMove, setLastMove] = useState<V3>([0, 0, 0]),
    [stats, setStats] = useState({ fps: 0, triangles: 0 }),
    [warnings, setWarnings] = useState<string[]>([]),
    [maximized, setMaximized] = useState<"net" | "3d" | null>(null),
    [help, setHelp] = useState(false),
    [examplesOpen, setExamplesOpen] = useState(false);
  const [splitRatio, setSplitRatio] = useState(() => {
      try {
        return Math.max(
          0.2,
          Math.min(0.8, Number(localStorage.getItem("boxvisual.split")) || 0.7),
        );
      } catch {
        return 0.7;
      }
    }),
    [activeView, setActiveView] = useState<"net" | "3d">("3d"),
    [hover, setHover] = useState<EntityRef | null>(null),
    [holeTarget, setHoleTarget] = useState<{
      sheetId: string;
      faceId: string;
    } | null>(null),
    [holeDraft, setHoleDraft] = useState<HoleDraft | null>(null),
    [parameterOpen, setParameterOpen] = useState(false);
  const [holeBatch, setHoleBatch] = useState<HoleBatchFeature | null>(null),
    [holeBase, setHoleBase] = useState<Sheet | null>(null),
    [holeIds, setHoleIds] = useState<string[]>([]),
    [holeEditId, setHoleEditId] = useState<string | undefined>(),
    [holeBusy, setHoleBusy] = useState(false),
    [holeError, setHoleError] = useState("");
  const holePast = useRef<HoleBatchFeature[]>([]),
    holeFuture = useRef<HoleBatchFeature[]>([]),
    holeWorker = useRef<Worker | null>(null),
    pendingHoleParameter = useRef<{
      holeId: string;
      property: "width" | "height" | "radius";
    } | null>(null),
    holeRef = useRef({
      batch: holeBatch,
      base: holeBase,
      draft: holeDraft,
      ids: holeIds,
    });
  holeRef.current = {
    batch: holeBatch,
    base: holeBase,
    draft: holeDraft,
    ids: holeIds,
  };
  useEffect(() => () => holeWorker.current?.terminate(), []);
  const netRef = useRef<NetHandle>(null),
    parameterRef = useRef<ParameterHandle>(null),
    columnRef = useRef<HTMLElement>(null),
    resizing = useRef(false);
  const [lastExtrusion, setLastExtrusion] = useState<ExtrusionResult | null>(
      null,
    ),
    [extrusionProgress, setExtrusionProgress] = useState<{
      length: number;
      angle: number;
    } | null>(null),
    [extendAngle, setExtendAngle] = useState(0);
  const [extendDistance, setExtendDistance] = useState(30),
    [creaseOffset, setCreaseOffset] = useState(30),
    [creaseAxis, setCreaseAxis] = useState("horizontal"),
    [holeType, setHoleType] = useState("circle"),
    [holeCenter, setHoleCenter] = useState<V2 | null>(null),
    [holeW, setHoleW] = useState(24),
    [holeH, setHoleH] = useState(16),
    [radius, setRadius] = useState(12),
    [shapeW, setShapeW] = useState(160),
    [shapeH, setShapeH] = useState(100),
    [cutMode, setCutMode] = useState("line");
  const [exportOpen, setExportOpen] = useState(false),
    [exportFormat, setExportFormat] = useState("svg"),
    [exportAll, setExportAll] = useState(true),
    [dimensions, setDimensions] = useState(false);
  const [assemblySource, setAssemblySource] = useState<{
      id: string;
      point: V2;
    } | null>(null),
    [assemblyKind, setAssemblyKind] = useState<"glue" | "insert">("glue");
  const [recovery, setRecovery] = useState<Project | null>(() => {
    try {
      const json = localStorage.getItem(RECOVERY);
      return json ? validateProject(JSON.parse(json)) : null;
    } catch {
      return null;
    }
  });
  const placementRef = useRef<PlacementHandle>(null);
  const spatialRef = useRef<SpatialHandle>(null);
  const [constraintMenu, setConstraintMenu] = useState<{
    x: number;
    y: number;
    net?: boolean;
  } | null>(null);
  const [rotateDelta, setRotateDelta] = useState<V3>([0, 0, 0]);
  const scene = useRef<SceneHandle>(null),
    projectRef = useRef(project),
    dirtyRef = useRef(dirty),
    rangeStart = useRef<Project | null>(null);
  projectRef.current = project;
  rememberProject(project);
  dirtyRef.current = dirty;
  useEffect(() => {
    setMoveDelta([0, 0, 0]);
    setLastMove([0, 0, 0]);
  }, [selected, selection]);
  const sheet =
      project.sheets.find((s) => s.id === selected) || project.sheets[0],
    crease = sheet.creases.find((c) => c.id === selectedCrease),
    box = bounds(sheet.polygon),
    active = tools.find((t) => t.id === tool),
    shape = shapeTools.find((t) => t.id === tool);
  const chosenEdge =
    selection.edges[0]?.kind === "boundary"
      ? sheet.topology?.edges.find((e) => e.id === selection.edges[0].id)
      : undefined;
  const selectedHole = sheet.cad?.features.find(
    (f): f is Extract<Feature, { kind: "hole" }> =>
      f.kind === "hole" && f.id === chosenEdge?.featureId,
  );
  const notify = useCallback((s: string) => setToast(s), []);
  const { foldInfo, foldReason } = useMemo(() => {
    if (tool !== "fold" || !linkedFold)
      return { foldInfo: undefined, foldReason: "" };
    try {
      return {
        foldInfo: foldControl(sheet, selection, project.view.fold),
        foldReason: "",
      };
    } catch (e) {
      return { foldInfo: undefined, foldReason: (e as Error).message };
    }
  }, [tool, linkedFold, sheet, selection, project.view.fold]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 5000);
    return () => clearTimeout(timer);
  }, [toast]);
  const command = (
    fn: (p: Project) => void,
    options: {
      allowDraft?: boolean;
      skipCapture?: boolean;
      keepNetPosition?: boolean;
    } = {},
  ): boolean => {
    const before = projectRef.current,
      next = structuredClone(before);
    try {
      if (holeTarget && !options.allowDraft)
        throw Error("请先确定或取消当前绘孔草图");
      fn(next);
      if (!options.keepNetPosition) syncNetMovement(before, next);
      if (!options.skipCapture) {
        for (const item of next.sheets) {
          const old = before.sheets.find((v) => v.id === item.id);
          if (
            old &&
            before.parameters?.some((p) => p.binding?.sheetId === item.id) &&
            JSON.stringify(old.cad) === JSON.stringify(item.cad) &&
            JSON.stringify(old.polygon) !== JSON.stringify(item.polygon)
          )
            throw Error("该纸样由尺寸约束控制，请修改参数或解除约束后调整轮廓");
        }
        captureCadChanges(before, next);
      } else initProject(next);
      if (!next.sheets.length) throw Error("工程至少需要一张纸样");
      if (next.sheets.length > 100) throw Error("每个工程最多 100 个对象");
      for (const s of next.sheets) {
        if (s.formation && s.formation.report.basis !== formationSignature(s)) {
          s.formation.report.status = "pending";
          s.formation.report.stale = true;
          s.formation.report.process.status = "unknown";
          s.formation.report.messages = [
            ...new Set([
              ...s.formation.report.messages,
              "工程几何或折角已变化，需要重新检查",
            ]),
          ];
        }
        validateSheet(s);
        if (
          s.folding?.lockedCreases.some(
            (id) => !s.creases.some((c) => c.id === id),
          )
        )
          throw Error("锁定的折痕已失效，请先解除锁定再删除该折痕");
      }
      if (!options.skipCapture)
        for (const parameter of next.parameters || []) {
          if (!parameter.binding) continue;
          const s = next.sheets.find(
            (s) => s.id === parameter.binding!.sheetId,
          );
          if (!s)
            throw Error(
              "参数 " + parameter.name + " 的对象将被删除，请先解除约束",
            );
          try {
            if (
              Math.abs(measureBinding(s, parameter.binding) - parameter.value) >
              0.001
            )
              throw Error("驱动尺寸被改变");
          } catch (e) {
            throw Error(
              "参数 " +
                parameter.name +
                " 引用冲突，请修改或解除约束：" +
                String(e),
            );
          }
        }
      applyPlacementConstraints(next, before);
      applySpatialConstraints(next);
      next.updated = new Date(
        Math.max(Date.now(), Date.parse(before.updated) + 1),
      ).toISOString();
      setLastExtrusion(null);
      setPast((p) => [...p, before].slice(-80));
      setFuture([]);
      projectRef.current = next;
      setProject(next);
      const current =
        next.sheets.find((s) => s.id === selected) || next.sheets[0];
      setSelection((old) => {
        const next = resolveSelection(current, old);
        return JSON.stringify(old) === JSON.stringify(next) ? old : next;
      });
      setDirty(true);
      return true;
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e));
      return false;
    }
  };
  const edit = (fn: (s: Sheet) => void, id = sheet.id) =>
    command((p) => fn(p.sheets.find((s) => s.id === id)!));
  const replace = (out: Sheet, id = out.id) =>
    command((p) => {
      const i = p.sheets.findIndex((s) => s.id === id);
      if (i < 0) throw Error("对象不存在");
      p.sheets[i] = out;
    });
  const replaceParts = (fn: (s: Sheet) => Sheet[]) =>
    command((p) => {
      const i = p.sheets.findIndex((s) => s.id === sheet.id);
      p.sheets.splice(i, 1, ...fn(p.sheets[i]));
    });
  const [netLengths, setNetLengths] = useState(
    () => localStorage.getItem("boxvisual.net.lengths") !== "false",
  );
  const [netAngles, setNetAngles] = useState(
    () => localStorage.getItem("boxvisual.net.angles") === "true",
  );
  const editNetDimension = async (
    d: NetDimension,
    value: number,
  ): Promise<boolean> => {
    if (d.readOnly)
      throw Error("交点间分段为测量尺寸，请选择实际边或参数修改几何");
    const before = projectRef.current;
    if (d.revision !== before.updated)
      throw Error("模型已变化，请重新打开这个尺寸");
    if (holeTarget) throw Error("请先应用或取消孔位编辑");
    if (!Number.isFinite(value)) throw Error("请输入有效数值");
    const s = before.sheets.find((s) => s.id === d.sheetId);
    if (!s) throw Error("对象已不存在");
    if (d.kind === "edge" || d.kind === "extrusion") {
      if (value < 0.1) throw Error("边长至少为 0.1 mm");
      const proposed = structuredClone(before);
      const linkChanged =
        d.kind === "edge" &&
        d.extrusionId &&
        d.linkedSides !== !extrusionSide(s, d.id)?.independentSides;
      if (d.kind === "edge" && d.extrusionId && d.linkedSides !== undefined)
        setExtrusionSideLink(
          proposed,
          s.id,
          d.extrusionId,
          d.linkedSides,
          d.id,
        );
      const proposedSheet = proposed.sheets.find((sh) => sh.id === s.id)!;
      const binding: DimensionBinding =
        d.kind === "extrusion"
          ? { sheetId: s.id, extrusionId: d.id, mode: "local" }
          : canonicalBinding(proposedSheet, {
              sheetId: s.id,
              edgeId: d.id,
              mode: "local",
              stage: s.cad?.features.at(-1)?.id || "base",
            });
      if (!binding.extrusionId)
        binding.preservedLengths = otherEdgeLengths(s, d.id);
      const candidates =
        proposed.parameters?.filter((p) => {
          if (p.binding?.sheetId !== s.id) return false;
          const b = canonicalBinding(proposedSheet, p.binding);
          return binding.extrusionId
            ? b.extrusionId === binding.extrusionId
            : b.edgeId === d.id;
        }) || [];
      if (candidates.length > 1)
        throw Error(
          "此拉伸存在重复尺寸参数：" +
            candidates.map((p) => p.name).join("、") +
            "；请解除重复绑定",
        );
      let p = proposed.parameters?.find((p) => p.id === candidates[0]?.id);
      const formula = p?.ast && p.ast.kind !== "number";
      if (formula && !(linkChanged && Math.abs(value - p!.value) < 0.0001))
        throw Error(
          "此边由公式 " + p!.name + " 驱动，请在工程参数中修改表达式",
        );
      if (!p) {
        let i = 0;
        const name = () =>
          i < 26 ? String.fromCharCode(65 + i) : "尺寸" + (i + 1);
        while (proposed.parameters?.some((p) => p.name === name())) i++;
        p = {
          id: uid(),
          name: name(),
          unit: "mm",
          expression: String(value) + " mm",
          value,
          binding,
        };
        (proposed.parameters ??= []).push(p);
      } else {
        if (!formula) {
          p.expression = String(value) + " mm";
          p.ast = undefined;
        }
        p.binding = binding;
      }
      const result = await new Promise<Project>((resolve, reject) => {
        const worker = new Worker(
            new URL("./parameter.worker.ts", import.meta.url),
            { type: "module" },
          ),
          revision = uid();
        const timer = setTimeout(() => {
          worker.terminate();
          reject(Error("尺寸重算超时，请减少约束后重试"));
        }, 15000);
        worker.onmessage = (e) => {
          if (e.data.revision !== revision) return;
          clearTimeout(timer);
          worker.terminate();
          e.data.error ? reject(Error(e.data.error)) : resolve(e.data.project);
        };
        worker.onerror = (e) => {
          clearTimeout(timer);
          worker.terminate();
          reject(Error(e.message || "尺寸重算失败"));
        };
        worker.postMessage({ revision, project: proposed });
      });
      if (projectRef.current.updated !== before.updated)
        throw Error("计算期间模型已变化，请重新应用");
      const applied = command(
        (p) => Object.assign(p, { ...result, view: p.view }),
        {
          skipCapture: true,
        },
      );
      if (applied && binding.extrusionId) setExtendDistance(value);
      return applied;
    }
    if (d.kind === "fold") {
      const applied = replace(editFeatureDimension(s, d, value));
      return applied;
    }
    const axis = Number(d.id),
      sel = d.selection || selection;
    if (!Number.isInteger(axis) || axis < 0 || axis > 2)
      throw Error("坐标轴无效");
    if (d.kind === "rotation")
      return command(
        (p) => {
          const sh = p.sheets.find((sh) => sh.id === s.id)!;
          sh.rotation[axis] = value;
        },
        { keepNetPosition: true },
      );
    const pos = selectionPosition(s, sel, before.view.fold),
      delta: V3 = [0, 0, 0];
    delta[axis] = value - pos[axis];
    if (sel.mode === "object")
      return command((p) => {
        for (const sh of p.sheets)
          if ((sel.objects || [s.id]).includes(sh.id))
            sh.position = sh.position.map((v, i) => v + delta[i]) as V3;
      });
    const result = moveFoldedPaper(
      s,
      selectedMaterial(s, sel),
      delta,
      before.view.fold,
    );
    const applied = replace(result.sheet);
    if (applied && result.limited) notify("已停在最近可达位置，展开轮廓不变");
    return applied;
  };
  const fold = (value: number) => {
    if (!selectedCrease) return;
    if (sheet.folding?.lockedCreases.includes(selectedCrease)) {
      notify("该折痕角度已锁定，请先在折纸联动面板解除锁定");
      return;
    }
    edit((s) => {
      const c = s.creases.find((c) => c.id === selectedCrease);
      if (c) c.angle = value;
    });
  };
  const chooseObject = (id: string) => {
    if (holeTarget) {
      notify("请先确定或取消当前绘孔草图");
      return;
    }
    setHoleTarget(null);
    setLastExtrusion(null);
    setSelected(id);
    setSelection(emptySelection(selection.mode));
    setSelectedCrease(null);
    setDraft([]);
    setHoleCenter(null);
  };
  const chooseMode = (mode: SelectionMode) => {
    if (holeTarget) {
      notify("请先确定或取消当前绘孔草图");
      return;
    }
    setHoleTarget(null);
    setLastExtrusion(null);
    setSelection(emptySelection(mode));
    setDraft([]);
    if (mode !== "edge") setSelectedCrease(null);
  };
  const switchTool = (t: Tool) => {
    if (holeTarget && !holeDraft) {
      if (sketchTools.includes(t) || t === "select" || t === "move") {
        setTool(t);
        return;
      }
      notify("孔位编辑中只能绘图或选择孔，请先应用或取消");
      return;
    }
    if (t === "hole") {
      if (selection.mode !== "face" || selection.face === null) {
        chooseMode("face");
        notify("先选择一个纸面，再选择图形绘孔");
        return;
      }
      t = "circle";
    }
    if (holeDraft) {
      notify("请先确定或取消当前绘孔草图");
      return;
    }
    scene.current?.cancel();
    if (
      sketchTools.includes(t) &&
      selection.mode === "face" &&
      selection.face !== null
    ) {
      const f = faceEntities(sheet)[selection.face];
      if (f) setHoleTarget({ sheetId: sheet.id, faceId: f.id });
    } else if (!sketchTools.includes(t)) {
      if (holeTarget) setSelection(emptySelection("object"));
      setHoleTarget(null);
    }
    setTool(t);
    setDraft([]);
    setHoleCenter(null);
    setDrawingCount(0);
    if (t === "extend") setSelection((s) => ({ ...s, mode: "edge" }));
  };
  const undo = () => {
    if (holeBusy) return;
    if (holeTarget) {
      holeUndo();
      return;
    }
    if (holeDraft) {
      notify("请先确定或取消当前绘孔草图");
      return;
    }
    setLastExtrusion(null);
    if (!past.length) return;
    const current = projectRef.current;
    const old = { ...past.at(-1)!, view: current.view };
    setHoleDraft(null);
    setHoleTarget(null);
    setFuture((f) => [current, ...f]);
    setPast((p) => p.slice(0, -1));
    projectRef.current = old;
    setProject(old);
    setSelection(emptySelection(selection.mode));
    setSelectedCrease(null);
    setDraft([]);
    setDirty(true);
  };
  const redo = () => {
    if (holeBusy) return;
    if (holeTarget) {
      holeUndo(true);
      return;
    }
    if (holeDraft) {
      notify("请先确定或取消当前绘孔草图");
      return;
    }
    setLastExtrusion(null);
    if (!future.length) return;
    const current = projectRef.current;
    const next = { ...future[0], view: current.view };
    setHoleDraft(null);
    setHoleTarget(null);
    setPast((p) => [...p, current]);
    setFuture((f) => f.slice(1));
    projectRef.current = next;
    setProject(next);
    setSelection(emptySelection(selection.mode));
    setSelectedCrease(null);
    setDirty(true);
  };
  const reset = (next: Project) => {
    if (holeTarget) {
      notify("请先应用或取消孔位编辑");
      return;
    }
    next = hydrateProject(next);
    setHoleDraft(null);
    setHoleTarget(null);
    parameterRef.current?.cancel();
    setLastExtrusion(null);
    const current = projectRef.current;
    setPast((p) => [...p, current].slice(-80));
    setFuture([]);
    projectRef.current = next;
    setProject(next);
    setSelected(next.sheets[0].id);
    setSelection(emptySelection("edge"));
    setSelectedCrease(null);
    setTool("move");
    setDraft([]);
    setDirty(true);
    setExamplesOpen(false);
    setTimeout(() => scene.current?.fit(), 100);
  };
  const addObject = (s: Sheet) => {
    s.name = `${s.name} ${String(project.sheets.length + 1).padStart(2, "0")}`;
    if (command((p) => p.sheets.push(s))) {
      setSelected(s.id);
      setSelection(emptySelection("edge"));
      setSelectedCrease(null);
      setTool("move");
      setDrawingCount(0);
      setTimeout(() => scene.current?.fit(), 100);
    }
  };
  const addPlane = () => {
    const s = createSheet();
    s.position = [
      sheet.position[0] + box.x + box.w + 50,
      sheet.position[1],
      sheet.position[2] + box.y,
    ];
    addObject(s);
  };
  const addPrimitive = () => {
    if (!shape) return;
    const s = primitiveSheet(
      shape.id === "circle" ? "ellipse" : shape.id,
      [0, 0],
      [shapeW, shape.id === "circle" ? shapeW : shapeH],
      radius,
    );
    s.position = [
      sheet.position[0] + box.x + box.w + 50,
      sheet.position[1],
      sheet.position[2] + box.y,
    ];
    addObject(s);
  };
  const commitObjects = (sheets: Sheet[], copy = false) => {
    const next = copy
      ? sheets.map((sh) => {
          const base = projectRef.current.sheets.find((v) => v.id === sh.id),
            out = duplicateSheet(sh);
          if (
            base &&
            JSON.stringify(netOrigin(base)) === JSON.stringify(netOrigin(sh))
          )
            out.netPosition = [
              netOrigin(base)[0] + sh.position[0] - base.position[0],
              netOrigin(base)[1] + sh.position[2] - base.position[2],
            ];
          return out;
        })
      : sheets;
    if (
      command(
        (p) => {
          for (const sh of next) {
            const i = p.sheets.findIndex((s) => s.id === sh.id);
            if (i < 0) p.sheets.push(sh);
            else p.sheets[i] = sh;
          }
        },
        { keepNetPosition: tool === "rotate" && !copy },
      )
    ) {
      if (next.length) setSelected(next[0].id);
      setSelection({
        ...emptySelection("object"),
        objects: next.map((s) => s.id),
      });
    }
  };
  const duplicate = () => {
    const chosen =
      selection.mode === "object"
        ? project.sheets.filter((s) =>
            (selection.objects || [sheet.id]).includes(s.id),
          )
        : [sheet];
    commitObjects(
      chosen.map((sh) => ({
        ...structuredClone(sh),
        position: [
          sh.position[0] + box.w + 40,
          sh.position[1],
          sh.position[2],
        ] as V3,
      })),
      true,
    );
  };
  const save = async () => {
    if (holeTarget) {
      notify("请先应用或取消孔位编辑，再保存工程");
      return;
    }
    try {
      const p = projectRef.current;
      if (await saveProject(p)) {
        if (projectRef.current === p) setDirty(false);
        notify("工程已保存");
      }
    } catch (e) {
      notify(`保存失败：${e}`);
    }
  };
  const open = async () => {
    if (holeTarget) {
      notify("请先应用或取消孔位编辑");
      return;
    }
    try {
      const p = await openProject();
      if (p) {
        reset(p);
        setDirty(false);
        notify("工程已打开");
      }
    } catch (e) {
      notify(`打开失败：${e}`);
    }
  };
  const activateGroupMembers = (members: GroupMember[]) => {
    const valid = members.filter((m) => !!groupGeometry(project, m));
    if (!valid.length) {
      notify("没有有效成员可供编辑");
      return;
    }
    if (new Set(valid.map((m) => m.sheetId)).size !== 1) {
      notify("请先筛选一个编辑对象");
      return;
    }
    setSelected(valid[0].sheetId);
    if (valid.every((m) => m.kind === "cut")) {
      setActiveView("net");
      setView({ showNet: true });
      netRef.current?.selectLines(
        valid.map((m) => ({ sheetId: m.sheetId, kind: "cut", id: m.id })),
      );
      return;
    }
    const next = selectionForMembers(project, valid);
    if (!next) {
      notify("请按类型筛选点或边；多个面请从成员列表选择当前面");
      return;
    }
    setSelection(next);
    setSelectedCrease(
      valid.length === 1 && valid[0].kind === "crease" ? valid[0].id : null,
    );
  };
  const removeNetLines = (refs: NetLineRef[]) => {
    if (holeTarget) {
      notify("请先应用或取消孔位编辑");
      return false;
    }
    const ok = command((p) => {
      for (let i = 0; i < p.sheets.length; i++) {
        const current = refs.filter((r) => r.sheetId === p.sheets[i].id);
        if (current.length)
          p.sheets[i] = deleteSheetLines(p.sheets[i], current);
      }
    });
    if (ok) {
      setSelectedCrease(null);
      setSelection(emptySelection("edge"));
      notify("已删除 " + refs.length + " 条线，可撤销");
    }
    return ok;
  };
  const remove = () => {
    if (activeViewRef.current === "net" && netRef.current?.deleteLines())
      return;
    if (crease) {
      removeNetLines([{ sheetId: sheet.id, kind: "crease", id: crease.id }]);
      setSelectedCrease(null);
      setSelection(emptySelection("edge"));
      return;
    }
    if (
      selection.mode !== "object" &&
      (selection.points.length ||
        selection.edges.length ||
        selection.face !== null)
    ) {
      notify("组件删除会破坏纸面；请用切割或开孔改变轮廓");
      return;
    }
    command((p) => {
      const ids = selection.objects || [sheet.id];
      p.sheets = p.sheets.filter((s) => !ids.includes(s.id));
      p.attachments = p.attachments.filter(
        (a) => !ids.includes(a.a) && !ids.includes(a.b),
      );
    });
  };
  const snapPoint = (p: V2): V2 =>
    snap ? (p.map((v) => Math.round(v / snapStep) * snapStep) as V2) : p;
  const pick = (hit: Pick) => {
    if (spatialRef.current?.pick(hit)) return;
    if (placementRef.current?.pick(hit)) return;
    const pickedSheet = project.sheets.find((s) => s.id === hit.id);
    if (pickedSheet && !hit.edge && parameterRef.current?.isPicking()) {
      const edges = edgeList(pickedSheet)
        .map((e) => ({ ...e, d: nearestEdge(hit.point, [e.a, e.b]).distance }))
        .sort((a, b) => a.d - b.d);
      if (edges[0]) hit = { ...hit, edge: edges[0].ref };
    }
    if (
      hit.edge &&
      pickedSheet &&
      parameterRef.current?.pickEdge(pickedSheet, hit.edge)
    )
      return;
    setLastExtrusion(null);
    const s = project.sheets.find((s) => s.id === hit.id);
    if (!s) return;
    const changed = s.id !== sheet.id;
    if (changed) {
      setSelected(s.id);
      setSelectedCrease(null);
      setDraft([]);
    }
    const p = snapPoint(hit.point);
    if (tool === "assemble") {
      if (!contains(p, s.polygon)) {
        notify("请选择纸面内部定位点");
        return;
      }
      if (!assemblySource) {
        setAssemblySource({ id: s.id, point: p });
        notify("选择另一个对象上的定位点");
      } else if (assemblySource.id !== s.id) {
        command((p) => {
          if (p.attachments.some((a) => a.b === s.id))
            throw Error("目标已有装配关系");
          p.attachments.push({
            id: uid(),
            kind: assemblyKind,
            a: assemblySource.id,
            b: s.id,
            pointA: assemblySource.point,
            pointB: hit.point,
            offset: [0, 1, 0],
          });
          if (resolveAssembly(p).warnings.some((w) => w.includes("循环")))
            throw Error("装配不能形成循环依赖");
        });
        setAssemblySource(null);
      }
      return;
    }
    if (tool === "hole") {
      setHoleCenter(p);
      if (holeType === "free") setDraft((d) => (changed ? [p] : [...d, p]));
      return;
    }
    if (tool === "crease") {
      if (!draft.length || changed) setDraft([p]);
      else {
        let id = "";
        if (edit((s) => (id = addCrease(s, draft[0], p).id), s.id)) {
          setSelectedCrease(id);
          setSelection({
            ...emptySelection("edge"),
            edges: [{ kind: "crease", id }],
          });
          setTool("fold");
          setDraft([]);
        }
      }
      return;
    }
    if (tool === "cut") {
      const points = changed ? [p] : [...draft, p];
      if (cutMode === "line" && points.length === 2) {
        if (replaceParts((s) => createCut(s, points))) {
          setDraft([]);
          setSelection(emptySelection("edge"));
        }
      } else setDraft(points);
      return;
    }
    if (hit.edge?.kind === "crease") {
      setSelectedCrease(hit.edge.id);
    } else setSelectedCrease(null);
    setSelection((old) => {
      const next = changed ? emptySelection(old.mode) : structuredClone(old);
      if (next.mode === "object") {
        const ids = old.objects || [sheet.id];
        next.objects = hit.shift
          ? ids.includes(s.id)
            ? ids.filter((id) => id !== s.id)
            : [...ids, s.id]
          : [s.id];
      } else if (hit.vertex && next.mode === "point") {
        next.points = hit.shift
          ? next.points.some((v) => sameRef(v, hit.vertex))
            ? next.points.filter((v) => !sameRef(v, hit.vertex))
            : [...next.points, hit.vertex]
          : [hit.vertex];
      } else if (hit.edge) {
        next.mode = "edge";
        next.edges = hit.shift
          ? next.edges.some((v) => sameRef(v, hit.edge))
            ? next.edges.filter((v) => !sameRef(v, hit.edge))
            : [...next.edges, hit.edge]
          : [hit.edge];
      } else if (next.mode === "face") {
        next.face = hit.face ?? 0;
        next.faceId = hit.faceId || faceEntities(s)[next.face]?.id;
      } else if (next.mode === "point") next.points = [];
      else if (next.mode === "edge") next.edges = [];
      return next;
    });
  };
  const pickNet = (
    id: string,
    p: V2,
    shift = false,
    pixelTolerance?: number,
  ) => {
    const s = project.sheets.find((s) => s.id === id)!;
    const tolerance =
      pixelTolerance ||
      Math.max(bounds(s.polygon).w, bounds(s.polygon).h) * 0.025;
    if (selection.mode === "point") {
      const v = vertices(s)
        .map((v) => ({
          ...v,
          d: Math.hypot(v.point[0] - p[0], v.point[1] - p[1]),
        }))
        .sort((a, b) => a.d - b.d)[0];
      if (v?.d < tolerance) {
        pick({ id, point: v.point, vertex: v.ref, shift });
        return;
      }
    }
    if (
      (selection.mode !== "point" &&
        selection.mode !== "object" &&
        !["crease", "hole", "cut", "assemble"].includes(tool)) ||
      tool === "fold" ||
      tool === "extend"
    ) {
      const e = edgeList(s)
        .map((e) => ({ ...e, d: nearestEdge(p, [e.a, e.b]).distance }))
        .sort((a, b) => a.d - b.d)[0];
      if (e?.d < tolerance) {
        pick({ id, point: p, edge: e.ref, shift });
        return;
      }
    }
    const face = panels(s, 0).panels.findIndex((v) => contains(p, v.polygon));
    if (
      contains(p, s.polygon) ||
      nearestEdge(p, s.polygon[0]).distance < tolerance
    )
      pick({ id, point: p, face: Math.max(0, face), shift });
  };
  const selectBox = (id: string, result: BoxSelection, shift = false) => {
    if (
      holeTarget ||
      parameterRef.current?.isPicking() ||
      placementRef.current?.isPicking() ||
      spatialRef.current?.isPicking()
    )
      return;
    setSelectedCrease(null);
    result.points = result.points.filter(
      (r, i, all) => !all.slice(0, i).some((v) => sameRef(v, r)),
    );
    result.edges = result.edges.filter(
      (r, i, all) => !all.slice(0, i).some((v) => sameRef(v, r)),
    );
    if (selection.mode === "object") {
      const objects = shift
        ? [
            ...new Set([
              ...(selection.objects || [sheet.id]),
              ...result.objects,
            ]),
          ]
        : result.objects;
      if (objects.length) setSelected(objects[0]);
      setSelection({ ...emptySelection("object"), objects });
    } else {
      if (id !== sheet.id) return;
      setSelection((old) => ({
        ...old,
        points:
          old.mode === "point"
            ? shift
              ? [
                  ...old.points,
                  ...result.points.filter(
                    (r) => !old.points.some((v) => sameRef(v, r)),
                  ),
                ]
              : result.points
            : [],
        edges:
          old.mode === "edge"
            ? shift
              ? [
                  ...old.edges,
                  ...result.edges.filter(
                    (r) => !old.edges.some((v) => sameRef(v, r)),
                  ),
                ]
              : result.edges
            : [],
      }));
    }
  };
  const selectedCount =
    selection.mode === "point"
      ? selection.points.length
      : selection.mode === "edge"
        ? selection.edges.length
        : selection.mode === "face"
          ? Number(selection.face !== null)
          : (selection.objects?.length ?? 1);
  const commitExtrusion = (result: ExtrusionResult) => {
    if (
      !command((p) => {
        const index = p.sheets.findIndex((s) => s.id === result.sheet.id);
        if (index < 0) throw Error("对象不存在");
        const base = p.sheets[index];
        const last = base.cad?.features.at(-1);
        if (last?.kind === "extrude" && last.hingeId === result.hingeId) {
          const rebuilt = structuredClone(base);
          const f = rebuilt.cad!.features.at(-1)!;
          if (f.kind === "extrude") {
            f.length = result.length;
            f.angle = result.angle;
            f.direction = result.direction;
          }
          p.sheets[index] = replaySheet(rebuilt);
        } else
          p.sheets[index] = appendFeature(base, extrusionFeature(base, result));
        // Validate the selection target before committing the geometry.
        extrusionEndEdge(p.sheets[index], result.hingeId);
        if (result.angle !== 0) p.view.fold = 1;
      })
    )
      return;
    const committed = projectRef.current.sheets.find(
      (s) => s.id === result.sheet.id,
    )!;
    const edge = extrusionEndEdge(committed, result.hingeId);
    setSelected(result.sheet.id);
    setSelection({ ...emptySelection("edge"), edges: [edge] });
    setSelectedCrease(null);
    setExtendDistance(result.length);
    setExtendAngle(result.angle);
    setLastExtrusion({ ...result, sheet: committed, edge });
    setExtrusionProgress(null);
  };
  const applyExtrude = (distance = extendDistance) => {
    try {
      if (selection.edges.length !== 1)
        throw Error("请一次选择一条外轮廓直边拉伸");
      commitExtrusion(
        angledExtrude(sheet, selection.edges[0], distance, extendAngle),
      );
    } catch (e) {
      notify(String(e));
    }
  };
  const changeExtrusion = (length: number, angle: number) => {
    if (!lastExtrusion) {
      setExtendDistance(length);
      setExtendAngle(angle);
      return;
    }
    try {
      commitExtrusion(
        angledExtrude(
          lastExtrusion.base,
          lastExtrusion.source,
          length,
          angle,
          lastExtrusion.direction,
          lastExtrusion.hingeId,
        ),
      );
    } catch (e) {
      notify(String(e));
    }
  };
  const creaseFromSelection = () => {
    let id = "";
    if (
      edit((s) => {
        let a: V2, b: V2;
        const edge = selection.edges[0];
        if (edge?.kind === "boundary") {
          const r =
              edge.ring === 0 && s.outlinePath
                ? s.outlinePath.map((n) => n.point)
                : s.polygon[edge.ring],
            v = r[edge.index],
            w = r[(edge.index + 1) % r.length],
            length = Math.hypot(w[0] - v[0], w[1] - v[1]),
            sign = area(s.polygon[0]) > 0 ? 1 : -1,
            n: V2 = [
              (-(w[1] - v[1]) / length) * creaseOffset * sign,
              ((w[0] - v[0]) / length) * creaseOffset * sign,
            ];
          a = [v[0] + n[0], v[1] + n[1]];
          b = [w[0] + n[0], w[1] + n[1]];
        } else {
          const center = selectionCenter(s, selection),
            bb = bounds(s.polygon);
          a =
            creaseAxis === "horizontal" ? [bb.x, center[1]] : [center[0], bb.y];
          b =
            creaseAxis === "horizontal"
              ? [bb.x + bb.w, center[1]]
              : [center[0], bb.y + bb.h];
        }
        id = addCrease(s, a, b).id;
      })
    ) {
      setSelectedCrease(id);
      setSelection({
        ...emptySelection("edge"),
        edges: [{ kind: "crease", id }],
      });
      setTool("fold");
      setDraft([]);
    }
  };
  const applyHole = () => {
    if (!holeCenter) return;
    if (
      replaceParts((s) => {
        const [x, y] = holeCenter;
        let ring: V2[];
        if (holeType === "circle") ring = circle(holeCenter, holeW / 2);
        else if (holeType === "free") {
          if (draft.length < 3) throw Error("至少点击三个轮廓点");
          ring = draft;
        } else {
          const shape = primitiveSheet(
            holeType === "rounded" ? "rounded" : "rectangle",
            [x - holeW / 2, y - holeH / 2],
            [x + holeW / 2, y + holeH / 2],
            radius,
          );
          ring = shape.polygon[0];
        }
        const parts = subtract(s, ring);
        if (!parts.length) throw Error("孔洞会移除整个纸样");
        return replacePolygons(s, parts);
      })
    ) {
      setHoleCenter(null);
      setDraft([]);
      setSelection(emptySelection(selection.mode));
    }
  };
  const editComponent = (axis: 0 | 1, value: number) => {
    if (selection.mode === "point" && selection.points.length === 1) {
      const ref = selection.points[0],
        point = vertices(sheet).find((v) => sameRef(v.ref, ref))!.point;
      edit((s) => {
        const changed = transformSelection(
          s,
          selection,
          axis === 0 ? [value - point[0], 0] : [0, value - point[1]],
        );
        Object.assign(s, changed);
      });
    }
  };
  const componentPoint =
    selection.mode === "point" && selection.points.length === 1
      ? vertices(sheet).find((v) => sameRef(v.ref, selection.points[0]))?.point
      : undefined;
  const resize = (axis: 0 | 1, size: number) => {
    const b = bounds(sheet.polygon),
      origin = axis === 0 ? b.x : b.y,
      factor = size / (axis === 0 ? b.w : b.h);
    replace(
      transformMaterial(
        sheet,
        (p) =>
          p.map((v, i) =>
            i === axis ? origin + (v - origin) * factor : v,
          ) as V2,
      ),
    );
  };
  const setView = (partial: Partial<Project["view"]>) =>
    setProject((p) => ({ ...p, view: { ...p.view, ...partial } }));
  const previewAngle = (value: number) => {
    if (
      selectedCrease &&
      sheet.folding?.lockedCreases.includes(selectedCrease)
    ) {
      notify("该折痕角度已锁定，请先解除锁定");
      return;
    }
    if (!rangeStart.current)
      rangeStart.current = structuredClone(projectRef.current);
    const next = structuredClone(projectRef.current),
      c = next.sheets
        .find((s) => s.id === sheet.id)
        ?.creases.find((c) => c.id === selectedCrease);
    if (!c) return;
    c.angle = value;
    const updated = next.sheets.find((s) => s.id === sheet.id)!;
    if (
      updated.formation &&
      updated.formation.report.basis !== formationSignature(updated)
    ) {
      updated.formation.report.status = "pending";
      updated.formation.report.stale = true;
      updated.formation.report.process.status = "unknown";
      updated.formation.report.messages = [
        ...new Set([
          ...updated.formation.report.messages,
          "工程几何或折角已变化，需要重新检查",
        ]),
      ];
    }
    projectRef.current = next;
    setProject(next);
  };
  const finishAngle = () => {
    if (!rangeStart.current) return;
    captureCadChanges(rangeStart.current!, projectRef.current);
    const before = rangeStart.current;
    setPast((p) => [...p, before].slice(-80));
    rangeStart.current = null;
    setFuture([]);
    setDirty(true);
  };
  const exportFiles = async () => {
    if (holeTarget) {
      notify("请先应用或取消孔位编辑");
      return;
    }
    try {
      if (exportFormat === "pdf") {
        const p = { ...project, sheets: exportAll ? project.sheets : [sheet] };
        if (
          await saveBytes(
            `${project.name}.pdf`,
            pdfProject(p, dimensions),
            "application/pdf",
            "pdf",
          )
        )
          notify("PDF 已导出");
      } else if (exportAll) {
        if (
          !(await saveBytes(
            `${project.name}_统一展开图.svg`,
            new TextEncoder().encode(svgWorkspace(project, dimensions)),
            "image/svg+xml",
            "svg",
          ))
        )
          return;
        notify("统一展开图 SVG 已导出，保留图形位置与毫米间距");
      } else {
        for (const s of exportAll ? project.sheets : [sheet])
          if (
            !(await saveBytes(
              `${s.name}.svg`,
              new TextEncoder().encode(svgSheet(s, dimensions)),
              "image/svg+xml",
              "svg",
            ))
          )
            return;
        notify("SVG 已导出，钢笔曲线保留为贝塞尔路径");
      }
      setExportOpen(false);
    } catch (e) {
      notify(`导出失败：${e}`);
    }
  };
  useEffect(() => {
    if (!project.sheets.some((s) => s.id === selected)) {
      setSelected(project.sheets[0].id);
      setSelection(emptySelection(selection.mode));
      setSelectedCrease(null);
    }
  }, [project.sheets, selected]);
  useEffect(() => {
    if (recovery) return;
    const timer = setTimeout(() => {
      try {
        localStorage.setItem(RECOVERY, JSON.stringify(project));
      } catch {
        notify("恢复空间不足，请保存工程文件");
      }
    }, 800);
    return () => clearTimeout(timer);
  }, [project, recovery, notify]);
  useEffect(() => {
    const before = (e: BeforeUnloadEvent) => {
      if (dirtyRef.current) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", before);
    let off: (() => void) | undefined,
      live = true;
    if (isTauri())
      void import("@tauri-apps/api/window").then(
        async ({ getCurrentWindow }) => {
          const unlisten = await getCurrentWindow().onCloseRequested(
            async (e) => {
              if (!dirtyRef.current) return;
              e.preventDefault();
              const { ask } = await import("@tauri-apps/plugin-dialog");
              if (
                await ask("当前工程尚未保存。是否退出？本地恢复快照会保留。", {
                  title: "BoxVisual",
                  kind: "warning",
                })
              ) {
                dirtyRef.current = false;
                await getCurrentWindow().destroy();
              }
            },
          );
          if (live) off = unlisten;
          else unlisten();
        },
      );
    return () => {
      live = false;
      off?.();
      window.removeEventListener("beforeunload", before);
    };
  }, []);
  const selectedDimensionBinding: DimensionBinding | undefined = (() => {
    try {
      if (selection.mode !== "edge" || selection.edges.length !== 1) return;
      const e = edgeEntity(sheet, selection.edges[0]);
      if (e.curved || e.id.includes(":unresolved:")) return;
      return {
        sheetId: sheet.id,
        edgeId: e.id,
        stage: sheet.cad!.features.at(-1)?.id || "base",
      };
    } catch {
      return;
    }
  })();
  const locateDimension = (binding: DimensionBinding) => {
    if (holeTarget) {
      notify("请先确定或取消当前绘孔草图");
      return;
    }
    const s = project.sheets.find((s) => s.id === binding.sheetId);
    if (!s) {
      notify("驱动对象不存在，请重新绑定");
      return;
    }
    const e = s.topology?.edges.find((e) =>
      binding.edgeId
        ? e.id === binding.edgeId
        : binding.extrusionId
          ? e.id === binding.extrusionId + ":side0"
          : e.featureId === (binding.holeId || binding.featureId),
    );
    if (!e) {
      if (binding.edgeId && s.creases.some((c) => c.id === binding.edgeId)) {
        setSelected(s.id);
        setTool("move");
        setSelection({
          ...emptySelection("edge"),
          edges: [{ kind: "crease", id: binding.edgeId }],
        });
      } else notify("当前结果中无法定位该驱动边，请检查后续切割或重新绑定");
      return;
    }
    setSelected(s.id);
    setTool("move");
    setHoleTarget(null);
    setSelectedCrease(null);
    setSelection({
      ...emptySelection("edge"),
      edges: [{ kind: "boundary", ring: e.ring, index: e.index, id: e.id }],
    });
  };
  const defineEdgeDimension = () => {
    try {
      if (holeTarget) throw Error("请先应用或取消孔位编辑");
      const ref = selection.edges[0];
      if (!ref) throw Error("请先选中一条直边");
      const e = edgeEntity(sheet, ref);
      setTool("move");
      if (e.id.includes(":unresolved:"))
        throw Error("该边来源已失效，请解除引用并重新选边");
      if (e.curved) throw Error("曲线请使用孔直径或宽高参数");
      parameterRef.current?.define({
        sheetId: sheet.id,
        edgeId: e.id,
        stage: sheet.cad!.features.at(-1)?.id || "base",
      });
    } catch (e) {
      notify(String(e));
    }
  };
  const changeHoleBatch = (next: HoleBatchFeature) => {
    const old = holeRef.current.batch;
    if (old) {
      holePast.current.push(structuredClone(old));
      holeFuture.current = [];
    }
    setHoleBatch(next);
    setHoleIds((ids) =>
      ids.filter((id) => next.holes.some((h) => h.id === id)),
    );
    setHoleError("");
  };
  const holeUndo = (redo = false) => {
    const from = redo ? holeFuture.current : holePast.current,
      to = redo ? holePast.current : holeFuture.current;
    if (!from.length || !holeRef.current.batch) return;
    to.push(holeRef.current.batch);
    setHoleBatch(from.pop()!);
    setHoleIds([]);
    setHoleDraft(null);
  };
  useEffect(() => {
    if (holeTarget && !holeBatch) {
      const source = project.sheets.find((s) => s.id === holeTarget.sheetId)!;
      setHoleBase(structuredClone(source));
      setHoleBatch(newBatch(holeTarget.faceId));
      setHoleIds([]);
      setHoleEditId(undefined);
      holePast.current = [];
      holeFuture.current = [];
    }
  }, [holeTarget, holeBatch]);
  const finishHoleDraft = (draft?: HoleDraft | null) => {
    if (holeBusy) return;
    const d = draft || holeRef.current.draft,
      base = holeRef.current.base,
      batch = holeRef.current.batch;
    if (!d || !d.closed || !base || !batch) return;
    try {
      const item = itemFromDraft(base, d);
      changeHoleBatch({
        ...structuredClone(batch),
        holes: [...structuredClone(batch.holes), item],
      });
      setHoleIds([item.id]);
      setHoleDraft(null);
    } catch (e) {
      setHoleError(String(e));
    }
  };
  const closeHoleEditor = () => {
    holeDragStart.current = null;
    holeWorker.current?.terminate();
    setHoleBusy(false);
    setHoleTarget(null);
    setHoleBatch(null);
    setHoleBase(null);
    setHoleDraft(null);
    setHoleIds([]);
    setHoleError("");
    pendingHoleParameter.current = null;
    scene.current?.cancel();
    setTool("move");
    setSelection(emptySelection("edge"));
  };
  const selectedBatchFeature = sheet.cad?.features.find(
    (f) =>
      f.kind === "holeBatch" &&
      f.holes.some((h) => h.id === chosenEdge?.featureId),
  );
  const selectedHoleDisplay = useMemo(() => {
    try {
      return selectedBatchFeature?.kind === "holeBatch"
        ? resolveBatch(
            batchBefore(sheet, selectedBatchFeature.id),
            selectedBatchFeature,
          ).find((h) => h.item.id === chosenEdge?.featureId)
        : undefined;
    } catch {
      return undefined;
    }
  }, [sheet, selectedBatchFeature, chosenEdge?.featureId]);
  const selectedHoleGroupId = selectedBatchFeature?.id || selectedHole?.id;
  const editHoleGroup = (featureId: string) => {
    if (holeTarget) {
      notify("请先应用或取消当前孔组");
      return;
    }
    try {
      const feature = sheet.cad!.features.find((f) => f.id === featureId)!;
      const batch = asBatch(feature),
        base = batchBefore(sheet, featureId);
      setHoleBase(base);
      setHoleBatch(batch);
      setHoleEditId(featureId);
      setHoleIds(batch.holes[0] ? [batch.holes[0].id] : []);
      holePast.current = [];
      holeFuture.current = [];
      setHoleTarget({ sheetId: sheet.id, faceId: batch.faceId });
      setTool("select");
      setHoleError("");
      setSelection(emptySelection("face"));
    } catch (e) {
      notify(String(e));
    }
  };
  const commitHoleSketch = () => {
    if (!holeBatch || !holeBase || !holeTarget || holeBusy) return;
    if (holeDraft) {
      setHoleError("请先闭合并加入当前绘制轮廓，或按 Esc 取消该轮廓");
      return;
    }
    const errors = batchErrors(holeBase, holeBatch);
    if (Object.keys(errors).length) {
      setHoleError("请修复标红孔后应用");
      return;
    }
    const proposed = structuredClone(projectRef.current),
      target = proposed.sheets.find((s) => s.id === holeTarget.sheetId)!,
      batch = structuredClone(holeBatch),
      stamp = projectRef.current.updated;
    if (holeEditId) {
      const i = target.cad!.features.findIndex((f) => f.id === holeEditId);
      target.cad!.features[i] = batch;
    } else target.cad!.features.push(batch);
    setHoleBusy(true);
    setHoleError("");
    const w = new Worker(new URL("./parameter.worker.ts", import.meta.url), {
      type: "module",
    });
    holeWorker.current = w;
    const revision = crypto.randomUUID();
    w.onmessage = (e) => {
      if (holeWorker.current !== w || e.data.revision !== revision) return;
      w.terminate();
      setHoleBusy(false);
      if (e.data.error) {
        setHoleError(e.data.error);
        return;
      }
      if (projectRef.current.updated !== stamp) {
        setHoleError("工程已变化，请重新应用");
        return;
      }
      const next = e.data.project as Project;
      if (
        !command((p) => Object.assign(p, { ...next, view: p.view }), {
          allowDraft: true,
          skipCapture: true,
        })
      )
        return;
      const pending = pendingHoleParameter.current;
      closeHoleEditor();
      notify("孔组已更新，可从孔组列表再次编辑");
      if (pending)
        setTimeout(
          () =>
            parameterRef.current?.define({
              sheetId: target.id,
              featureId: batch.id,
              holeId: pending.holeId,
              property: pending.property,
              stage: batch.id,
            }),
          0,
        );
    };
    w.onerror = (e) => {
      setHoleBusy(false);
      setHoleError("孔组重建失败：" + e.message);
      w.terminate();
    };
    w.postMessage({ revision, project: proposed });
  };
  const cancelHole = () => {
    scene.current?.cancel();
    setHoleDraft(null);
  };
  const displayProject = useMemo(
    () =>
      holeTarget && holeBase
        ? {
            ...project,
            sheets: project.sheets.map((s) =>
              s.id === holeTarget.sheetId ? holeBase : s,
            ),
          }
        : project,
    [project, holeBase, holeTarget?.sheetId],
  );
  let holeOverlays: HoleOverlay[] = [];
  if (holeBatch && holeBase) {
    try {
      const errors = batchErrors(holeBase, holeBatch);
      holeOverlays = resolveBatch(holeBase, holeBatch, true).map((h) => ({
        id: h.item.id,
        shape: h.shape,
        center: h.center,
        number: h.number,
        selected: holeIds.includes(h.item.id),
        enabled: h.item.enabled,
        error: errors[h.item.id],
        nodes:
          h.profile.kind === "pen"
            ? h.profile.nodes?.map((n) => {
                const r = (h.rotation * Math.PI) / 180,
                  turn = (p: V2): V2 => [
                    h.center[0] + p[0] * Math.cos(r) - p[1] * Math.sin(r),
                    h.center[1] + p[0] * Math.sin(r) + p[1] * Math.cos(r),
                  ];
                return {
                  point: turn(n.point),
                  ...(n.in ? { in: turn(n.in) } : {}),
                  ...(n.out ? { out: turn(n.out) } : {}),
                };
              })
            : undefined,
      }));
    } catch {}
  }
  const selectHoles = (ids: string[]) => {
    setHoleIds(ids);
  };
  const pickHole = (id: string, shift = false) =>
    setHoleIds((old) =>
      shift
        ? old.includes(id)
          ? old.filter((v) => v !== id)
          : [...old, id]
        : old.includes(id)
          ? old
          : [id],
    );
  const holeDragStart = useRef<HoleBatchFeature | null>(null);
  const holeCopyDrag = useRef<{
    batch: HoleBatchFeature;
    ids: string[];
    originalIds: string[];
  } | null>(null);
  const moveHoles = (delta: V2, end = false, copy = false, cancel = false) => {
    if (holeBusy) return;
    const state = holeRef.current;
    if (!state.batch || !state.base) return;
    if (!holeDragStart.current)
      holeDragStart.current = structuredClone(state.batch);
    const original = holeDragStart.current;
    if (cancel) {
      setHoleBatch(original);
      if (holeCopyDrag.current) setHoleIds(holeCopyDrag.current.originalIds);
      holeDragStart.current = null;
      holeCopyDrag.current = null;
      return;
    }
    if (copy && !holeCopyDrag.current) {
      try {
        const copies = duplicateHoleSelection(state.base, original, state.ids);
        holeCopyDrag.current = { ...copies, originalIds: [...state.ids] };
        setHoleIds(copies.ids);
      } catch (e) {
        notify(String(e));
        holeDragStart.current = null;
        return;
      }
    }
    const ids = holeCopyDrag.current?.ids || state.ids,
      b = structuredClone(holeCopyDrag.current?.batch || original),
      box = bounds(faceById(state.base, b.faceId).polygon);
    for (const id of ids) {
      const h = b.holes.find((h) => h.id === id)!;
      if (!h) continue;
      const p = b.patterns.find((p) => p.members.includes(id));
      if (p && p.sourceId !== id) {
        if (!ids.includes(p.sourceId))
          h.offset = [
            (h.offset?.[0] || 0) + delta[0],
            (h.offset?.[1] || 0) + delta[1],
          ];
      } else h.uv = [h.uv[0] + delta[0] / box.w, h.uv[1] + delta[1] / box.h];
    }
    setHoleBatch(b);
    if (end) {
      holePast.current.push(original);
      holeFuture.current = [];
      holeDragStart.current = null;
      holeCopyDrag.current = null;
    }
  };
  const editHoleNode = (
    id: string,
    index: number,
    side: "point" | "in" | "out",
    point: V2,
    end = false,
  ) => {
    if (holeBusy) return;
    const state = holeRef.current;
    if (!state.batch || !state.base) return;
    if (!holeDragStart.current)
      holeDragStart.current = structuredClone(state.batch);
    const original = holeDragStart.current,
      b = structuredClone(original),
      r = resolveBatch(state.base, original, true).find(
        (h) => h.item.id === id,
      )!,
      h = b.holes.find((h) => h.id === id)!,
      angle = (-r.rotation * Math.PI) / 180,
      dx = point[0] - r.center[0],
      dy = point[1] - r.center[1],
      v: V2 = [
        dx * Math.cos(angle) - dy * Math.sin(angle),
        dx * Math.sin(angle) + dy * Math.cos(angle),
      ];
    h.profile = structuredClone(r.profile);
    h.rotation = r.rotation;
    h.independent = true;
    const node = h.profile.nodes![index];
    if (side === "point") {
      const delta = [v[0] - node.point[0], v[1] - node.point[1]];
      if (node.in) node.in = [node.in[0] + delta[0], node.in[1] + delta[1]];
      if (node.out) node.out = [node.out[0] + delta[0], node.out[1] + delta[1]];
    }
    node[side] = v;
    const bb = bounds([flattenPath(h.profile.nodes!)]);
    h.profile.width = Math.max(0.1, bb.w);
    h.profile.height = Math.max(0.1, bb.h);
    setHoleBatch(b);
    if (end) {
      holePast.current.push(original);
      holeFuture.current = [];
      holeDragStart.current = null;
    }
  };
  const boxHoles = (a: V2, b: V2, shift = false) => {
    const ids = holeOverlays
      .filter(
        (h) =>
          h.center[0] >= Math.min(a[0], b[0]) &&
          h.center[0] <= Math.max(a[0], b[0]) &&
          h.center[1] >= Math.min(a[1], b[1]) &&
          h.center[1] <= Math.max(a[1], b[1]),
      )
      .map((h) => h.id);
    setHoleIds((old) => (shift ? [...new Set([...old, ...ids])] : ids));
  };
  const activeViewRef = useRef(activeView);
  activeViewRef.current = activeView;
  const actionRef = useRef({
    save,
    open,
    undo,
    redo,
    switchTool,
    chooseMode,
    remove,
    duplicate,
    defineEdgeDimension,
  });
  actionRef.current = {
    save,
    open,
    undo,
    redo,
    switchTool,
    chooseMode,
    remove,
    duplicate,
    defineEdgeDimension,
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        (e.target as HTMLElement).closest(
          "input,textarea,select,[contenteditable]",
        )
      )
        return;
      const a = actionRef.current;
      if (scene.current?.isDragging() && e.key !== "Escape") return;
      if (e.ctrlKey || e.metaKey) {
        const k = e.key.toLowerCase();
        if (k === "s") {
          e.preventDefault();
          void a.save();
        } else if (k === "o") {
          e.preventDefault();
          void a.open();
        } else if (k === "z") {
          e.preventDefault();
          e.shiftKey ? a.redo() : a.undo();
        } else if (k === "y") {
          e.preventDefault();
          a.redo();
        } else if (k === "d") {
          e.preventDefault();
          a.duplicate();
        }
        return;
      }
      const mode = modes.find((m) => m.key === e.key);
      if (mode) {
        a.chooseMode(mode.id);
        return;
      }
      if (e.key === "Delete") {
        a.remove();
        return;
      }
      if (e.key === "F1" || e.key === "?") {
        e.preventDefault();
        setHelp(true);
        return;
      }
      if (e.key === "Home") {
        e.preventDefault();
        if (activeViewRef.current === "net") netRef.current?.fit();
        else scene.current?.fit();
        return;
      }
      if (e.key.toLowerCase() === "l") {
        a.defineEdgeDimension();
        return;
      }
      if (e.key.toLowerCase() === "s") {
        setSnap((old) => !old);
        return;
      }
      if (e.key === "Escape") {
        setHoleDraft(null);
        parameterRef.current?.cancel();
        placementRef.current?.cancel();
        spatialRef.current?.cancel();
        setConstraintMenu(null);
        setLastExtrusion(null);
        setDraft([]);
        setHoleCenter(null);
        setAssemblySource(null);
        setExportOpen(false);
        setHelp(false);
        return;
      }
      const t = tools.find((t) => t.key === e.key.toUpperCase());
      if (t) a.switchTool(t.id);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  return (
    <div className="app-shell editor-v2">
      {constraintMenu && (
        <div
          className="constraint-menu-shade"
          onPointerDown={() => setConstraintMenu(null)}
          onContextMenu={(e) => {
            e.preventDefault();
          }}
        >
          <div
            className="constraint-menu"
            role="menu"
            aria-label="几何约束菜单"
            style={{ left: constraintMenu.x, top: constraintMenu.y }}
            onPointerDown={(e) => e.stopPropagation()}
          >
            {constraintMenu.net && (
              <>
                <strong>二维纸样约束</strong>
                <button
                  role="menuitem"
                  onClick={() => {
                    setConstraintMenu(null);
                    placementRef.current?.start();
                    setTimeout(
                      () =>
                        document
                          .querySelector('[data-panel="placement"]')
                          ?.scrollIntoView({ block: "nearest" }),
                      0,
                    );
                  }}
                >
                  距离与居中锁定（只移动独立图形）
                </button>
                <button
                  role="menuitem"
                  onClick={() => {
                    setConstraintMenu(null);
                    defineEdgeDimension();
                  }}
                >
                  定义尺寸 / 等长公式
                </button>
              </>
            )}
            <strong>三维姿态约束 · 当前所选点 / 边 / 面</strong>
            {Object.entries(spatialLabels).map(([kind, label]) => (
              <button
                role="menuitem"
                key={kind}
                onClick={() => {
                  setConstraintMenu(null);
                  spatialRef.current?.start(kind as SpatialKind);
                }}
              >
                {label}
              </button>
            ))}
            <small>右键拖动仍可旋转视图</small>
          </div>
        </div>
      )}
      <header className="app-header">
        <div className="brand">
          <div className="brand-symbol">
            <Box size={24} strokeWidth={1.5} />
          </div>
          <span>
            Box<span className="brand-light">Visual</span>
            <small>纸结构工作台</small>
          </span>
        </div>
        <span className="header-divider" />
        <div className="project-title">
          <input
            aria-label="工程名称"
            value={project.name}
            onChange={(e) => command((p) => (p.name = e.target.value))}
          />
          <span className={dirty ? "dirty-dot" : "saved-dot"} />
          <small>{dirty ? "未保存" : "本地工作区"}</small>
        </div>
        <div className="header-actions">
          <AutoFormationPanel
            sheets={project.sheets}
            selectedId={sheet.id}
            selectedFace={selection.mode === "face" ? selection.face : null}
            blocked={!!holeTarget}
            onApply={(out, basis) => {
              const applied = command(
                (p) => {
                  const i = p.sheets.findIndex((s) => s.id === out.id);
                  if (i < 0 || formationSignature(p.sheets[i]) !== basis)
                    throw Error("工程已变化，请重新分析。");
                  p.sheets[i] = out;
                  p.view.fold = 1;
                },
                { keepNetPosition: true },
              );
              if (applied) {
                setSelected(out.id);
                setSelectedCrease(null);
                setSelection(emptySelection("object"));
                setTimeout(() => scene.current?.fit(), 150);
                notify(
                  "已应用成型候选，可撤销并继续调整折角；修改后须重新检查。",
                );
              }
              return applied;
            }}
          />
          <IllustratorPanel
            project={project}
            blocked={!!holeTarget}
            notify={notify}
            onImport={(sheets) =>
              command((p) => {
                const old = netBounds(p.sheets),
                  incoming = netBounds(sheets),
                  dx = old.x + old.w + 40 - incoming.x;
                for (const s of sheets) {
                  s.netPosition = [netOrigin(s)[0] + dx, netOrigin(s)[1]];
                  s.position = [
                    s.position[0] + dx,
                    s.position[1],
                    s.position[2],
                  ];
                }
                p.sheets.push(...sheets);
                p.version = 9;
                p.view.fold = 1;
                p.view.showNet = true;
              })
            }
          />
          <Button
            className="quiet-btn"
            title="新建工程"
            onClick={() => reset(blankProject())}
          >
            <Plus size={16} />
            新建
          </Button>
          <Button
            className="icon-btn"
            title="打开工程 Ctrl+O"
            onClick={() => void open()}
          >
            <FolderOpen size={18} />
          </Button>
          <Button
            className="quiet-btn"
            title="保存工程 Ctrl+S"
            onClick={() => void save()}
          >
            <Save size={16} />
            保存
          </Button>
          <Button
            className="primary-btn"
            onClick={() => {
              if (holeTarget) notify("请先应用或取消孔位编辑");
              else setExportOpen(true);
            }}
          >
            <Download size={16} />
            导出展开图
          </Button>
        </div>
      </header>
      <div className="workspace-bar">
        <div className="history">
          <Button
            className="icon-btn"
            title="撤销 Ctrl+Z"
            disabled={!past.length}
            onClick={undo}
          >
            <Undo2 size={17} />
          </Button>
          <Button
            className="icon-btn"
            title="重做 Ctrl+Shift+Z"
            disabled={!future.length}
            onClick={redo}
          >
            <Redo2 size={17} />
          </Button>
          <span className="bar-divider" />
          <div className="example-menu">
            <Button
              className="text-btn"
              onClick={() => setExamplesOpen(!examplesOpen)}
            >
              示例结构
              <ChevronDown size={13} />
            </Button>
            {examplesOpen && (
              <div className="dropdown">
                {[
                  ["box", "折叠托盘"],
                  ["insert", "插接结构"],
                  ["liner", "外盒与内衬"],
                ].map(([k, n]) => (
                  <button
                    key={k}
                    onClick={() =>
                      reset(example(k as "box" | "insert" | "liner"))
                    }
                  >
                    <Box size={15} />
                    {n}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
        <div className="selection-modes">
          {modes.map((m) => (
            <button
              key={m.id}
              className={selection.mode === m.id ? "active" : ""}
              onClick={() => chooseMode(m.id)}
              title={`${m.label}模式 (${m.key})`}
              aria-label={`${m.label}模式`}
            >
              <m.icon size={16} />
              <span>{m.label}</span>
              <kbd>{m.key}</kbd>
            </button>
          ))}
        </div>
        <div className="workspace-options">
          <label>
            <input
              type="checkbox"
              checked={snap}
              onChange={(e) => setSnap(e.target.checked)}
            />
            吸附
          </label>
          <span>毫米 / mm</span>
        </div>
      </div>
      <div className="creation-bar">
        <span className="creation-caption">创建</span>
        <Button className="creation-btn" title="添加平面" onClick={addPlane}>
          <Plus size={15} />
          <Square size={15} />
          平面
        </Button>
        <span className="bar-divider" />
        <Button
          className={`creation-btn ${tool === "pen" ? "active" : ""}`}
          onClick={() => switchTool("pen")}
        >
          <PenTool size={15} />
          钢笔<kbd>P</kbd>
        </Button>
        {shapeTools.map((t) => (
          <Button
            key={t.id}
            className={`creation-btn ${tool === t.id ? "active" : ""}`}
            onClick={() => switchTool(t.id)}
          >
            <t.icon size={15} />
            {t.label}
          </Button>
        ))}
        <Button
          className="creation-btn"
          onClick={() => setParameterOpen((v) => !v)}
        >
          ƒ 参数
        </Button>
        <span className="creation-spacer" />
        {holeTarget ? (
          <span className="creation-tip">
            正在所选面上绘孔 · 画完后点击右侧确定
          </span>
        ) : drawingCount > 0 ? (
          <>
            <span className="drawing-count">{drawingCount} 个节点</span>
            <Button
              className="creation-btn accent"
              onClick={() =>
                activeView === "net"
                  ? netRef.current?.finishDrawing()
                  : scene.current?.finishDrawing()
              }
            >
              <Check size={14} />
              闭合轮廓
            </Button>
            <Button
              className="icon-btn"
              title="取消绘制"
              onClick={() => scene.current?.cancel()}
            >
              <X size={14} />
            </Button>
          </>
        ) : (
          <span className="creation-tip">
            选边后 Ctrl＋拖轴拉伸，右侧可调整角度
          </span>
        )}
      </div>
      {recovery && (
        <div className="recovery-banner">
          <Info size={15} />
          <span>发现恢复工程：{recovery.name}</span>
          <Button
            onClick={() => {
              reset(recovery);
              setRecovery(null);
            }}
          >
            恢复工程
          </Button>
          <Button onClick={() => setRecovery(null)}>忽略</Button>
        </div>
      )}
      <main className="workspace">
        <aside className="tool-rail">
          <div>
            {tools.map((t) => (
              <button
                key={t.id}
                className={`tool ${tool === t.id ? "active" : ""}`}
                aria-label={t.label}
                title={`${t.label} (${t.key})`}
                onClick={() => switchTool(t.id)}
              >
                <t.icon size={20} strokeWidth={1.6} />
                <span>{t.label}</span>
              </button>
            ))}
          </div>
          <button
            className="tool help-tool"
            onClick={() => setHelp(true)}
            title="操作指南"
          >
            <Keyboard size={20} />
            <span>指南</span>
          </button>
        </aside>
        <section
          ref={columnRef}
          className={`canvas-column ${maximized ? "max-" + maximized : ""}`}
        >
          <div className="viewport" onPointerEnter={() => setActiveView("3d")}>
            <Scene
              groupMembers={groupHighlight}
              linkedFold={linkedFold}
              onContext={(x, y) => {
                if (!holeTarget)
                  setConstraintMenu({
                    x: Math.min(x, window.innerWidth - 240),
                    y: Math.max(8, Math.min(y, window.innerHeight - 460)),
                  });
              }}
              ref={scene}
              project={displayProject}
              selected={sheet.id}
              selection={selection}
              selectedCrease={selectedCrease}
              tool={tool}
              transparent={transparent}
              displayMode={displayMode}
              onMove={setLastMove}
              activeView={activeView}
              snap={snap}
              snapStep={snapStep}
              radius={radius}
              visible={maximized !== "net"}
              hover={hover}
              onHover={setHover}
              holeTarget={holeTarget}
              holeDraft={holeDraft}
              onSketch={(d) => {
                if (!holeBusy) setHoleDraft(d);
              }}
              onEditHole={() => {
                if (selectedHoleGroupId) editHoleGroup(selectedHoleGroupId);
              }}
              onSketchFinish={finishHoleDraft}
              holeOverlays={holeOverlays}
              onHolePick={pickHole}
              onHoleMove={moveHoles}
              onBoxSelect={selectBox}
              onHoleNode={editHoleNode}
              onHoleBox={boxHoles}
              draft={
                tool === "hole" && holeCenter && holeType !== "free"
                  ? [holeCenter]
                  : draft
              }
              onPick={pick}
              onCommit={(s) => replace(s)}
              onObjectsCommit={commitObjects}
              onExtrude={applyExtrude}
              extrudeAngle={extendAngle}
              onExtrusion={commitExtrusion}
              onExtrusionProgress={(params) => {
                setExtrusionProgress(params);
                if (params) {
                  setLastExtrusion(null);
                  setExtendDistance(params.length);
                  setExtendAngle(params.angle);
                }
              }}
              onFold={fold}
              onCreate={addObject}
              onDrawing={setDrawingCount}
              onError={notify}
              onWarnings={setWarnings}
              onStats={setStats}
            />
            <div className="viewport-heading">
              <div className="eyebrow">
                <span />
                PAPER MODELING STUDIO
              </div>
              <h1>{project.name}</h1>
              <p>
                {project.sheets.length} 个对象 <span>·</span>{" "}
                {modes.find((m) => m.id === selection.mode)?.label}模式{" "}
                <span>·</span>{" "}
                {selectedCount
                  ? `已选 ${selectedCount} 个元素`
                  : "单击选择元素"}
              </p>
            </div>
            <div className="view-controls">
              <Button
                className="view-btn"
                title="最大化三维视图"
                onClick={() => setMaximized(maximized === "3d" ? null : "3d")}
              >
                <Maximize size={15} />
              </Button>
              <select
                className="display-select"
                aria-label="视图显示模式"
                value={displayMode}
                onChange={(e) =>
                  setDisplayMode(e.target.value as typeof displayMode)
                }
              >
                <option value="edges">实体带边线</option>
                <option value="solid">实体</option>
                <option value="wire">线框</option>
              </select>
              <Button
                className="view-btn"
                title="适配视图"
                onClick={() => scene.current?.fit()}
              >
                <Maximize size={17} />
              </Button>
              <Button
                className="view-btn"
                title="透明查看"
                onClick={() => setTransparent(!transparent)}
              >
                {transparent ? <EyeOff size={17} /> : <Eye size={17} />}
              </Button>
              <span className="view-control-divider" />
              <Button
                className="view-btn text"
                title="俯视"
                onClick={() => scene.current?.view("top")}
              >
                顶
              </Button>
              <Button
                className="view-btn text"
                title="正视"
                onClick={() => scene.current?.view("front")}
              >
                前
              </Button>
              <Button
                className="view-btn text"
                title="透视复位"
                onClick={() => scene.current?.view("iso")}
              >
                3D
              </Button>
              {(
                [
                  ["right", "右"],
                  ["left", "左"],
                  ["back", "后"],
                  ["bottom", "底"],
                ] as const
              ).map(([view, text]) => (
                <Button
                  key={view}
                  className="view-btn text"
                  title={text + "视图"}
                  onClick={() => scene.current?.view(view)}
                >
                  {text}
                </Button>
              ))}
            </div>
            <div className="navigation-tip">
              右键拖动旋转 · Shift＋右键 / 中键平移 · 滚轮缩放
            </div>
            {warnings.length > 0 && (
              <div className="warning-chip">
                <Info size={14} />
                <span>{warnings.join("；")}</span>
              </div>
            )}
            <div className="axis-legend">
              <span className="axis-x">X</span>
              <span className="axis-y">Y</span>
              <span className="axis-z">Z</span>
              <small>
                {selection.mode === "object"
                  ? "世界坐标 · Y 向上"
                  : "边：拖轴改尺寸 · Alt 拖轴折纸联动"}
              </small>
            </div>
            <div className="canvas-bottom">
              <div className="tool-hint">
                {active ? (
                  <active.icon size={16} />
                ) : shape ? (
                  <shape.icon size={16} />
                ) : (
                  <Layers3 size={16} />
                )}
                <span>
                  {shape
                    ? "在工作平面上拖动绘制，或在右侧输入尺寸创建"
                    : active?.hint || "依次点击两张纸的装配定位点"}
                </span>
                <kbd>ESC</kbd>
              </div>
              <div className="fold-control">
                <Rotate3D size={17} />
                <span>展开</span>
                <input
                  aria-label="整体折叠进度"
                  type="range"
                  min="0"
                  max="1"
                  step=".01"
                  value={project.view.fold}
                  onChange={(e) => setView({ fold: Number(e.target.value) })}
                />
                <span>折叠</span>
                <strong>
                  {Math.round(project.view.fold * 100)}
                  <small>%</small>
                </strong>
              </div>
            </div>
          </div>
          <div
            className="viewport-divider"
            role="separator"
            aria-label="调整展开图区域大小"
            aria-orientation="horizontal"
            tabIndex={0}
            onDoubleClick={() => {
              setSplitRatio(0.7);
              localStorage.setItem("boxvisual.split", ".7");
            }}
            onPointerDown={(e) => {
              resizing.current = true;
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              if (!resizing.current || maximized) return;
              const b = columnRef.current!.getBoundingClientRect(),
                ratio = Math.max(
                  180 / b.height,
                  Math.min(1 - 160 / b.height, (e.clientY - b.top) / b.height),
                );
              setSplitRatio(ratio);
              localStorage.setItem("boxvisual.split", String(ratio));
            }}
            onPointerUp={() => (resizing.current = false)}
            onKeyDown={(e) => {
              if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                e.preventDefault();
                setSplitRatio((r) =>
                  Math.max(
                    0.25,
                    Math.min(0.75, r + (e.key === "ArrowUp" ? -0.05 : 0.05)),
                  ),
                );
              }
            }}
          />
          <section
            style={{
              height:
                maximized === "net"
                  ? "100%"
                  : project.view.showNet
                    ? (1 - splitRatio) * 100 + "%"
                    : "42px",
            }}
            className={`net-panel ${project.view.showNet ? "" : "collapsed"}`}
          >
            <div className="net-header">
              <div>
                <PanelBottom size={16} />
                <strong>统一展开图</strong>
                <span className="subtle">点线面选择同步 · 矢量纸样</span>
              </div>
              <div className="net-header-right">
                <label
                  className="net-label-toggle"
                  title="低对比度显示直边长度；双击尺寸可编辑"
                >
                  <input
                    type="checkbox"
                    aria-label="展开图显示边长"
                    checked={netLengths}
                    onChange={(e) => {
                      setNetLengths(e.target.checked);
                      localStorage.setItem(
                        "boxvisual.net.lengths",
                        String(e.target.checked),
                      );
                    }}
                  />
                  边长
                </label>
                <label
                  className="net-label-toggle"
                  title="显示折痕角度与对象旋转角度"
                >
                  <input
                    type="checkbox"
                    aria-label="展开图显示角度"
                    checked={netAngles}
                    onChange={(e) => {
                      setNetAngles(e.target.checked);
                      localStorage.setItem(
                        "boxvisual.net.angles",
                        String(e.target.checked),
                      );
                    }}
                  />
                  角度
                </label>
                <Button
                  className="icon-btn small"
                  title="展开图适配全部"
                  onClick={() => netRef.current?.fit()}
                >
                  <Maximize size={14} />
                </Button>
                <Button
                  className="icon-btn small"
                  title="展开图定位选中项"
                  onClick={() => netRef.current?.focus()}
                >
                  <Scan size={14} />
                </Button>
                <span className="legend cut">切线</span>
                <span className="legend mountain">山折</span>
                <span className="legend valley">谷折</span>
                <Button
                  className="icon-btn small"
                  title="放大展开图"
                  onClick={() => {
                    setMaximized(maximized === "net" ? null : "net");
                    setView({ showNet: true });
                  }}
                >
                  <Maximize size={14} />
                </Button>
                <Button
                  className="icon-btn small"
                  title="收起展开图"
                  onClick={() => {
                    if (maximized === "net") setMaximized(null);
                    setView({ showNet: !project.view.showNet });
                  }}
                >
                  {project.view.showNet ? (
                    <ChevronDown size={16} />
                  ) : (
                    <ChevronUp size={16} />
                  )}
                </Button>
              </div>
            </div>
            {true && (
              <div className="net-body">
                <div className="net-sheets">
                  {project.sheets.map((s, i) => (
                    <button
                      key={s.id}
                      className={s.id === sheet.id ? "active" : ""}
                      onClick={() => chooseObject(s.id)}
                    >
                      <span className="sheet-index">
                        {String(i + 1).padStart(2, "0")}
                      </span>
                      <span>{s.name}</span>
                      <ChevronRight size={12} />
                    </button>
                  ))}
                </div>
                <Net
                  groupMembers={groupHighlight}
                  onLineSelection={(refs) =>
                    setGroupLineMembers(
                      refs.map((r) => ({
                        ...r,
                        kind: r.kind === "crease" ? "crease" : "cut",
                      })),
                    )
                  }
                  onDeleteLines={removeNetLines}
                  showLengths={netLengths}
                  showAngles={netAngles}
                  onDimension={editNetDimension}
                  onContext={(x, y) =>
                    setConstraintMenu({
                      x: Math.min(x, window.innerWidth - 240),
                      y: Math.max(8, Math.min(y, window.innerHeight - 540)),
                      net: true,
                    })
                  }
                  active={activeView === "net"}
                  ref={netRef}
                  onCamera={(id, camera) =>
                    setView({
                      netCamera: camera,
                    })
                  }
                  onActive={() => setActiveView("net")}
                  hover={hover}
                  onHover={setHover}
                  tool={tool}
                  holeTarget={holeTarget}
                  holeDraft={holeDraft}
                  onSketch={setHoleDraft}
                  onEditHole={() => {
                    if (selectedHoleGroupId) editHoleGroup(selectedHoleGroupId);
                  }}
                  onSketchFinish={finishHoleDraft}
                  holeOverlays={holeOverlays}
                  onHolePick={pickHole}
                  onHoleMove={moveHoles}
                  onBoxSelect={selectBox}
                  onObjectDrag={(id, delta, copy) => {
                    const ids = (selection.objects || [sheet.id]).includes(id)
                      ? selection.objects || [sheet.id]
                      : [id];
                    commitObjects(
                      project.sheets
                        .filter((sh) => ids.includes(sh.id))
                        .map((sh) => ({
                          ...structuredClone(sh),
                          netPosition: [
                            netOrigin(sh)[0] + delta[0],
                            netOrigin(sh)[1] + delta[1],
                          ],
                          position: [
                            sh.position[0] + delta[0],
                            sh.position[1],
                            sh.position[2] + delta[1],
                          ],
                        })),
                      copy,
                    );
                  }}
                  onCreate={addObject}
                  onError={notify}
                  onDrawing={setDrawingCount}
                  onHoleNode={editHoleNode}
                  onHoleBox={boxHoles}
                  radius={radius}
                  project={displayProject}
                  selected={sheet.id}
                  crease={selectedCrease}
                  onPick={pickNet}
                  selection={selection}
                  draft={draft}
                />
              </div>
            )}
          </section>
        </section>
        <aside className="properties">
          <div className="properties-header">
            <span>对象与属性</span>
            <button
              className="panel-reset"
              title="所有悬浮面板停靠回属性栏"
              onClick={() =>
                window.dispatchEvent(new Event("boxvisual:reset-panels"))
              }
            >
              重置面板
            </button>
            <span className="tag">
              {modes.find((m) => m.id === selection.mode)?.label}模式
            </span>
          </div>
          <div className="properties-scroll">
            <GroupsPanel
              project={project}
              sheetId={sheet.id}
              selection={selection}
              lineMembers={groupLineMembers}
              blocked={!!holeTarget}
              onChange={(groups) =>
                command((p) => {
                  p.groups = groups;
                })
              }
              onHighlight={setGroupHighlight}
              onActivate={activateGroupMembers}
              onFocus={(member) => {
                setSelected(member.sheetId);
                const next = selectionForMember(project, member);
                if (next) {
                  setSelection(next);
                  setSelectedCrease(
                    member.kind === "crease" ? member.id : null,
                  );
                } else activateGroupMembers([member]);
              }}
            />
            <DockPanel
              id="App-1"
              title="对象管理器"
              className="property-section"
            >
              <div className="section-title">
                <h2>对象管理器</h2>
                <div>
                  <Button
                    className="icon-btn small"
                    title="复制对象 Ctrl+D"
                    onClick={duplicate}
                  >
                    <Copy size={14} />
                  </Button>
                  <Button
                    className="icon-btn small"
                    title="新增平面对象"
                    onClick={addPlane}
                  >
                    <Plus size={16} />
                  </Button>
                </div>
              </div>
              <div className="object-list">
                {project.sheets.map((s, i) => (
                  <button
                    key={s.id}
                    className={`object-row ${(selection.mode === "object" ? (selection.objects || [sheet.id]).includes(s.id) : s.id === sheet.id) ? "selected" : ""}`}
                    onClick={(e) => {
                      if (selection.mode === "object" && !holeTarget)
                        pick({ id: s.id, point: [0, 0], shift: e.shiftKey });
                      else chooseObject(s.id);
                    }}
                  >
                    <span
                      className="paper-swatch"
                      style={{ background: s.color }}
                    />
                    <span>{s.name}</span>
                    <small>{String(i + 1).padStart(2, "0")}</small>
                  </button>
                ))}
              </div>
            </DockPanel>
            <PlacementPanel
              ref={placementRef}
              project={project}
              selected={sheet}
              selection={selection}
              blocked={!!holeTarget}
              onCommit={(fn) => command(fn)}
              onMode={chooseMode}
            />
            <SpatialPanel
              ref={spatialRef}
              project={project}
              sheet={sheet}
              selection={selection}
              blocked={!!holeTarget}
              onMode={chooseMode}
              onLocate={(r: SpatialRef) => {
                const s = project.sheets.find((s) => s.id === r.sheetId);
                if (!s) return;
                setSelected(s.id);
                if (r.kind === "edge") {
                  const e = edgeList(s).find((e) => e.ref.id === r.entityId);
                  if (e)
                    setSelection({ ...emptySelection("edge"), edges: [e.ref] });
                } else if (r.kind === "vertex") {
                  const v = vertices(s).find((v) => v.ref.id === r.entityId);
                  if (v)
                    setSelection({
                      ...emptySelection("point"),
                      points: [v.ref],
                    });
                } else {
                  const f = faceEntities(s).find((f) => f.id === r.entityId);
                  if (f)
                    setSelection({
                      ...emptySelection("face"),
                      face: f.index,
                      faceId: f.id,
                    });
                }
              }}
              onCommit={(p, stamp) => {
                if (projectRef.current.updated !== stamp) {
                  notify("工程已变化，请重新应用约束");
                  return false;
                }
                return command(
                  (next) => Object.assign(next, { ...p, view: next.view }),
                  { keepNetPosition: true, skipCapture: true },
                );
              }}
            />
            <ParameterPanel
              selectedSheetId={sheet.id}
              selectedBinding={selectedDimensionBinding}
              onLocate={locateDimension}
              ref={parameterRef}
              project={project}
              visible={parameterOpen && !holeTarget}
              onVisible={setParameterOpen}
              notify={notify}
              onCommit={(result, stamp) => {
                if (projectRef.current.updated !== stamp) {
                  notify("模型已变化，请重新应用");
                  return false;
                }
                return command(
                  (p) => Object.assign(p, { ...result, view: p.view }),
                  {
                    skipCapture: true,
                  },
                );
              }}
            />
            <DockPanel
              id="App-2"
              title="当前选择"
              className="property-section selection-summary"
            >
              <div className="section-title">
                <h2>当前选择</h2>
                <span className="count">{selectedCount}</span>
              </div>
              <p>
                {selection.mode === "object"
                  ? `已选 ${selection.objects?.length ?? 1} 个对象`
                  : selection.mode === "point"
                    ? `已选 ${selection.points.length} 个控制点`
                    : selection.mode === "edge"
                      ? `已选 ${selection.edges.length} 条边`
                      : `${selection.face === null ? "未选择纸面" : `纸面 ${selection.face + 1}`}`}
              </p>
              {selection.edges[0] &&
                (() => {
                  try {
                    const e = edgeEntity(sheet, selection.edges[0]);
                    return (
                      <div className="entity-label">
                        {sheet.name} / {edgeLabel(sheet, e.id)} /{" "}
                        {e.curved
                          ? "曲线"
                          : Math.hypot(
                              e.b[0] - e.a[0],
                              e.b[1] - e.a[1],
                            ).toFixed(3) + " mm"}
                        <button
                          className="link-btn"
                          onClick={defineEdgeDimension}
                        >
                          定义尺寸 L
                        </button>
                      </div>
                    );
                  } catch {
                    return null;
                  }
                })()}
              <div className="component-actions">
                <Button
                  className={tool === "move" ? "active" : ""}
                  title="移动"
                  onClick={() => switchTool("move")}
                >
                  <Move3D size={16} />
                </Button>
                <Button
                  className={tool === "rotate" ? "active" : ""}
                  title="旋转"
                  onClick={() => switchTool("rotate")}
                >
                  <Rotate3D size={16} />
                </Button>
                <Button
                  className={tool === "scale" ? "active" : ""}
                  title="缩放"
                  onClick={() => switchTool("scale")}
                >
                  <Scaling size={16} />
                </Button>
                <Button
                  title="从选中元素创建折痕"
                  onClick={() => switchTool("crease")}
                >
                  <SquareDashed size={16} />
                </Button>
                <Button
                  title="拉伸选中边"
                  disabled={
                    selection.mode !== "edge" || !selection.edges.length
                  }
                  onClick={() => switchTool("extend")}
                >
                  <MoveUpRight size={16} />
                </Button>
              </div>
              {tool === "move" && !lastExtrusion && !extrusionProgress && (
                <DockPanel
                  id="App-3"
                  title="精确移动"
                  className="precision-move"
                >
                  <h3>
                    精确移动 <small>Δ · mm</small>
                  </h3>
                  <div className="move-inputs">
                    {(["X", "Y", "Z"] as const).map((axis, i) => (
                      <NumberField
                        key={axis}
                        label={"位移 " + axis}
                        live
                        value={moveDelta[i]}
                        onCommit={(n) =>
                          setMoveDelta(
                            (old) => old.map((v, j) => (i === j ? n : v)) as V3,
                          )
                        }
                      />
                    ))}
                  </div>
                  <p className="field-note">
                    {selection.mode === "object"
                      ? "世界坐标：Y 为竖直方向，正值向上。"
                      : activeView === "net"
                        ? "二维材料坐标：X/Z 修改纸样尺寸。"
                        : "沿当前选区局部坐标移动，通过折痕角度联动；展开图不变。"}
                  </p>
                  <Button
                    className="primary-btn full"
                    disabled={!selectedCount || moveDelta.every((v) => v === 0)}
                    onClick={() => {
                      try {
                        const linked =
                          activeView !== "net" && selection.mode !== "object"
                            ? movePaperSelection(
                                sheet,
                                selection,
                                moveDelta,
                                project.view.fold,
                              )
                            : null;
                        const out = linked
                          ? linked.sheet
                          : activeView === "net" && selection.mode !== "object"
                            ? transformSelection(sheet, selection, [
                                moveDelta[0],
                                moveDelta[2],
                              ])
                            : moveSelection3D(
                                sheet,
                                selection,
                                moveDelta,
                                project.view.fold,
                              );
                        if (selection.mode === "object") {
                          const ids = selection.objects || [sheet.id];
                          commitObjects(
                            project.sheets
                              .filter((s) => ids.includes(s.id))
                              .map((sh) =>
                                moveSelection3D(
                                  sh,
                                  selection,
                                  moveDelta,
                                  project.view.fold,
                                ),
                              ),
                          );
                        } else replace(out);
                        setLastMove(linked?.actual || [...moveDelta]);
                        if (linked?.limited)
                          notify(
                            "已停在最近可达位置；纸张尺寸和展开图保持不变",
                          );
                        setMoveDelta([0, 0, 0]);
                      } catch (e) {
                        notify(String(e));
                      }
                    }}
                  >
                    应用位移
                  </Button>
                  <output className="move-readout" aria-label="最近位移">
                    最近位移 · X {lastMove[0].toFixed(2)} · Y{" "}
                    {lastMove[1].toFixed(2)} · Z {lastMove[2].toFixed(2)} mm
                  </output>
                </DockPanel>
              )}
              {tool === "rotate" && (
                <DockPanel
                  id="precision-rotate"
                  title="精确旋转"
                  className="precision-move"
                >
                  <h3>
                    精确旋转 <small>世界坐标 · Δ°</small>
                  </h3>
                  <div className="move-inputs">
                    {(["X", "Y", "Z"] as const).map((a, i) => (
                      <NumberField
                        key={a}
                        label={"旋转增量 " + a}
                        live
                        value={rotateDelta[i]}
                        onCommit={(n) =>
                          setRotateDelta(
                            (old) => old.map((v, j) => (i === j ? n : v)) as V3,
                          )
                        }
                      />
                    ))}
                  </div>
                  <p className="field-note">
                    绕选区中心旋转，正负角度控制两个方向。边和面由折痕联动；单点没有旋转方向。不能达到的角度会停在最近可达姿态。展开图不变。
                  </p>
                  <Button
                    className="primary-btn full"
                    disabled={
                      !selectedCount ||
                      selection.mode === "point" ||
                      rotateDelta.every((v) => v === 0)
                    }
                    onClick={() => {
                      try {
                        const result = rotateSelection3D(
                          sheet,
                          selection,
                          rotateDelta,
                          project.view.fold,
                        );
                        if (selection.mode === "object") {
                          const center = materialPoint(
                            sheet,
                            selectionCenter(sheet, selection),
                            project.view.fold,
                          );
                          command(
                            (p) => {
                              p.sheets = p.sheets.map((s) =>
                                (selection.objects || [sheet.id]).includes(s.id)
                                  ? rotateSelection3D(
                                      s,
                                      selection,
                                      rotateDelta,
                                      p.view.fold,
                                      center,
                                    ).sheet
                                  : s,
                              );
                            },
                            { keepNetPosition: true },
                          );
                        } else if (replace(result.sheet) && result.limited)
                          notify(
                            "旋转已到最近可达姿态，纸张尺寸和展开图未改变",
                          );
                        setRotateDelta([0, 0, 0]);
                      } catch (e) {
                        notify((e as Error).message);
                      }
                    }}
                  >
                    应用旋转
                  </Button>
                </DockPanel>
              )}
              {componentPoint && (
                <div className="row-inputs">
                  <NumberField
                    label="控制点 X"
                    value={componentPoint[0]}
                    onCommit={(n) => editComponent(0, n)}
                  />
                  <NumberField
                    label="控制点 Z"
                    value={componentPoint[1]}
                    onCommit={(n) => editComponent(1, n)}
                  />
                </div>
              )}
              <p className="field-note">
                {selection.mode === "object"
                  ? "对象可沿 X/Y/Z 移动、旋转与缩放。"
                  : "边模式直接拖轴修改纸面尺寸；Alt 拖轴通过折痕联动，展开图不变。Shift 单击多选。"}
              </p>
            </DockPanel>
            {selectedHole && !holeTarget && (
              <DockPanel
                id="App-4"
                title="孔洞尺寸"
                className="property-section"
              >
                <div className="section-title">
                  <h2>孔洞尺寸</h2>
                  <span className="tag">参数化</span>
                </div>
                {(["width", "height", "radius"] as const)
                  .filter((key) =>
                    selectedHole.profile.kind === "circle"
                      ? key === "width"
                      : selectedHole.profile.kind === "rounded"
                        ? true
                        : key !== "radius",
                  )
                  .map((key) => (
                    <div className="hole-property" key={key}>
                      <NumberField
                        label={
                          key === "width"
                            ? selectedHole.profile.kind === "circle"
                              ? "直径"
                              : "孔宽"
                            : key === "height"
                              ? "孔高"
                              : "圆角半径"
                        }
                        value={selectedHole.profile[key]}
                        min={0.1}
                        onCommit={(n) => {
                          if (
                            project.parameters?.some(
                              (p) =>
                                p.binding?.featureId === selectedHole.id &&
                                p.binding.property === key,
                            )
                          ) {
                            notify("该尺寸由参数控制，请修改表达式");
                            return;
                          }
                          command((p) => {
                            const i = p.sheets.findIndex(
                                (s) => s.id === sheet.id,
                              ),
                              f = p.sheets[i].cad!.features.find(
                                (f) => f.id === selectedHole.id,
                              )!;
                            if (f.kind === "hole") {
                              f.profile = resizeHoleProfile(f.profile, key, n);
                            }
                            p.sheets[i] = replaySheet(p.sheets[i]);
                          });
                        }}
                      />
                      <Button
                        className="icon-btn"
                        title="定义孔尺寸公式"
                        onClick={() =>
                          parameterRef.current?.define({
                            sheetId: sheet.id,
                            featureId: selectedHole.id,
                            property: key,
                            stage: selectedHole.id,
                          })
                        }
                      >
                        ƒ
                      </Button>
                    </div>
                  ))}
              </DockPanel>
            )}
            {!holeTarget && selectedBatchFeature?.kind === "holeBatch" && (
              <DockPanel
                id="App-5"
                title="当前孔属性"
                className="property-section"
              >
                <h2>当前孔属性</h2>
                {selectedBatchFeature.holes
                  .filter((h) => h.id === chosenEdge?.featureId)
                  .map((h) => (
                    <div key={h.id}>
                      <p className="field-note">
                        {(selectedHoleDisplay?.profile || h.profile).kind} ·{" "}
                        {(
                          selectedHoleDisplay?.profile || h.profile
                        ).width.toFixed(3)}{" "}
                        ×{" "}
                        {(
                          selectedHoleDisplay?.profile || h.profile
                        ).height.toFixed(3)}{" "}
                        mm
                      </p>
                      <Button
                        onClick={() => editHoleGroup(selectedBatchFeature.id)}
                      >
                        编辑此孔与排列
                      </Button>
                      <Button
                        onClick={() =>
                          parameterRef.current?.define({
                            sheetId: sheet.id,
                            featureId: selectedBatchFeature.id,
                            holeId: h.id,
                            property: "width",
                            stage: selectedBatchFeature.id,
                          })
                        }
                      >
                        宽度 / 直径公式 ƒ
                      </Button>
                    </div>
                  ))}
              </DockPanel>
            )}
            {!holeTarget && (
              <DockPanel
                id="App-6"
                title="面上孔组"
                className="property-section hole-groups"
              >
                <h2>面上孔组</h2>
                {sheet.cad?.features
                  .filter((f) => f.kind === "hole" || f.kind === "holeBatch")
                  .map((f, i) => (
                    <div key={f.id}>
                      <span>
                        孔组 {i + 1} ·{" "}
                        {f.kind === "holeBatch" ? f.holes.length : 1} 个孔
                      </span>
                      <Button
                        className="link-btn"
                        onClick={() => editHoleGroup(f.id)}
                      >
                        编辑孔位
                      </Button>
                    </div>
                  ))}
              </DockPanel>
            )}
            <details className="property-section feature-history">
              <summary>建模步骤 · {sheet.cad?.features.length || 0}</summary>
              <div className="field-note">
                基础纸样 →{" "}
                {(sheet.cad?.features || [])
                  .map(
                    (f) =>
                      ({
                        hole: "绘孔",
                        holeBatch: "孔组",
                        extrude: "拉伸",
                        crease: "折痕",
                        cut: "切割",
                        edit: "轮廓编辑",
                      })[f.kind],
                  )
                  .join(" → ") || "未添加步骤"}
              </div>
            </details>
            {selection.mode === "point" && selection.points.length === 1 && (
              <DockPanel
                id="App-7"
                title="参数设置"
                className="property-section"
              >
                <Button
                  className="outline-btn full"
                  onClick={() => {
                    const index = sheet.cad!.baseVertexIds[0].indexOf(
                      selection.points[0].id || "",
                    );
                    if (index < 0) {
                      notify("请选择基础轮廓顶点作为尺寸基准");
                      return;
                    }
                    command((p) => {
                      const s = p.sheets.find((s) => s.id === sheet.id)!;
                      s.cad!.fixedVertex = index;
                      s.cad!.fixed = [...s.cad!.base.polygon[0][index]];
                    });
                  }}
                >
                  将选中点设为尺寸固定基准
                </Button>
              </DockPanel>
            )}
            {holeTarget && holeBatch && holeBase && (
              <>
                {holeEditId && (
                  <p className="property-section field-note">
                    正在编辑历史孔组，后续结构将在应用后重建。
                  </p>
                )}
                {holeDraft && (
                  <DockPanel
                    id="App-8"
                    title="参数设置"
                    className="property-section"
                  >
                    <p className="field-note">
                      当前轮廓：{holeDraft.closed ? "已闭合" : "尚未闭合"}
                    </p>
                    <Button
                      onClick={() => finishHoleDraft()}
                      disabled={!holeDraft.closed}
                    >
                      加入孔列表
                    </Button>
                    <Button onClick={cancelHole}>取消当前轮廓 Esc</Button>
                  </DockPanel>
                )}
                <HoleBatchPanel
                  batch={holeBatch}
                  base={holeBase}
                  project={project}
                  selected={holeIds}
                  onSelect={selectHoles}
                  onChange={changeHoleBatch}
                  onApply={commitHoleSketch}
                  onCancel={closeHoleEditor}
                  onTool={setTool}
                  onUndo={() => holeUndo()}
                  onRedo={() => holeUndo(true)}
                  canUndo={!!holePast.current.length}
                  canRedo={!!holeFuture.current.length}
                  busy={holeBusy}
                  error={holeError}
                  onParameter={(holeId, property) => {
                    pendingHoleParameter.current = { holeId, property };
                    commitHoleSketch();
                  }}
                />
              </>
            )}
            {shape && !holeTarget && (
              <DockPanel
                id="App-9"
                title="创建"
                className="property-section tool-section"
              >
                <div className="section-title">
                  <h2>创建{shape.label}</h2>
                  <shape.icon size={16} />
                </div>
                <div className="row-inputs">
                  <NumberField
                    label="图形宽度"
                    min={1}
                    max={5000}
                    value={shapeW}
                    onCommit={setShapeW}
                  />
                  <NumberField
                    label="图形高度"
                    min={1}
                    max={5000}
                    value={shapeH}
                    onCommit={setShapeH}
                  />
                </div>
                {tool === "rounded" && (
                  <NumberField
                    label="圆角半径"
                    min={0.1}
                    value={radius}
                    onCommit={setRadius}
                  />
                )}
                <Button className="primary-btn full" onClick={addPrimitive}>
                  <Plus size={15} />
                  按尺寸创建
                </Button>
                <p className="field-note">
                  也可以在二维展开图或三维工作区按住拖动绘制。每个图形都是独立纸张对象。
                </p>
              </DockPanel>
            )}
            {tool === "pen" && !holeTarget && (
              <DockPanel
                id="App-10"
                title="钢笔轮廓"
                className="property-section tool-section"
              >
                <div className="section-title">
                  <h2>钢笔轮廓</h2>
                  <PenTool size={16} />
                </div>
                <p className="field-note">
                  点击为直线拐点，按住拖动创建平滑曲线。点击起点或按 Enter
                  闭合；Backspace 撤回上一个点。
                </p>
                <Button
                  className="primary-btn full"
                  disabled={drawingCount < 3}
                  onClick={() =>
                    activeView === "net"
                      ? netRef.current?.finishDrawing()
                      : scene.current?.finishDrawing()
                  }
                >
                  <Check size={15} />
                  闭合为纸面
                </Button>
              </DockPanel>
            )}
            {(tool === "extend" || lastExtrusion || extrusionProgress) && (
              <DockPanel
                id="App-11"
                title="拉伸参数"
                className="property-section tool-section extrusion-params"
              >
                <div className="section-title">
                  <h2>拉伸参数</h2>
                  <MoveUpRight size={16} />
                </div>
                <div className="row-inputs">
                  <NumberField
                    label="拉伸长度"
                    min={0.1}
                    max={10000}
                    value={extendDistance}
                    onCommit={(n) => changeExtrusion(n, extendAngle)}
                  />
                  <NumberField
                    label="折起角度"
                    min={-180}
                    max={180}
                    unit="°"
                    value={extendAngle}
                    onCommit={(n) => changeExtrusion(extendDistance, n)}
                  />
                </div>
                <div className="angle-presets">
                  {[-90, 0, 45, 90].map((n) => (
                    <Button
                      key={n}
                      className={extendAngle === n ? "active" : ""}
                      onClick={() => changeExtrusion(extendDistance, n)}
                    >
                      {n}°
                    </Button>
                  ))}
                </div>
                <Button
                  className="primary-btn full"
                  disabled={selection.edges.length !== 1 || !!extrusionProgress}
                  onClick={() => applyExtrude()}
                >
                  <Check size={15} />
                  {lastExtrusion ? "从新边继续拉伸" : "拉伸选中边"}
                </Button>
                <p className="field-note">
                  {lastExtrusion
                    ? "修改参数直接调整本次纸面，不会重复新增。Ctrl 拖动新边可继续；Esc 结束参数编辑。"
                    : "0° 平面延伸，90° 垂直立起，负角度反向折起。仅支持外轮廓直边。"}
                </p>
              </DockPanel>
            )}
            {tool === "fold" && (
              <DockPanel
                id="linked-fold"
                title="联动折叠"
                className="property-section"
              >
                <h2>联动折叠</h2>
                <label className="check-row">
                  <input
                    aria-label="多轴联动折叠"
                    type="checkbox"
                    checked={linkedFold}
                    onChange={(e) => {
                      scene.current?.cancel();
                      setLinkedFold(e.target.checked);
                    }}
                  />
                  多轴联动折叠 · XYZ
                </label>
                {linkedFold ? (
                  <>
                    <p className="field-note">
                      拖动三色旋转环，自动调整未锁定折痕。纸面保持刚性，展开图不变。
                    </p>
                    {foldInfo ? (
                      <p className="field-note">
                        活动面 F{foldInfo.activeFace + 1} · 固定面 F
                        {foldInfo.fixedFace + 1} · 支点折痕{" "}
                        {sheet.creases.findIndex(
                          (c) => c.id === foldInfo.creaseId,
                        ) + 1}
                      </p>
                    ) : (
                      <p className="field-note" role="status">
                        {foldReason}
                      </p>
                    )}
                    <div className="move-inputs">
                      {(["X", "Y", "Z"] as const).map((axis, i) => (
                        <NumberField
                          key={axis}
                          label={"联动旋转 " + axis}
                          live
                          value={rotateDelta[i]}
                          unit="°"
                          onCommit={(n) =>
                            setRotateDelta(
                              (old) =>
                                old.map((v, j) => (j === i ? n : v)) as V3,
                            )
                          }
                        />
                      ))}
                    </div>
                    <Button
                      className="primary-btn full"
                      disabled={!foldInfo || rotateDelta.every((v) => v === 0)}
                      onClick={() => {
                        if (!foldInfo) return;
                        try {
                          const q = new Quaternion().setFromEuler(
                              new Euler(
                                ...(rotateDelta.map(MathUtils.degToRad) as V3),
                              ),
                            ),
                            result = createFoldSession(
                              sheet,
                              foldInfo.points,
                              project.view.fold,
                            ).rotate(q, foldInfo.pivot);
                          if (replace(result.sheet)) {
                            setRotateDelta([0, 0, 0]);
                            if (result.limited)
                              notify(
                                "已到最近可达姿态；固定面与纸张尺寸保持，展开图不变",
                              );
                          }
                        } catch (e) {
                          notify((e as Error).message);
                        }
                      }}
                    >
                      应用联动折叠
                    </Button>
                    <p className="field-note">
                      XYZ
                      表示目标方向；不能绕该轴到达时，只保留纸张能折出的姿态。可在下方更换固定面或锁定折痕。
                    </p>
                  </>
                ) : (
                  <p className="field-note">
                    单折痕模式：选一条折痕，拖橙色圆环或在折痕属性中输入角度。
                  </p>
                )}
              </DockPanel>
            )}
            {sheet.creases.length > 0 && (
              <DockPanel
                id="fold-linkage"
                title="折纸联动"
                className="property-section fold-linkage-panel"
              >
                <h3>折纸联动</h3>
                <p className="field-note">
                  三维拖动点、边或面，只调整未锁定的折痕角度，保持连接、纸面尺寸和展开图不变。
                </p>
                <p>固定面：纸面 {fixedPanel(sheet).index + 1}</p>
                <Button
                  className="outline-btn full"
                  disabled={
                    selection.mode !== "face" ||
                    selection.face === null ||
                    !!holeTarget
                  }
                  onClick={() => {
                    try {
                      const face = panels(sheet, 0).panels[selection.face!];
                      const out = fixPaperFace(
                        sheet,
                        paperFacePoint(face.polygon),
                        project.view.fold,
                      );
                      command(
                        (p) => {
                          p.sheets[p.sheets.findIndex((s) => s.id === out.id)] =
                            out;
                        },
                        { keepNetPosition: true },
                      );
                    } catch (e) {
                      notify(String(e));
                    }
                  }}
                >
                  将所选面设为固定面
                </Button>
                <p className="field-note">
                  默认固定最初纸面。按 4
                  进入面模式，选择其他纸面后可更换，当前折叠姿态保持。
                </p>
                <div style={{ maxHeight: 220, overflowY: "auto" }}>
                  {sheet.creases.map((c, i) => (
                    <label key={c.id} className="check-row">
                      <input
                        type="checkbox"
                        aria-label={`锁定折痕 ${i + 1} 角度`}
                        checked={!!sheet.folding?.lockedCreases.includes(c.id)}
                        onChange={(e) =>
                          edit((s) => {
                            const ids = new Set(s.folding?.lockedCreases || []);
                            if (e.target.checked) ids.add(c.id);
                            else ids.delete(c.id);
                            s.folding = { lockedCreases: [...ids] };
                          })
                        }
                      />
                      折痕 {i + 1} · {c.angle.toFixed(1)}° ·{" "}
                      {sheet.folding?.lockedCreases.includes(c.id)
                        ? "已锁定"
                        : "允许联动"}
                    </label>
                  ))}
                </div>
              </DockPanel>
            )}
            {tool === "crease" && (
              <DockPanel
                id="App-12"
                title="创建折痕"
                className="property-section tool-section"
              >
                <div className="section-title">
                  <h2>创建折痕</h2>
                  <SquareDashed size={16} />
                </div>
                {selection.edges[0]?.kind === "boundary" ? (
                  <NumberField
                    label="向内偏移"
                    min={0.1}
                    value={creaseOffset}
                    onCommit={setCreaseOffset}
                  />
                ) : (
                  <select
                    aria-label="折痕方向"
                    value={creaseAxis}
                    onChange={(e) => setCreaseAxis(e.target.value)}
                  >
                    <option value="horizontal">经过选区中心 · 横向</option>
                    <option value="vertical">经过选区中心 · 纵向</option>
                  </select>
                )}
                <Button
                  className="primary-btn full"
                  onClick={creaseFromSelection}
                >
                  <Plus size={15} />
                  从选区生成折痕
                </Button>
                <p className="field-note">
                  选边时向纸内平行偏移；选面时经过面中心。也可点击纸面两点自定义方向。
                </p>
              </DockPanel>
            )}
            {crease && (
              <DockPanel
                id="App-13"
                title="折痕属性"
                className="property-section"
              >
                <div className="section-title">
                  <h2>折痕属性</h2>
                  <span className="subtle">CREASE</span>
                </div>
                <div className="row-inputs">
                  <NumberField
                    label="折叠角度"
                    min={0}
                    max={180}
                    unit="°"
                    value={crease.angle}
                    onCommit={fold}
                  />
                  <label className="number-field">
                    <span>方向</span>
                    <select
                      aria-label="山折或谷折"
                      value={crease.direction}
                      onChange={(e) =>
                        edit((s) => {
                          s.creases.find((c) => c.id === crease.id)!.direction =
                            e.target.value as "valley" | "mountain";
                        })
                      }
                    >
                      <option value="valley">谷折</option>
                      <option value="mountain">山折</option>
                    </select>
                  </label>
                </div>
                <input
                  className="angle-slider"
                  aria-label="折痕角度"
                  type="range"
                  min="0"
                  max="180"
                  value={crease.angle}
                  onChange={(e) => previewAngle(Number(e.target.value))}
                  onPointerUp={finishAngle}
                  onKeyUp={finishAngle}
                  onBlur={finishAngle}
                />
                <div className="angle-presets">
                  {[0, 45, 90, 135, 180].map((v) => (
                    <button
                      key={v}
                      className={crease.angle === v ? "active" : ""}
                      onClick={() => fold(v)}
                    >
                      {v}°
                    </button>
                  ))}
                </div>
                <Button
                  className="outline-btn full"
                  onClick={() =>
                    edit((s) => {
                      const c = s.creases.find((c) => c.id === crease.id)!;
                      c.side = c.side === 1 ? -1 : 1;
                      const n = Math.hypot(c.b[0] - c.a[0], c.b[1] - c.a[1]),
                        m: V2 = [(c.a[0] + c.b[0]) / 2, (c.a[1] + c.b[1]) / 2],
                        point: V2 = [
                          m[0] + ((c.b[1] - c.a[1]) / n) * c.side * 5,
                          m[1] - ((c.b[0] - c.a[0]) / n) * c.side * 5,
                        ];
                      if (contains(point, s.polygon)) s.anchor = point;
                    })
                  }
                >
                  交换活动侧 / 固定侧
                </Button>
              </DockPanel>
            )}
            {tool === "hole" && (
              <DockPanel
                id="App-14"
                title="孔洞"
                className="property-section tool-section"
              >
                <div className="section-title">
                  <h2>孔洞</h2>
                  <CircleDashed size={16} />
                </div>
                <select
                  aria-label="孔洞形状"
                  value={holeType}
                  onChange={(e) => {
                    setHoleType(e.target.value);
                    setDraft([]);
                  }}
                >
                  <option value="circle">圆孔</option>
                  <option value="rectangle">矩形孔</option>
                  <option value="rounded">圆角矩形孔</option>
                  <option value="free">自由轮廓孔</option>
                </select>
                {holeType !== "free" && (
                  <div className="row-inputs">
                    <NumberField
                      label={holeType === "circle" ? "直径" : "孔宽"}
                      value={holeW}
                      min={0.1}
                      onCommit={setHoleW}
                    />
                    {holeType !== "circle" && (
                      <NumberField
                        label="孔高"
                        value={holeH}
                        min={0.1}
                        onCommit={setHoleH}
                      />
                    )}
                  </div>
                )}
                {holeType === "rounded" && (
                  <NumberField
                    label="圆角半径"
                    value={radius}
                    min={0.1}
                    onCommit={setRadius}
                  />
                )}
                <p className="field-note">
                  {holeCenter
                    ? `定位 ${holeCenter.map((v) => v.toFixed(1)).join(", ")} mm`
                    : "点击纸面或展开图设置孔中心。"}
                </p>
                <Button
                  className="primary-btn full"
                  disabled={!holeCenter}
                  onClick={applyHole}
                >
                  <Check size={15} />
                  应用开孔
                </Button>
              </DockPanel>
            )}
            {tool === "cut" && (
              <DockPanel
                id="App-15"
                title="切割分件"
                className="property-section tool-section"
              >
                <div className="section-title">
                  <h2>切割分件</h2>
                  <Scissors size={16} />
                </div>
                <select
                  aria-label="切割方式"
                  value={cutMode}
                  onChange={(e) => {
                    setCutMode(e.target.value);
                    setDraft([]);
                  }}
                >
                  <option value="line">直线贯穿</option>
                  <option value="polyline">折线分割</option>
                </select>
                <p className="field-note">
                  已选 {draft.length} 点。折线首尾须靠近不同外边缘。
                </p>
                {cutMode === "polyline" && (
                  <Button
                    className="primary-btn full"
                    disabled={draft.length < 2}
                    onClick={() => {
                      if (replaceParts((s) => createCut(s, draft)))
                        setDraft([]);
                    }}
                  >
                    完成切割
                  </Button>
                )}
              </DockPanel>
            )}
            <DockPanel
              id="App-16"

              title="纸样尺寸"
              className="property-section"
            >
              <div className="section-title">
                <h2>纸样尺寸</h2>
                <span className="subtle">毫米</span>
              </div>
              <label className="object-name-field">
                <span>名称</span>
                <input
                  aria-label="对象名称"
                  value={sheet.name}
                  onChange={(e) => edit((s) => (s.name = e.target.value))}
                />
              </label>
              <div className="row-inputs">
                <NumberField
                  label="宽度"
                  min={1}
                  max={5000}
                  value={box.w}
                  onCommit={(n) => resize(0, n)}
                />
                <NumberField
                  label="高度"
                  min={1}
                  max={5000}
                  value={box.h}
                  onCommit={(n) => resize(1, n)}
                />
              </div>
              <div className="row-inputs">
                <NumberField
                  label="纸张厚度"
                  min={0.05}
                  max={10}
                  value={sheet.thickness}
                  onCommit={(n) => edit((s) => (s.thickness = n))}
                />
                <label className="number-field">
                  <span>纸张颜色</span>
                  <div className="color-field">
                    <input
                      aria-label="纸张颜色"
                      type="color"
                      value={sheet.color}
                      onChange={(e) => edit((s) => (s.color = e.target.value))}
                    />
                    <small>{sheet.color.toUpperCase()}</small>
                  </div>
                </label>
              </div>
            </DockPanel>
            <DockPanel
              id="App-17"

              title="对象坐标"
              className="property-section"
            >
              <div className="section-title">
                <h2>对象坐标</h2>
                <Move3D size={15} />
              </div>
              <div className="triple-inputs">
                {["X", "Y", "Z"].map((a, i) => (
                  <NumberField
                    key={a}
                    label={`位置 ${a}`}
                    value={sheet.position[i]}
                    onCommit={(n) => edit((s) => (s.position[i] = n))}
                  />
                ))}
              </div>
              <div className="triple-inputs">
                {["X", "Y", "Z"].map((a, i) => (
                  <NumberField
                    key={a}
                    label={`旋转 ${a}`}
                    unit="°"
                    min={-360}
                    max={360}
                    value={sheet.rotation[i]}
                    onCommit={(n) => edit((s) => (s.rotation[i] = n))}
                  />
                ))}
              </div>
            </DockPanel>
            <DockPanel
              id="App-18"

              title="折痕列表"
              className="property-section"
            >
              <div className="section-title">
                <h2>折痕列表</h2>
                <span className="count">{sheet.creases.length}</span>
              </div>
              <div className="crease-list">
                {sheet.creases.map((c, i) => (
                  <button
                    key={c.id}
                    className={crease?.id === c.id ? "active" : ""}
                    onClick={() => {
                      setSelectedCrease(c.id);
                      setSelection({
                        ...emptySelection("edge"),
                        edges: [{ kind: "crease", id: c.id }],
                      });
                      setTool("fold");
                    }}
                  >
                    <span className="step-number">
                      {String(i + 1).padStart(2, "0")}
                    </span>
                    <span>{c.direction === "valley" ? "谷折" : "山折"}</span>
                    <strong>{c.angle}°</strong>
                    <ChevronRight size={13} />
                  </button>
                ))}
              </div>
              {!sheet.creases.length && (
                <p className="field-note">
                  选中面，使用折痕工具生成第一道折线。
                </p>
              )}
            </DockPanel>
            <DockPanel
              id="App-19"

              title="参数设置"
              className="property-section"
            >
              <Button
                className="outline-btn full"
                onClick={() => {
                  setAssemblySource(null);
                  switchTool("assemble");
                }}
              >
                <Link2 size={14} />
                装配定位
              </Button>
              {tool === "assemble" && (
                <>
                  <select
                    aria-label="装配类型"
                    value={assemblyKind}
                    onChange={(e) =>
                      setAssemblyKind(e.target.value as "glue" | "insert")
                    }
                  >
                    <option value="glue">粘接定位</option>
                    <option value="insert">插接定位</option>
                  </select>
                  <p className="field-note">
                    {assemblySource
                      ? "已选源点，点击另一对象定位点。"
                      : "依次点击源对象与目标对象上的定位点。"}
                  </p>
                </>
              )}
              {project.attachments
                .filter((a) => a.b === sheet.id)
                .map((a) => (
                  <div className="assembly-card" key={a.id}>
                    <Link2 size={13} />
                    <span>
                      已连接到 {project.sheets.find((s) => s.id === a.a)?.name}
                    </span>
                    <Button
                      className="icon-btn small"
                      title="解除连接"
                      onClick={() =>
                        command(
                          (p) =>
                            (p.attachments = p.attachments.filter(
                              (v) => v.id !== a.id,
                            )),
                        )
                      }
                    >
                      <X size={12} />
                    </Button>
                  </div>
                ))}
              <NumberField
                label="吸附间距"
                value={snapStep}
                min={0.1}
                max={100}
                onCommit={setSnapStep}
              />
              <Button className="danger-btn full" onClick={remove}>
                <Trash2 size={14} />
                {crease ? "删除选中折痕" : "删除对象"}
              </Button>
            </DockPanel>
          </div>
          <div className="property-footer">
            <span className="status-light" />
            本地处理 · 无需联网
          </div>
        </aside>
      </main>
      <footer className="statusbar">
        <span>
          <span className="status-light" />
          {shape ? "绘制基本图形" : active?.label || "装配"}工具
        </span>
        <span>
          {project.sheets.length} 个对象{" "}
          <span className="status-separator">/</span> {stats.triangles} 三角面{" "}
          <span className="status-separator">/</span> Shift 多选 ·
          右键拖动旋转视角
        </span>
        <span>
          {stats.fps} FPS <span className="status-separator">/</span> BoxVisual
          {" "}{version} · mootop.top
        </span>
      </footer>
      {toast && (
        <div className="toast" role="status">
          <Info size={17} />
          <span>{toast}</span>
          <button aria-label="关闭提示" onClick={() => setToast("")}>
            <X size={14} />
          </button>
        </div>
      )}
      {exportOpen && (
        <div className="modal-backdrop" onClick={() => setExportOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-heading">
              <div className="modal-icon">
                <Download size={24} />
              </div>
              <Button
                className="icon-btn"
                title="关闭"
                onClick={() => setExportOpen(false)}
              >
                <X size={18} />
              </Button>
            </div>
            <h2>把结构带到 Illustrator</h2>
            <p>矢量纸样 · 毫米尺寸 · 保留钢笔贝塞尔曲线</p>
            <div className="export-options">
              {[
                ["svg", "SVG", "可编辑路径 · 推荐"],
                ["pdf", "PDF", "矢量页面 · 独立分页"],
              ].map(([v, title, desc]) => (
                <button
                  key={v}
                  className={exportFormat === v ? "selected" : ""}
                  onClick={() => setExportFormat(v)}
                >
                  <strong>{title}</strong>
                  <small>{desc}</small>
                  {exportFormat === v && <Check size={16} />}
                </button>
              ))}
            </div>
            <label className="modal-check">
              <input
                type="checkbox"
                checked={exportAll}
                onChange={(e) => setExportAll(e.target.checked)}
              />
              导出全部 {project.sheets.length} 个对象（SVG 保留统一排布）
            </label>
            <label className="modal-check">
              <input
                type="checkbox"
                checked={dimensions}
                onChange={(e) => setDimensions(e.target.checked)}
              />
              附尺寸说明
            </label>
            <div className="export-note">
              <Info size={16} />
              <span>
                切线与山谷折线分组输出。进行开孔、切割或拉伸等布尔运算后，曲线轮廓会转为精细折线。
              </span>
            </div>
            <Button
              className="primary-btn full"
              onClick={() => void exportFiles()}
            >
              <Download size={16} />
              导出 {exportFormat.toUpperCase()}
            </Button>
          </div>
        </div>
      )}
      {help && (
        <div className="modal-backdrop" onClick={() => setHelp(false)}>
          <div
            className="modal help-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="section-title">
              <h2>像建模一样，制作纸结构</h2>
              <Button className="icon-btn" onClick={() => setHelp(false)}>
                <X size={18} />
              </Button>
            </div>
            <ol>
              <li>顶部添加平面，或用钢笔、矩形、椭圆、圆角矩形绘制对象。</li>
              <li>
                使用 1 / 2 / 3 / 4 切换对象、点、边、面选择，Shift
                单击多选点或边。
              </li>
              <li>E 移动、R 旋转、T 缩放。拖动方向框，松开形成一步编辑。</li>
              <li>
                边模式＋E：Ctrl 拖 X/Z 轴平面拉伸，Ctrl 拖绿 Y 轴垂直折起；反向
                Y 为 -90°。松开后在右侧修改长度与折起角度。
              </li>
              <li>
                D 打开拉伸参数。新边自动选中，可连续拉伸；一次拖动对应一步撤销。
              </li>
              <li>
                Shift 拖动临时关闭吸附，S 切换吸附，Esc 取消当前拖动；Home
                适配鼠标所在视图，F1 / ? 打开指南。
              </li>
              <li>选面后按 C，从中心生成折痕，或点击两点自定义方向。</li>
              <li>
                钢笔 P：点击画直线，按住拖动绘制曲线，点击起点或 Enter 闭合。
              </li>
              <li>点模式下选中钢笔节点，E 工具可拖动它的曲线手柄。</li>
              <li>
                面模式选中目标面，再选矩形、圆或钢笔绘孔；应用切孔才提交，Esc
                取消草图。
              </li>
              <li>
                选直边按 L
                定义尺寸，支持跨对象公式和拾取边引用。拖中间分隔条调整双视图，双击恢复
                70/30。
              </li>
            </ol>
            {isTauri() && <OnlineUpdate hasUnsavedWork={() => dirtyRef.current} />}
            <div className="help-shortcuts">
              <span>
                定义尺寸 / 公式<b>L</b>
              </span>
              <span>
                面上绘孔<b>选面 → 图形 → 应用切孔</b>
              </span>
              <span>
                边快速拉伸<b>Ctrl＋左键拖动单根方向轴</b>
              </span>
              <span>
                拉伸角度<b>右侧输入 -180°～180°</b>
              </span>
              <span>
                临时关闭吸附<b>Shift＋拖动方向轴</b>
              </span>
              <span>
                旋转视角<b>右键拖动（Alt＋左键也支持）</b>
              </span>
              <span>
                平移 / 缩放<b>中键或 Shift＋右键 / 滚轮</b>
              </span>
              <span>
                撤销 / 重做<b>Ctrl+Z / Ctrl+Shift+Z</b>
              </span>
              <span>
                保存 / 复制对象<b>Ctrl+S / Ctrl+D</b>
              </span>
            </div>
            <p className="field-note">
              纸结构组件在材料平面内编辑；对象可自由放置。弯起纸面请使用折痕与折叠工具，确保展开图仍准确。
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
