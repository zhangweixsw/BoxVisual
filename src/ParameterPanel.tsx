import DockPanel from "./DockPanel";
import { canonicalBinding, otherEdgeLengths } from "./dimensionRules";
import {
  forwardRef,
  useImperativeHandle,
  useRef,
  useState,
  useEffect,
} from "react";
import { uid, type Project, type Sheet, type EdgeRef } from "./model";
import type { DimensionBinding, Parameter } from "./cadTypes";
import { edgeEntity, edgeLength, edgeLabel } from "./cad";
import { measureBinding } from "./solver";
import { formatExpression, hasDrivingDependents } from "./expressions";
export interface ParameterHandle {
  define: (binding?: DimensionBinding) => void;
  pickEdge: (s: Sheet, e: EdgeRef) => boolean;
  isPicking: () => boolean;
  cancel: () => void;
}
export default forwardRef<
  ParameterHandle,
  {
    project: Project;
    visible: boolean;
    selectedSheetId: string;
    selectedBinding?: DimensionBinding;
    onLocate: (binding: DimensionBinding) => void;
    onVisible: (v: boolean) => void;
    onCommit: (p: Project, stamp: string) => boolean;
    notify: (message: string) => void;
  }
>(function ParameterPanel(
  {
    project,
    visible,
    selectedSheetId,
    selectedBinding,
    onLocate,
    onVisible,
    onCommit,
    notify,
  },
  ref,
) {
  const [editing, setEditing] = useState<Parameter | null>(null),
    [extras, setExtras] = useState<Parameter[]>([]),
    [picking, setPicking] = useState<false | "reference" | "target">(false),
    [shapeOverrides, setShapeOverrides] = useState<Record<string, boolean>>({}),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const worker = useRef<Worker | null>(null),
    latest = useRef(project);
  latest.current = project;
  useEffect(() => () => worker.current?.terminate(), []);
  const targetSheet = project.sheets.find(
    (s) => s.id === (editing?.binding?.sheetId || selectedSheetId),
  );
  const describeBinding = (b: DimensionBinding) => {
    const s = project.sheets.find((s) => s.id === b.sheetId);
    return (
      (s?.name || "缺失对象") +
      " / " +
      (b.holeId
        ? "孔 " +
          ((
            s?.cad?.features.find((f) => f.id === b.featureId) as any
          )?.holes?.findIndex((h: any) => h.id === b.holeId) +
            1) +
          " / "
        : "") +
      (b.extrusionId
        ? "拉伸长度（两侧共用）"
        : b.edgeId && s
          ? edgeLabel(s, b.edgeId)
          : b.property === "width"
            ? "孔宽 / 直径"
            : b.property === "height"
              ? "孔高"
              : "圆角半径")
    );
  };
  const localBinding = (b: DimensionBinding): DimensionBinding => {
    const s = project.sheets.find((s) => s.id === b.sheetId);
    return s
      ? canonicalBinding(s, b.edgeId ? { ...b, mode: b.mode || "local" } : b)
      : b;
  };
  const sameDriver = (a: DimensionBinding, b: DimensionBinding) => {
    const aa = localBinding(a),
      bb = localBinding(b);
    return (
      aa.sheetId === bb.sheetId &&
      (aa.extrusionId || bb.extrusionId
        ? aa.extrusionId === bb.extrusionId
        : aa.edgeId === bb.edgeId &&
          aa.featureId === bb.featureId &&
          aa.holeId === bb.holeId &&
          aa.property === bb.property)
    );
  };
  const editParameter = (p: Parameter): Parameter => ({
    ...structuredClone(p),
    ...(p.binding ? { binding: localBinding(p.binding) } : {}),
  });
  const bindTarget = (b: DimensionBinding) => {
    if (!editing) return;
    const owner = [...(project.parameters || []), ...extras].find(
      (p) => p.id !== editing.id && p.binding && sameDriver(p.binding, b),
    );
    if (owner) {
      setError(
        "该边已由 " + owner.name + " 驱动，请选择另一条边或编辑 " + owner.name,
      );
      return;
    }
    setEditing({ ...editing, binding: localBinding(b), unit: "mm" });
    setPicking(false);
    setError("");
    onLocate(b);
    notify("已选择驱动边：" + describeBinding(b) + "；点击应用参数后更新模型");
  };
  const nextName = (list: Parameter[]) => {
    let i = 0;
    while (
      list.some(
        (p) =>
          p.name === (i < 26 ? String.fromCharCode(65 + i) : "尺寸" + (i + 1)),
      )
    )
      i++;
    return i < 26 ? String.fromCharCode(65 + i) : "尺寸" + (i + 1);
  };
  const stop = () => {
    worker.current?.terminate();
    worker.current = null;
    setBusy(false);
  };
  const define = (binding?: DimensionBinding) => {
    stop();
    setShapeOverrides({});
    const existing = project.parameters?.find(
        (p) => p.binding && binding && sameDriver(p.binding, binding),
      ),
      value = binding
        ? measureBinding(
            project.sheets.find((s) => s.id === binding.sheetId)!,
            binding,
          )
        : 10;
    setEditing(
      existing
        ? editParameter(existing)
        : {
            id: uid(),
            name: nextName(project.parameters || []),
            expression: String(Number(value.toFixed(6))),
            unit: "mm",
            value,
            binding: binding ? localBinding(binding) : undefined,
          },
    );
    setExtras([]);
    setPicking(false);
    setError("");
    onVisible(true);
  };
  useImperativeHandle(ref, () => ({
    define,
    isPicking: () => !!picking && !!editing,
    pickEdge: (s, e) => {
      if (!picking || !editing) return false;
      try {
        const edge = edgeEntity(s, e);
        if (edge.id.includes(":unresolved:"))
          throw Error("边来源已失效，请重新选边");
        if (edge.curved) throw Error("曲线请引用孔直径或宽高");
        const binding: DimensionBinding = {
            sheetId: s.id,
            edgeId: edge.id,
            mode: "local",
            stage: s.cad!.features.at(-1)?.id || "base",
          },
          all = [...(project.parameters || []), ...extras],
          existing = all.find(
            (p) => p.binding && sameDriver(p.binding, binding),
          ),
          source = existing || {
            id: uid(),
            name: nextName([...all, editing]),
            expression: String(Number(edgeLength(s, edge.id).toFixed(6))),
            unit: "mm" as const,
            value: edgeLength(s, edge.id),
            binding,
          };
        if (picking === "target") {
          bindTarget(binding);
          return true;
        }
        if (!existing) {
          setExtras((v) => [...v, source]);
          notify("将建立基准尺寸 " + source.name + "，确认公式后一起保存");
        }
        setEditing({
          ...editing,
          expression:
            editing.expression === "0" || !editing.expression
              ? " " + source.name
              : editing.expression + source.name,
          ast: undefined,
        });
        setPicking(false);
      } catch (e) {
        setError(String(e));
      }
      return true;
    },
    cancel: () => {
      setPicking(false);
      setEditing(null);
      setExtras([]);
      worker.current?.terminate();
      worker.current = null;
      setBusy(false);
    },
  }));
  const run = (parameters: Parameter[]) => {
    try {
      for (const p of parameters)
        if (p.binding) {
          p.binding = localBinding(p.binding);
          if (
            p.id === editing?.id &&
            p.binding.mode === "local" &&
            p.binding.edgeId &&
            !p.binding.extrusionId
          ) {
            const s = project.sheets.find((s) => s.id === p.binding!.sheetId)!;
            p.binding.stage = s.cad!.features.at(-1)?.id || "base";
            p.binding.preservedLengths = otherEdgeLengths(s, p.binding.edgeId);
          }
        }
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    worker.current?.terminate();
    const w = new Worker(new URL("./parameter.worker.ts", import.meta.url), {
      type: "module",
    });
    worker.current = w;
    setBusy(true);
    setError("");
    const stamp = project.updated,
      revision = crypto.randomUUID();
    w.onmessage = (e) => {
      if (worker.current !== w) return;
      if (e.data.revision !== revision) return;
      setBusy(false);
      w.terminate();
      if (latest.current.updated !== stamp) {
        setError("模型已变化，请重新应用公式");
        return;
      }
      if (e.data.error) {
        setError(e.data.error);
        return;
      }
      if (!onCommit(e.data.project, stamp)) {
        setError("模型未更新：请先完成当前草图或取消其他编辑，再应用参数");
        return;
      }
      const current =
        editing &&
        e.data.project.parameters.find((p: Parameter) => p.id === editing.id);
      notify(
        current?.binding
          ? current.name + " 已驱动模型更新"
          : current
            ? hasDrivingDependents(current.id, e.data.project.parameters)
              ? current.name + " 已通过公式联动更新模型"
              : current.name + " 已保存为用户参数，仅计算数值，不改变几何"
            : "参数已更新",
      );
      setShapeOverrides({});
      stop();
      setEditing(null);
      setExtras([]);
      setPicking(false);
    };
    w.onerror = (e) => {
      setBusy(false);
      setError("求解失败：" + e.message);
      w.terminate();
    };
    const proposed = structuredClone(project);
    if (targetSheet && shapeOverrides[targetSheet.id] !== undefined) {
      const s = proposed.sheets.find((s) => s.id === targetSheet.id)!;
      s.cad!.preserveAngles = shapeOverrides[targetSheet.id];
    }
    w.postMessage({ revision, project: { ...proposed, parameters } });
  };
  return (
    <DockPanel
      id="ParameterPanel-1"
      title="工程参数"
      className="property-section parameter-panel"
      hidden={!visible}
    >
      <div className="section-title">
        <h2>工程参数</h2>
        <button className="link-btn" onClick={() => onVisible(false)}>
          收起
        </button>
      </div>
      <div className="parameter-list">
        {(project.parameters || []).map((p) => (
          <button
            key={p.id}
            data-parameter-id={p.id}
            data-parameter-name={p.name}
            className={editing?.id === p.id ? "active" : ""}
            onClick={() => {
              stop();
              setShapeOverrides({});
              setEditing(editParameter(p));
              if (p.binding) onLocate(p.binding);
              setExtras([]);
              setError("");
              setPicking(false);
            }}
          >
            <strong>{p.name}</strong>
            <span>{p.expression}</span>
            <small
              className={
                p.binding ? "parameter-driving" : "parameter-value-only"
              }
              title={
                p.binding
                  ? describeBinding(p.binding)
                  : hasDrivingDependents(p.id, project.parameters || [])
                    ? "未直接绑定，通过关联公式驱动其他尺寸"
                    : "未绑定几何，只参与公式计算"
              }
            >
              {p.binding
                ? (p.binding.mode === "local" ? "局部驱动 · " : "整体驱动 · ") +
                  describeBinding(p.binding)
                : hasDrivingDependents(p.id, project.parameters || [])
                  ? "联动 · 通过公式驱动其他尺寸"
                  : "仅计算 · 未绑定几何"}{" "}
              · {p.value.toFixed(3)} {p.unit === "mm" ? "mm" : ""}
            </small>
          </button>
        ))}
      </div>
      <div className="parameter-actions">
        <button className="outline-btn" onClick={() => define()}>
          ＋用户参数
        </button>
      </div>
      {!editing && (
        <p className="field-note">
          选中直边按 L 定义尺寸。支持跨对象公式，例如 B−3 mm、B*0.8。
        </p>
      )}
      {editing && (
        <DockPanel
          id="ParameterPanel-2"
          title="尺寸公式"
          className="parameter-editor"
        >
          <label>
            尺寸名称
            <input
              disabled={busy}
              aria-label="尺寸名称"
              value={editing.name}
              onChange={(e) => setEditing({ ...editing, name: e.target.value })}
            />
          </label>
          <label>
            表达式
            <textarea
              disabled={busy}
              aria-label="尺寸表达式"
              value={editing.expression}
              onChange={(e) =>
                setEditing({
                  ...editing,
                  expression: e.target.value,
                  ast: undefined,
                })
              }
            />
          </label>
          {!editing.binding && (
            <select
              disabled={busy}
              aria-label="参数单位"
              value={editing.unit}
              onChange={(e) =>
                setEditing({
                  ...editing,
                  unit: e.target.value as "mm" | "scalar",
                })
              }
            >
              <option value="mm">毫米</option>
              <option value="scalar">无单位比例</option>
            </select>
          )}
          <button
            className={
              "outline-btn full " + (picking === "reference" ? "active" : "")
            }
            disabled={busy}
            onClick={() => {
              setPicking(picking === "reference" ? false : "reference");
              setEditing({ ...editing, expression: "", ast: undefined });
            }}
          >
            {picking === "reference"
              ? "请在二维或三维点击基准边"
              : "拾取边引用"}
          </button>
          <p className="field-note">
            {editing.binding
              ? "驱动尺寸：" + describeBinding(editing.binding)
              : hasDrivingDependents(editing.id, project.parameters || [])
                ? "此参数通过关联公式更新其他驱动尺寸；也可以直接绑定到一条边。"
                : "仅计算数值，不会改变展开图或三维。要修改尺寸，请先绑定到边。"}
            {extras.length
              ? " · 待新增基准：" + extras.map((p) => p.name).join("、")
              : ""}
          </p>
          <div className="parameter-target-actions">
            <button
              className="outline-btn full"
              disabled={busy || !selectedBinding}
              onClick={() => selectedBinding && bindTarget(selectedBinding)}
            >
              绑定到选中边
            </button>
            <button
              className={"link-btn " + (picking === "target" ? "active" : "")}
              disabled={busy}
              onClick={() => {
                setPicking(picking === "target" ? false : "target");
                setError("");
              }}
            >
              {picking === "target"
                ? "请在视图中点击需要改变的边"
                : "在视图中选择驱动边"}
            </button>
            {editing.binding && (
              <button
                className="link-btn"
                onClick={() => onLocate(editing.binding!)}
              >
                定位驱动边
              </button>
            )}
          </div>
          {editing.binding?.extrusionId && (
            <p className="field-note">
              此尺寸同时控制拉伸长度及两条侧边；修改后一起重算。需单改一侧，可双击展开图该侧边尺寸，取消“两侧等长联动”后应用。
            </p>
          )}
          {editing.binding?.edgeId && !editing.binding.extrusionId && (
            <div className="parameter-shape-options">
              <label className="parameter-mode-label">
                尺寸联动方式
                <select
                  aria-label="尺寸联动方式"
                  disabled={busy}
                  value={editing.binding.mode || "local"}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      binding: {
                        ...editing.binding!,
                        mode: e.target.value as "local" | "shape",
                      },
                    })
                  }
                >
                  <option value="local">保持其他边长（默认）</option>
                  <option value="shape">整体形状求解（允许其他边改变）</option>
                </select>
              </label>
              <p className="field-note">
                {editing.binding.mode !== "shape"
                  ? "只修改驱动边长，保持其他独立边长；连接位置与夹角可调整。若无法同时满足则提示冲突，不自动改变其他边长。拉伸侧边可在展开图尺寸框中解锁，独立设置长度。"
                  : "允许整张纸的自由顶点参与求解，可保持整体直角与平行关系。"}
              </p>
            </div>
          )}
          {targetSheet &&
            editing.binding?.mode === "shape" &&
            !editing.binding.extrusionId && (
              <div className="parameter-shape-options">
                <span>{targetSheet.name} · 形状约束</span>
                <label>
                  <input
                    type="checkbox"
                    aria-label="保持直角与平行"
                    checked={
                      shapeOverrides[targetSheet.id] ??
                      targetSheet.cad?.preserveAngles ??
                      true
                    }
                    disabled={busy}
                    onChange={(e) =>
                      setShapeOverrides({
                        ...shapeOverrides,
                        [targetSheet.id]: e.target.checked,
                      })
                    }
                  />
                  保持直角与平行
                </label>
                <p className="field-note">
                  {(shapeOverrides[targetSheet.id] ??
                  targetSheet.cad?.preserveAngles ??
                  true)
                    ? "保留当前已有的直角和平行关系。矩形对边要不等长时，请取消勾选后应用。"
                    : "允许轮廓改变夹角，支持对边不等长；固定基准与纸面连接保留。"}{" "}
                  · 随应用参数一起生效
                </p>
              </div>
            )}
          <button
            className="primary-btn full"
            disabled={busy}
            onClick={() => {
              const params = [
                ...(project.parameters || []).filter(
                  (p) => p.id !== editing.id,
                ),
                ...extras,
                editing,
              ].map((p) => structuredClone(p));
              for (const p of params)
                if (p.ast && p.id !== editing.id)
                  p.expression = formatExpression(p.ast, params);
              run(params);
            }}
          >
            {busy ? "正在求解…" : "应用参数"}
          </button>
          <div className="parameter-actions">
            <button
              className="link-btn"
              onClick={() => {
                stop();
                setEditing(null);
                setExtras([]);
                setPicking(false);
              }}
            >
              取消
            </button>
            {editing.binding && (
              <button
                className="link-btn"
                onClick={() =>
                  run(
                    (project.parameters || []).map((p) =>
                      p.id === editing.id ? { ...p, binding: undefined } : p,
                    ),
                  )
                }
              >
                解除尺寸绑定
              </button>
            )}
            <button
              className="link-btn danger"
              onClick={() =>
                run(
                  (project.parameters || []).filter((p) => p.id !== editing.id),
                )
              }
            >
              删除参数
            </button>
          </div>
        </DockPanel>
      )}
      {error && (
        <p className="validation-error" role="alert">
          {error}
        </p>
      )}
    </DockPanel>
  );
});
