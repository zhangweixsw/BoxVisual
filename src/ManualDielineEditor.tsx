import { useEffect, useMemo, useRef, useState } from "react";
import type { AiTask, AiResult } from "./illustrator";
import type { V2 } from "./model";
import { saveBytes } from "./files";
import { pathBounds } from "./path";
import {
  initialState,
  loadDraft,
  roleNames,
  roleColors,
  segmentData,
  segmentPoints,
  segmentNodes,
  lightIssues,
  traceRings,
  joinEndpoints,
  moveNode,
  addLine,
  splitSegment,
  nearestParameter,
  type EditState,
  type ManualDraft,
  type ManualRole,
  type Issue,
} from "./manualDieline";
import { repairText } from "./dielineRepair";
import "./manualDieline.css";
type Tool = "select" | "node" | "line" | "split" | "connect";
type Rect = { x: number; y: number; w: number; h: number };
export default function ManualDielineEditor({
  task,
  draft,
  onClose,
  onImport,
  notify,
}: {
  task: AiTask;
  draft?: ManualDraft;
  onClose: () => void;
  onImport: (r: AiResult) => void;
  notify: (s: string) => void;
}) {
  const [state, setState] = useState<EditState>(
      () => draft?.state || initialState(task),
    ),
    [history, setHistory] = useState<EditState[]>(draft?.history || []),
    [future, setFuture] = useState<EditState[]>(draft?.future || []);
  const [selected, setSelected] = useState<Set<string>>(new Set()),
    [tool, setTool] = useState<Tool>("select"),
    [scope, setScope] = useState("segment"),
    [layer, setLayer] = useState("*"),
    [filter, setFilter] = useState("*"),
    [locked, setLocked] = useState<Set<string>>(new Set());
  const [view, setView] = useState<Rect>({ x: 0, y: 0, w: 100, h: 100 }),
    [box, setBox] = useState<{ a: V2; b: V2 } | null>(null),
    [nodeIds, setNodeIds] = useState<string[]>([]),
    [snap, setSnap] = useState(false),
    [pending, setPending] = useState<V2 | null>(null),
    [candidates, setCandidates] = useState<string[]>([]),
    [issues, setIssues] = useState<Issue[]>([]),
    [result, setResult] = useState<AiResult | null>(null),
    [busy, setBusy] = useState(false),
    [mergePreview, setMergePreview] = useState(false),
    [dirty, setDirty] = useState(false);
  const [repairTolerance, setRepairTolerance] = useState(
    String(draft?.repairTolerance ?? 0.001),
  );
  const [autoRepair, setAutoRepair] = useState(draft?.autoRepair ?? true);
  const [processing, setProcessing] = useState("");
  const [operationNote, setOperationNote] = useState("");
  const validatedState = useRef<EditState | null>(null);
  const svg = useRef<SVGSVGElement>(null),
    space = useRef(false),
    revision = useRef(0),
    worker = useRef<Worker | null>(null),
    live = useRef(state),
    drag = useRef<null | {
      kind: "pan" | "box" | "node";
      start: V2;
      client: V2;
      view: Rect;
      before: EditState;
      node?: string;
      shift: boolean;
      alt: boolean;
    }>(null);
  live.current = state;
  const visible = useMemo(
    () =>
      state.segments.filter(
        (e) =>
          (layer === "*" || e.layer === layer) &&
          (filter === "*" || e.role === filter),
      ),
    [state, layer, filter],
  );
  const selectable = visible.filter((e) => !locked.has(e.layer));
  const bounds = (ids?: Set<string>) => {
    const es = state.segments.filter((e) => !ids || ids.has(e.id));
    if (!es.length) return { x: 0, y: 0, w: 100, h: 100 };
    const bs = es.map((e) => pathBounds(segmentNodes(state, e)));
    const x = Math.min(...bs.map((b) => b.x)),
      y = Math.min(...bs.map((b) => b.y)),
      r = Math.max(...bs.map((b) => b.x + b.w)),
      b = Math.max(...bs.map((b) => b.y + b.h));
    return { x, y, w: Math.max(1, r - x), h: Math.max(1, b - y) };
  };
  const fit = (ids?: Set<string>) => {
    const b = bounds(ids),
      el = svg.current;
    if (!el) return;
    const ratio = el.clientWidth / Math.max(1, el.clientHeight),
      w = Math.max(b.w * 1.15, b.h * 1.15 * ratio),
      h = w / ratio;
    setView({ x: b.x + b.w / 2 - w / 2, y: b.y + b.h / 2 - h / 2, w, h });
  };
  useEffect(() => {
    fit();
    const el = svg.current;
    if (!el) return;
    const observer = new ResizeObserver(() =>
      setView((v) => {
        const h = (v.w * el.clientHeight) / Math.max(1, el.clientWidth);
        return { ...v, y: v.y + v.h / 2 - h / 2, h };
      }),
    );
    observer.observe(el);
    return () => {
      observer.disconnect();
      worker.current?.terminate();
    };
  }, []);
  useEffect(() => {
    setNodeIds((ids) => ids.filter((id) => !!state.nodes[id]));
    setSelected(
      (ids) =>
        new Set(
          [...ids].filter((id) => state.segments.some((e) => e.id === id)),
        ),
    );
  }, [state]);
  useEffect(() => {
    const timer = setTimeout(() => {
      if (validatedState.current !== state) setIssues(lightIssues(state));
    }, 180);
    return () => clearTimeout(timer);
  }, [state]);
  const invalidate = () => {
    revision.current++;
    worker.current?.terminate();
    worker.current = null;
    setBusy(false);
    setResult(null);
    setMergePreview(false);
    setDirty(true);
    validatedState.current = null;
    setOperationNote("已修改，请重新检查并生成；人工指定的用途会保留。");
  };
  const commit = (next: EditState, before = state) => {
    setHistory((h) => [...h.slice(-99), before]);
    setFuture([]);
    setState(next);
    invalidate();
  };
  const edit = (fn: (s: EditState) => void) => {
    try {
      const next = structuredClone(state);
      fn(next);
      commit(next);
    } catch (e) {
      notify(String(e));
    }
  };
  const undo = () => {
    if (!history.length) return;
    setFuture((f) => [state, ...f].slice(0, 100));
    setState(history[history.length - 1]);
    setHistory(history.slice(0, -1));
    invalidate();
  };
  const redo = () => {
    if (!future.length) return;
    setHistory((h) => [...h, state].slice(-100));
    setState(future[0]);
    setFuture(future.slice(1));
    invalidate();
  };
  const point = (x: number, y: number): V2 => {
    const el = svg.current!,
      m = el.getScreenCTM()!;
    const p = new DOMPoint(x, y).matrixTransform(m.inverse());
    return [p.x, p.y];
  };
  const pixel = () => view.w / Math.max(1, svg.current?.clientWidth || 1);
  const snapped = (p: V2, except?: string): V2 => {
    if (!snap) return p;
    let best = p,
      d = 8 * pixel();
    for (const n of Object.values(state.nodes)) {
      if (n.id === except) continue;
      const v = Math.hypot(n.point[0] - p[0], n.point[1] - p[1]);
      if (v < d) {
        best = n.point;
        d = v;
      }
    }
    return [...best];
  };
  const expand = (ids: string[]) =>
    scope === "path"
      ? selectable
          .filter((e) =>
            ids.some(
              (id) =>
                state.segments.find((x) => x.id === id)?.pathId === e.pathId,
            ),
          )
          .map((e) => e.id)
      : ids;
  const select = (ids: string[], shift = false, alt = false) => {
    ids = expand(ids);
    setSelected((old) => {
      const next = new Set(shift || alt ? old : []);
      for (const id of ids)
        if (alt) next.delete(id);
        else next.add(id);
      return next;
    });
  };
  const hits = (p: V2) =>
    selectable
      .filter((e) => {
        const pts = segmentPoints(state, e);
        return pts.slice(1).some((b, i) => {
          const a = pts[i],
            dx = b[0] - a[0],
            dy = b[1] - a[1],
            len = dx * dx + dy * dy,
            t = len
              ? Math.max(
                  0,
                  Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len),
                )
              : 0;
          return (
            Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy) < 6 * pixel()
          );
        });
      })
      .map((e) => e.id);
  const zoom = (factor: number, center?: V2) =>
    setView((v) => {
      const p = center || [v.x + v.w / 2, v.y + v.h / 2],
        w = Math.max(0.1, Math.min(1e7, v.w * factor)),
        f = w / v.w;
      return {
        x: p[0] - (p[0] - v.x) * f,
        y: p[1] - (p[1] - v.y) * f,
        w,
        h: v.h * f,
      };
    });
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      zoom(
        Math.exp(Math.max(-1, Math.min(1, e.deltaY * 0.0015))),
        point(e.clientX, e.clientY),
      );
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  });
  const run = (mode: "generate" | "recognize" | "repair") => {
    const tolerance = Number(repairTolerance);
    if (
      !Number.isFinite(tolerance) ||
      tolerance < 0.000001 ||
      tolerance > 0.05
    ) {
      notify("修复容差需为 0.000001～0.05 mm");
      return;
    }
    worker.current?.terminate();
    const r = ++revision.current;
    const before = state;
    setResult(null);
    setBusy(true);
    setProcessing(mode);
    const w = new Worker(
      new URL("./manualDieline.worker.ts", import.meta.url),
      { type: "module" },
    );
    worker.current = w;
    w.onmessage = (e) => {
      if (e.data.revision !== revision.current) return;
      w.terminate();
      worker.current = null;
      if (e.data.error) {
        setBusy(false);
        setProcessing("");
        setIssues(e.data.issues);
        validatedState.current = before;
        notify(e.data.error);
        return;
      }
      const next = e.data.state as EditState;
      const changed = JSON.stringify(before) !== JSON.stringify(next);
      if (changed) {
        commit(next, before);
        setSelected(
          (current) =>
            new Set(
              next.segments
                .filter(
                  (e) =>
                    current.has(e.id) ||
                    e.sourceIds?.some((id) => current.has(id)) ||
                    [...current].some((id) => e.id.startsWith(id + "/")),
                )
                .map((e) => e.id),
            ),
        );
      }
      const checked = changed ? next : before;
      setBusy(false);
      setProcessing("");
      const details = e.data.summary ? repairText(e.data.summary) : "";
      if (mode === "generate") {
        validatedState.current = checked;
        setIssues(e.data.issues);
        setResult(e.data.result);
        setOperationNote(details);
      } else {
        setIssues(lightIssues(checked));
        setOperationNote(
          mode === "recognize"
            ? "本地识别 " +
                e.data.classified +
                " 条 · 待指定 " +
                e.data.unknown +
                " 条。" +
                details
            : details,
        );
      }
    };
    w.onerror = () => {
      if (r !== revision.current) return;
      setBusy(false);
      setProcessing("");
      validatedState.current = before;
      setIssues([{ message: "处理失败，请检查路径或分批导入", ids: [] }]);
      w.terminate();
    };
    w.postMessage({
      revision: r,
      task,
      state,
      mode,
      repair: mode === "repair" || autoRepair,
      tolerance,
      lockedLayers: [...locked],
    });
  };
  const build = () => run("generate");
  useEffect(() => {
    if (!draft) run("recognize");
  }, []);
  const save = async () => {
    const savedRevision = revision.current;
    try {
      const value: ManualDraft = {
        format: "boxvisual-dieline",
        version: 1,
        original: task,
        state,
        history,
        future,
        repairTolerance: Number(repairTolerance),
        autoRepair,
      };
      loadDraft(value);
      if (
        await saveBytes(
          task.document + ".bvdraft",
          new TextEncoder().encode(JSON.stringify(value)),
          "application/json",
          "bvdraft",
        )
      )
        if (revision.current === savedRevision) setDirty(false);
    } catch (e) {
      notify(String(e));
    }
  };
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).matches("input,select,textarea")) return;
      e.stopImmediatePropagation();
      const mod = e.ctrlKey || e.metaKey;
      if (e.code === "Space") {
        e.preventDefault();
        space.current = true;
      }
      if (e.key === "Escape") {
        if (drag.current?.kind === "node") setState(drag.current.before);
        drag.current = null;
        setBox(null);
        setPending(null);
        setNodeIds([]);
        setMergePreview(false);
      }
      if (mod && e.key.toLowerCase() === "a") {
        e.preventDefault();
        setSelected(new Set(selectable.map((e) => e.id)));
      }
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        e.shiftKey ? redo() : undo();
      }
      if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void save();
      }
      if (e.key === "Home") {
        e.preventDefault();
        fit();
      }
      if (e.key.toLowerCase() === "f" && selected.size) fit(selected);
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === "Space") space.current = false;
    };
    const blur = () => {
      space.current = false;
      if (drag.current?.kind === "node") setState(drag.current.before);
      drag.current = null;
      setBox(null);
    };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  });
  const nodeDegree = (id: string) =>
    state.segments.filter((e) => e.a === id || e.b === id).length;
  const join = () => {
    if (nodeIds.length !== 2) return;
    edit((s) => joinEndpoints(s, nodeIds[0], nodeIds[1]));
    setNodeIds([]);
  };
  const merge = () => {
    if (nodeIds.length !== 2) return;
    edit((s) => joinEndpoints(s, nodeIds[0], nodeIds[1], true));
    setNodeIds([]);
  };
  const switchTool = (t: Tool) => {
    setTool(t);
    setPending(null);
    setNodeIds([]);
    setMergePreview(false);
  };
  const holes = useMemo(() => traceRings(state, "hole"), [state]);
  const chosen = state.segments.filter((e) => selected.has(e.id)),
    kinds = new Set(chosen.map((e) => e.role)),
    unknown = state.segments.filter((e) => e.role === "unknown").length;
  const protectedNodes = new Set(
    state.segments
      .filter((e) => locked.has(e.layer))
      .flatMap((e) => [e.a, e.b]),
  );
  const nodesVisible = new Set(
    selectable
      .flatMap((e) => [e.a, e.b])
      .filter((id) => !protectedNodes.has(id)),
  );
  const scale = 100 / pixel();
  return (
    <div className="ai-backdrop">
      <section
        className="dieline-editor"
        role="dialog"
        aria-modal="true"
        aria-label="Illustrator 刀模编辑"
      >
        <header>
          <div>
            <strong>刀模编辑</strong>
            <span>{task.document}</span>
          </div>
          <button
            onClick={() => {
              if (!dirty || window.confirm("草稿尚未保存，确认取消本次导入？"))
                onClose();
            }}
          >
            取消导入
          </button>
        </header>
        <nav aria-label="刀模工具">
          {(
            [
              ["select", "选择"],
              ["node", "节点"],
              ["line", "补直线"],
              ["split", "剪断"],
              ["connect", "连接端点"],
            ] as const
          ).map(([id, name]) => (
            <button
              key={id}
              aria-pressed={tool === id}
              onClick={() => switchTool(id)}
            >
              {name}
            </button>
          ))}
          <i />
          <button disabled={!history.length} onClick={undo}>
            撤销
          </button>
          <button disabled={!future.length} onClick={redo}>
            重做
          </button>
          <button onClick={() => void save()}>
            保存草稿{dirty ? " *" : ""}
          </button>
          <button
            onClick={() =>
              void saveBytes(
                task.document + ".bvai",
                new TextEncoder().encode(JSON.stringify(task)),
                "application/json",
                "bvai",
              ).catch((e) => notify(String(e)))
            }
          >
            保存原始数据
          </button>
          <label>
            <input
              type="checkbox"
              checked={snap}
              onChange={(e) => setSnap(e.target.checked)}
            />
            吸附端点 · 8px
          </label>
        </nav>
        <div className="dieline-body">
          <div className="dieline-stage">
            <svg
              ref={svg}
              viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
              preserveAspectRatio="none"
              aria-label="刀模编辑画布"
              style={{
                touchAction: "none",
                cursor: tool === "select" ? "default" : "crosshair",
              }}
              onContextMenu={(e) => e.preventDefault()}
              onPointerDown={(e) => {
                if (e.button !== 0 && e.button !== 1) return;
                const p = point(e.clientX, e.clientY);
                e.currentTarget.setPointerCapture(e.pointerId);
                if (e.button === 1 || space.current) {
                  e.preventDefault();
                  drag.current = {
                    kind: "pan",
                    start: p,
                    client: [e.clientX, e.clientY],
                    view,
                    before: state,
                    shift: false,
                    alt: false,
                  };
                  return;
                }
                if (tool === "line") {
                  const q = snapped(p);
                  if (!pending) setPending(q);
                  else {
                    edit((s) => {
                      addLine(s, pending, q);
                    });
                    setPending(null);
                  }
                  return;
                }
                if (tool === "split") {
                  const ids = hits(p);
                  if (ids.length)
                    edit((s) => {
                      const seg = s.segments.find((x) => x.id === ids[0])!;
                      splitSegment(s, seg.id, nearestParameter(s, seg, p));
                    });
                  return;
                }
                if (tool === "node" || tool === "connect") {
                  const ns = Object.values(state.nodes)
                    .filter(
                      (n) =>
                        nodesVisible.has(n.id) &&
                        Math.hypot(n.point[0] - p[0], n.point[1] - p[1]) <
                          7 * pixel(),
                    )
                    .sort(
                      (a, b) =>
                        Math.hypot(a.point[0] - p[0], a.point[1] - p[1]) -
                        Math.hypot(b.point[0] - p[0], b.point[1] - p[1]),
                    );
                  if (ns.length) {
                    const id = ns[0].id;
                    setNodeIds((old) =>
                      e.shiftKey
                        ? [...old.filter((x) => x !== id), id].slice(-2)
                        : [id],
                    );
                    if (tool === "node")
                      drag.current = {
                        kind: "node",
                        node: id,
                        start: p,
                        client: [e.clientX, e.clientY],
                        view,
                        before: state,
                        shift: e.shiftKey,
                        alt: e.altKey,
                      };
                  }
                  return;
                }
                drag.current = {
                  kind: "box",
                  start: p,
                  client: [e.clientX, e.clientY],
                  view,
                  before: state,
                  shift: e.shiftKey,
                  alt: e.altKey,
                };
                setBox({ a: p, b: p });
              }}
              onPointerMove={(e) => {
                const d = drag.current;
                if (!d) return;
                if (d.kind === "pan") {
                  const dx =
                      ((e.clientX - d.client[0]) * d.view.w) /
                      e.currentTarget.clientWidth,
                    dy =
                      ((e.clientY - d.client[1]) * d.view.h) /
                      e.currentTarget.clientHeight;
                  setView({ ...d.view, x: d.view.x - dx, y: d.view.y - dy });
                  return;
                }
                const p = point(e.clientX, e.clientY);
                if (d.kind === "box") setBox({ a: d.start, b: p });
                else {
                  const next = structuredClone(d.before);
                  moveNode(next, d.node!, snapped(p, d.node));
                  setState(next);
                  setResult(null);
                  revision.current++;
                  worker.current?.terminate();
                  setBusy(false);
                }
              }}
              onPointerCancel={() => {
                if (drag.current?.kind === "node")
                  setState(drag.current.before);
                drag.current = null;
                setBox(null);
              }}
              onPointerUp={(e) => {
                const d = drag.current;
                drag.current = null;
                setBox(null);
                if (!d) return;
                if (d.kind === "node") {
                  if (JSON.stringify(live.current) !== JSON.stringify(d.before))
                    commit(live.current, d.before);
                  return;
                }
                if (d.kind === "pan") return;
                const p = point(e.clientX, e.clientY);
                if (
                  Math.hypot(e.clientX - d.client[0], e.clientY - d.client[1]) <
                  4
                ) {
                  const ids = hits(p);
                  setCandidates(ids);
                  if (ids.length) {
                    const expanded = expand([ids[0]]);
                    if (
                      d.shift &&
                      !d.alt &&
                      expanded.every((id) => selected.has(id))
                    )
                      setSelected(
                        (old) =>
                          new Set(
                            [...old].filter((id) => !expanded.includes(id)),
                          ),
                      );
                    else select([ids[0]], d.shift, d.alt);
                  } else if (!d.shift && !d.alt) setSelected(new Set());
                  return;
                }
                const x = Math.min(d.start[0], p[0]),
                  y = Math.min(d.start[1], p[1]),
                  r = Math.max(d.start[0], p[0]),
                  b = Math.max(d.start[1], p[1]),
                  inside = (q: V2) =>
                    q[0] >= x && q[0] <= r && q[1] >= y && q[1] <= b;
                const crosses = (a: V2, c: V2) => {
                  let lo = 0,
                    hi = 1;
                  for (let k = 0; k < 2; k++) {
                    const min = k === 0 ? x : y,
                      max = k === 0 ? r : b,
                      delta = c[k] - a[k];
                    if (Math.abs(delta) < 1e-12) {
                      if (a[k] < min || a[k] > max) return false;
                    } else {
                      const t1 = (min - a[k]) / delta,
                        t2 = (max - a[k]) / delta;
                      lo = Math.max(lo, Math.min(t1, t2));
                      hi = Math.min(hi, Math.max(t1, t2));
                    }
                  }
                  return lo <= hi;
                };
                const contained = p[0] >= d.start[0];
                select(
                  selectable
                    .filter((seg) => {
                      const pts = segmentPoints(state, seg);
                      if (contained) {
                        const bb = pathBounds(segmentNodes(state, seg));
                        return (
                          inside([bb.x, bb.y]) &&
                          inside([bb.x + bb.w, bb.y + bb.h])
                        );
                      }
                      return pts.slice(1).some((v, i) => crosses(pts[i], v));
                    })
                    .map((e) => e.id),
                  d.shift,
                  d.alt,
                );
              }}
            >
              {holes.rings.map((r, i) => (
                <path
                  key={"hole" + i}
                  d={"M" + r.map((p) => p.join(",")).join("L") + "Z"}
                  fill="#a043bb22"
                  stroke="none"
                />
              ))}
              {visible.map((e) => (
                <g
                  key={e.id}
                  opacity={
                    locked.has(e.layer) ? 0.25 : e.role === "ignore" ? 0.35 : 1
                  }
                >
                  {selected.has(e.id) && (
                    <path
                      d={segmentData(state, e)}
                      fill="none"
                      stroke="#04a5e9"
                      strokeWidth={7}
                      vectorEffect="non-scaling-stroke"
                    />
                  )}
                  <path
                    d={segmentData(state, e)}
                    fill="none"
                    stroke={roleColors[e.role]}
                    strokeWidth={2}
                    vectorEffect="non-scaling-stroke"
                    strokeDasharray={
                      e.role === "fold"
                        ? "7 4"
                        : e.role === "unknown"
                          ? "3 3"
                          : undefined
                    }
                  />
                </g>
              ))}
              {(tool === "node" || tool === "connect") &&
                Object.values(state.nodes)
                  .filter((n) => nodesVisible.has(n.id))
                  .map((n) => (
                    <circle
                      key={n.id}
                      cx={n.point[0]}
                      cy={n.point[1]}
                      r={4 * pixel()}
                      fill={nodeIds.includes(n.id) ? "#00a5e9" : "white"}
                      stroke="#126797"
                      strokeWidth={1.5}
                      vectorEffect="non-scaling-stroke"
                    />
                  ))}
              {pending && (
                <circle
                  cx={pending[0]}
                  cy={pending[1]}
                  r={5 * pixel()}
                  fill="#00a5e9"
                />
              )}
              {mergePreview && nodeIds.length === 2 && (
                <line
                  x1={state.nodes[nodeIds[0]].point[0]}
                  y1={state.nodes[nodeIds[0]].point[1]}
                  x2={state.nodes[nodeIds[1]].point[0]}
                  y2={state.nodes[nodeIds[1]].point[1]}
                  stroke="#e13c63"
                  strokeDasharray="5 3"
                  strokeWidth={3}
                  vectorEffect="non-scaling-stroke"
                />
              )}
              {box && (
                <rect
                  x={Math.min(box.a[0], box.b[0])}
                  y={Math.min(box.a[1], box.b[1])}
                  width={Math.abs(box.a[0] - box.b[0])}
                  height={Math.abs(box.a[1] - box.b[1])}
                  fill={box.b[0] >= box.a[0] ? "#2288ee18" : "#13a66c18"}
                  stroke={box.b[0] >= box.a[0] ? "#2288ee" : "#13a66c"}
                  strokeDasharray={box.b[0] >= box.a[0] ? undefined : "5 4"}
                  vectorEffect="non-scaling-stroke"
                  strokeWidth={1}
                />
              )}
            </svg>
            <div className="dieline-hint">
              {tool === "select"
                ? "单击选择 · Shift 多选 · 左→右包含框选 · 右→左交叉框选 · Alt 减选"
                : tool === "line"
                  ? "点击两个位置补直线 · Esc 取消"
                  : tool === "split"
                    ? "点击线条内部剪断，曲线保持原形"
                    : "选择节点 · Shift 选择第二个端点"}
              <br />
              滚轮缩放 · 空格 / 中键拖动平移 · Home 全图 · F 所选
            </div>
          </div>
          <aside>
            <h3>已选 {chosen.length} 条线</h3>
            <label>
              选择范围
              <select
                aria-label="选择范围"
                value={scope}
                onChange={(e) => setScope(e.target.value)}
              >
                <option value="segment">原始线段</option>
                <option value="path">整条路径</option>
              </select>
            </label>
            <label>
              图层
              <select
                aria-label="图层"
                value={layer}
                onChange={(e) => {
                  setLayer(e.target.value);
                  setSelected(new Set());
                }}
              >
                <option value="*">全部图层</option>
                {[...new Set(state.segments.map((e) => e.layer))].map((l) => (
                  <option key={l}>{l}</option>
                ))}
              </select>
            </label>
            <label>
              用途筛选
              <select
                aria-label="用途筛选"
                value={filter}
                onChange={(e) => {
                  setFilter(e.target.value);
                  setSelected(new Set());
                }}
              >
                <option value="*">全部用途</option>
                {Object.entries(roleNames).map(([r, n]) => (
                  <option key={r} value={r}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <p>
              当前用途：
              {kinds.size === 1
                ? roleNames[[...kinds][0]]
                : kinds.size
                  ? "混合"
                  : "未选择"}
            </p>
            {chosen.length === 1 && (
              <p className="dieline-origin">
                {chosen[0].assignment === "manual"
                  ? "人工指定"
                  : chosen[0].assignment === "metadata"
                    ? "按图层名称预分类"
                    : chosen[0].assignment === "geometry"
                      ? "按几何关系预分类"
                      : "待人工确认"}{" "}
                · {chosen[0].reason}
              </p>
            )}
            <div className="dieline-roles">
              {Object.entries(roleNames).map(([r, n]) => (
                <button
                  key={r}
                  disabled={!chosen.some((e) => !locked.has(e.layer))}
                  onClick={() =>
                    edit((s) => {
                      for (const e of s.segments)
                        if (selected.has(e.id) && !locked.has(e.layer)) {
                          e.role = r as ManualRole;
                          e.assignment = "manual";
                          e.reason = "人工指定";
                        }
                    })
                  }
                >
                  <b style={{ background: roleColors[r as ManualRole] }} />
                  {n}
                </button>
              ))}
            </div>
            <p className="dieline-origin">
              切线支持闭合外轮廓和内部开放切口；内部切口会保留，不必删除或强行闭合。
            </p>
            <div className="dieline-assist">
              <h3>自动识别与几何修复</h3>
              <button disabled={busy} onClick={() => run("recognize")}>
                自动识别线条
              </button>
              <p>本地规则预分类，人工指定的用途和锁定图层保持不变。</p>
              <label>
                微小间隙容差 mm
                <input
                  aria-label="微小间隙容差"
                  disabled={busy}
                  type="number"
                  min="0.000001"
                  max="0.05"
                  step="0.001"
                  value={repairTolerance}
                  onChange={(e) => {
                    setRepairTolerance(e.target.value);
                    setResult(null);
                  }}
                />
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={autoRepair}
                  disabled={busy}
                  onChange={(e) => {
                    setAutoRepair(e.target.checked);
                    setResult(null);
                  }}
                />
                识别 / 生成前修复微小间隙
              </label>
              <button disabled={busy} onClick={() => run("repair")}>
                修复间隙并合并共线
              </button>
              <p role="status">
                {busy
                  ? processing === "recognize"
                    ? "正在本地识别线条…"
                    : processing === "repair"
                      ? "正在修复几何…"
                      : "正在检查并生成…"
                  : operationNote ||
                    "仅合并同用途连续共线直线；0.001 mm 外的间隙保留。"}
              </p>
            </div>
            <details>
              <summary>图层锁定</summary>
              {[...new Set(state.segments.map((e) => e.layer))].map((l) => (
                <label key={l}>
                  <input
                    type="checkbox"
                    checked={locked.has(l)}
                    disabled={busy}
                    onChange={() => {
                      setLocked((old) => {
                        const n = new Set(old);
                        n.has(l) ? n.delete(l) : n.add(l);
                        return n;
                      });
                      setSelected(new Set());
                      setNodeIds([]);
                    }}
                  />
                  {l}
                </label>
              ))}
            </details>
            {candidates.length > 1 && (
              <details open>
                <summary>重合候选 · {candidates.length}</summary>
                {candidates.map((id) => (
                  <button key={id} onClick={() => select([id])}>
                    {id}
                  </button>
                ))}
              </details>
            )}
            {(tool === "node" || tool === "connect") && (
              <div className="dieline-node">
                <h3>端点修复</h3>
                <p>已选 {nodeIds.length} 个节点（Shift 追加）</p>
                {nodeIds.length === 1 &&
                  (["x", "y"] as const).map((axis, i) => (
                    <label key={axis}>
                      {axis.toUpperCase()} mm
                      <input
                        key={
                          nodeIds[0] + axis + state.nodes[nodeIds[0]]?.point[i]
                        }
                        type="number"
                        step="0.1"
                        defaultValue={state.nodes[nodeIds[0]]?.point[i]}
                        onBlur={(e) => {
                          const value = Number(e.target.value);
                          if (!Number.isFinite(value) || Math.abs(value) > 1e6)
                            return;
                          const id = nodeIds[0],
                            p: V2 = [...state.nodes[id].point];
                          if (p[i] === value) return;
                          p[i] = value;
                          edit((s) => moveNode(s, id, p));
                        }}
                      />
                    </label>
                  ))}
                <button disabled={nodeIds.length !== 2} onClick={join}>
                  连接 / 闭合两个开放端点
                </button>
                <button
                  disabled={nodeIds.length !== 2}
                  onClick={() => setMergePreview(true)}
                >
                  预览合并到第一个端点
                </button>
                {mergePreview && <button onClick={merge}>确认合并端点</button>}
              </div>
            )}
            <button
              disabled={!chosen.length}
              onClick={() => {
                if (
                  window.confirm(
                    `确认删除 ${chosen.length} 条选中线段？可撤销。`,
                  )
                ) {
                  edit((s) => {
                    s.segments = s.segments.filter(
                      (e) => !selected.has(e.id) || locked.has(e.layer),
                    );
                  });
                  setSelected(new Set());
                }
              }}
            >
              删除选中线段…
            </button>
            {result?.warnings.map((message, i) => (
              <p className="dieline-note" key={i}>
                {message}
              </p>
            ))}
            <h3>检查问题 · {issues.length}</h3>
            <div className="dieline-issues">
              {issues.map((issue, i) => (
                <button
                  key={i}
                  onClick={() => {
                    setFilter("*");
                    setLayer("*");
                    setSelected(new Set(issue.ids));
                    if (issue.ids.length) fit(new Set(issue.ids));
                  }}
                >
                  {issue.message}
                  {issue.ids.length > 0 && (
                    <small>{issue.ids.slice(0, 3).join("、")}</small>
                  )}
                </button>
              ))}
              {!issues.length && (
                <p>{result ? "检查完成" : "指定用途后点击“检查并生成”"}</p>
              )}
            </div>
          </aside>
        </div>
        <footer>
          <div className="dieline-zoom">
            <button aria-label="缩小" onClick={() => zoom(1.25)}>
              −
            </button>
            <input
              aria-label="缩放比例"
              type="number"
              min="0.001"
              max="100000"
              value={Number(scale.toFixed(2))}
              onChange={(e) => {
                const n = Number(e.target.value);
                if (n > 0) zoom(scale / n);
              }}
            />
            %
            <button aria-label="放大" onClick={() => zoom(0.8)}>
              ＋
            </button>
            <button onClick={() => fit()}>适合全部</button>
            <button disabled={!selected.size} onClick={() => fit(selected)}>
              适合所选
            </button>
          </div>
          <span>
            待指定 {unknown} · 问题 {issues.length}
            {result ? ` · ${result.sheets.length} 张纸样` : ""}
          </span>
          <button disabled={busy} onClick={build}>
            {busy ? "正在生成…" : "检查并生成"}
          </button>
          <button
            className="primary"
            disabled={
              busy || unknown > 0 || issues.length > 0 || !result?.sheets.length
            }
            onClick={() => result && onImport(result)}
          >
            确认导入
          </button>
        </footer>
      </section>
    </div>
  );
}
