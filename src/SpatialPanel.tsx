import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import type { Project, Selection, Sheet } from "./model";
import { uid } from "./model";
import type { Pick } from "./Scene";
import DockPanel from "./DockPanel";
import {
  selectedSpatialRef,
  spatialOptions,
  spatialGeometry,
  spatialLabels,
  type SpatialConstraint,
  type SpatialKind,
  type SpatialRef,
} from "./spatial";
export interface SpatialHandle {
  start: (kind?: SpatialKind) => void;
  pick: (hit: Pick) => boolean;
  isPicking: () => boolean;
  cancel: () => void;
}
export default forwardRef<
  SpatialHandle,
  {
    project: Project;
    sheet: Sheet;
    selection: Selection;
    blocked: boolean;
    onMode: (mode: "point" | "edge" | "face") => void;
    onLocate: (r: SpatialRef) => void;
    onCommit: (p: Project, stamp: string) => boolean;
  }
>(function SpatialPanel(
  { project, sheet, selection, blocked, onMode, onLocate, onCommit },
  ref,
) {
  const [draft, setDraft] = useState<SpatialConstraint | null>(null),
    [picking, setPicking] = useState<"a" | "b" | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const worker = useRef<Worker | null>(null),
    latest = useRef(project);
  latest.current = project;
  useEffect(() => () => worker.current?.terminate(), []);
  useEffect(() => {
    if (blocked) setPicking(null);
  }, [blocked]);
  const reveal = () => {
    window.dispatchEvent(
      new CustomEvent("boxvisual:open-panel", { detail: "spatial" }),
    );
    setTimeout(
      () =>
        document
          .querySelector('[data-panel="spatial"]')
          ?.scrollIntoView({ block: "nearest" }),
      0,
    );
  };
  const start = (kind: SpatialKind = "parallel") => {
    if (busy) return;
    reveal();
    setError("");
    setPicking(null);
    if (blocked) {
      setError("请先应用或取消孔位编辑");
      return;
    }
    let a: SpatialRef | undefined;
    try {
      a = selectedSpatialRef(sheet, selection);
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    if (!a) {
      setError("请先选择一条直边、一个面或一个点，再添加约束");
      return;
    }
    const opts = project.sheets
      .flatMap(spatialOptions)
      .filter(
        (o) => o.ref.entityId !== a!.entityId || o.ref.sheetId !== a!.sheetId,
      );
    const b = (
      opts.find(
        (o) => o.ref.kind === a!.kind && o.ref.sheetId !== a!.sheetId,
      ) ||
      opts.find((o) => o.ref.kind === a!.kind) ||
      opts[0]
    )?.ref;
    const next: SpatialConstraint = {
      id: uid(),
      name:
        spatialLabels[kind] +
        " " +
        ((project.spatialConstraints?.length || 0) + 1),
      kind,
      a,
      b: ["fixed", "axisParallel"].includes(kind) ? undefined : b,
      axis: "x",
      value: kind === "angle" ? 90 : 0,
      enabled: true,
    };
    if (kind === "fixed")
      try {
        next.fixedPoints = spatialGeometry(project, a).points.map((p) =>
          p.toArray(),
        );
      } catch (e) {
        setError((e as Error).message);
        return;
      }
    setDraft(next);
  };
  useImperativeHandle(ref, () => ({
    start,
    isPicking: () => !!picking,
    cancel: () => setPicking(null),
    pick: (hit) => {
      if (!draft || !picking) return false;
      const entityId = hit.vertex?.id || hit.edge?.id || hit.faceId;
      if (!entityId) {
        setError("请点击一个有效的点、直边或面");
        return true;
      }
      const r: SpatialRef = {
        sheetId: hit.id,
        kind: hit.vertex ? "vertex" : hit.edge ? "edge" : "face",
        entityId,
      };
      setDraft({
        ...draft,
        [picking]: r,
        ...(picking === "a" ? { fixedPoints: undefined } : {}),
      });
      setPicking(null);
      setError("");
      return true;
    },
  }));
  const submit = (p: Project, after?: () => void) => {
    setError("");
    setBusy(true);
    setPicking(null);
    worker.current?.terminate();
    const w = new Worker(new URL("./parameter.worker.ts", import.meta.url), {
      type: "module",
    });
    worker.current = w;
    const stamp = project.updated;
    const timer = setTimeout(() => {
      w.terminate();
      setBusy(false);
      setError("求解超时，工程未改变");
    }, 12000);
    w.onmessage = (e) => {
      clearTimeout(timer);
      w.terminate();
      worker.current = null;
      setBusy(false);
      if (latest.current.updated !== stamp) {
        setError("工程已变化，请重新应用约束");
        return;
      }
      if (e.data.error) {
        setError(e.data.error);
        return;
      }
      if (onCommit(e.data.project, stamp)) after?.();
      else setError("约束未提交，请查看底部提示；工程已保留");
    };
    w.onerror = () => {
      clearTimeout(timer);
      w.terminate();
      setBusy(false);
      setError("约束计算失败，工程未改变");
    };
    w.postMessage({ revision: stamp, mode: "spatial", project: p });
  };
  const save = () => {
    if (!draft) return;
    try {
      const p = structuredClone(project),
        next = structuredClone(draft);
      if (["fixed", "axisParallel"].includes(next.kind)) delete next.b;
      if (next.kind === "fixed" && !next.fixedPoints)
        next.fixedPoints = spatialGeometry(p, next.a).points.map((p) =>
          p.toArray(),
        );
      p.spatialConstraints = (p.spatialConstraints || []).filter(
        (c) => c.id !== next.id,
      );
      p.spatialConstraints.push(next);
      submit(p, () => setDraft(null));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const anchor = (which: "a" | "b") => {
    if (!draft) return null;
    const r = draft[which],
      s = project.sheets.find((s) => s.id === r?.sheetId) || sheet;
    return (
      <div className="spatial-anchor">
        <strong>{which === "a" ? "目标实体" : "参考实体"}</strong>
        <select
          aria-label={which === "a" ? "约束目标对象" : "约束参考对象"}
          value={s.id}
          onChange={(e) => {
            const s = project.sheets.find((s) => s.id === e.target.value)!;
            setDraft({
              ...draft,
              [which]: spatialOptions(s)[0]?.ref,
              fixedPoints: undefined,
            });
          }}
        >
          {project.sheets.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <select
          aria-label={which === "a" ? "约束目标实体" : "约束参考实体"}
          value={r ? JSON.stringify(r) : ""}
          onChange={(e) =>
            setDraft({
              ...draft,
              [which]: JSON.parse(e.target.value),
              fixedPoints: undefined,
            })
          }
        >
          <option value="" disabled>
            选择点、边或面
          </option>
          {spatialOptions(s).map((o) => (
            <option key={JSON.stringify(o.ref)} value={JSON.stringify(o.ref)}>
              {o.label}
            </option>
          ))}
        </select>
        <div className="spatial-picks">
          {(["point", "edge", "face"] as const).map((mode, i) => (
            <button
              key={mode}
              type="button"
              className={picking === which ? "active" : ""}
              onClick={() => {
                onMode(mode);
                setPicking(which);
                setError("");
              }}
            >
              拾取{["点", "边", "面"][i]}
            </button>
          ))}
          {r && <button onClick={() => onLocate(r)}>定位</button>}
        </div>
      </div>
    );
  };
  return (
    <DockPanel
      id="spatial"
      title="三维几何约束"
      className="property-section spatial-panel"
    >
      <div className="section-title">
        <h2>三维几何约束</h2>
        <span className="count">{project.spatialConstraints?.length || 0}</span>
      </div>
      <p className="field-note">
        约束折叠后的姿态，纸面尺寸不变。同一纸样保持固定面；跨对象时目标纸样可整体移动与旋转。
      </p>
      <div className="spatial-list">
        {(project.spatialConstraints || []).map((c) => (
          <div key={c.id} className={draft?.id === c.id ? "active" : ""}>
            <input
              type="checkbox"
              aria-label={"启用约束 " + c.name}
              checked={c.enabled}
              disabled={busy || blocked}
              onChange={(e) => {
                const p = structuredClone(project);
                p.spatialConstraints!.find((v) => v.id === c.id)!.enabled =
                  e.target.checked;
                submit(p);
              }}
            />
            <button
              disabled={busy || blocked}
              onClick={() => {
                setDraft(structuredClone(c));
                setError("");
                setPicking(null);
              }}
            >
              {c.name}
              <small>
                {spatialLabels[c.kind]}
                {["center", "axisDistance", "axisParallel"].includes(c.kind)
                  ? " · " + c.axis.toUpperCase()
                  : ""}
              </small>
            </button>
            <button title={"定位约束 " + c.name} onClick={() => onLocate(c.a)}>
              ↗
            </button>
          </div>
        ))}
      </div>
      <button
        className="secondary-btn full"
        disabled={busy || blocked}
        onClick={() => start()}
      >
        ＋ 添加几何约束
      </button>
      {draft && (
        <fieldset disabled={busy || blocked} className="spatial-editor">
          <label>
            约束名称
            <input
              aria-label="约束名称"
              maxLength={100}
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            />
          </label>
          <label>
            约束类型
            <select
              aria-label="约束类型"
              value={draft.kind}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  kind: e.target.value as SpatialKind,
                  fixedPoints: undefined,
                })
              }
            >
              {Object.entries(spatialLabels).map(([kind, label]) => (
                <option key={kind} value={kind}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {anchor("a")}
          {!["fixed", "axisParallel"].includes(draft.kind) && anchor("b")}
          {["center", "axisDistance", "axisParallel"].includes(draft.kind) && (
            <label>
              世界坐标轴
              <select
                aria-label="约束坐标轴"
                value={draft.axis}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    axis: e.target.value as "x" | "y" | "z",
                  })
                }
              >
                {["x", "y", "z"].map((a) => (
                  <option key={a} value={a}>
                    {a.toUpperCase()}
                  </option>
                ))}
              </select>
            </label>
          )}
          {["angle", "distance", "axisDistance", "coplanar"].includes(
            draft.kind,
          ) && (
            <label>
              {draft.kind === "angle"
                ? "夹角（°）"
                : draft.kind === "coplanar"
                  ? "沿参考面法线的间距（mm），0 为共面"
                  : "距离（mm）"}
              <input
                type="number"
                aria-label="约束数值"
                step="0.1"
                value={draft.value}
                onChange={(e) =>
                  setDraft({ ...draft, value: e.target.valueAsNumber })
                }
              />
            </label>
          )}
          <p className="field-note">
            {draft.kind === "center"
              ? "将目标实体的中点/中心与参考实体的中点/中心，在指定世界轴上对齐。其余轴仍可移动。"
              : draft.kind === "fixed"
                ? "固定点的位置、边的两个端点或面的全部边界点。解除此项后恢复相应自由度。"
                : draft.kind === "axisParallel" && draft.a.kind === "face"
                  ? "选面时，约束面法线平行于指定世界轴。"
                  : draft.kind === "distance"
                    ? "测量两实体中点/中心的直线距离，不是轮廓净距。"
                    : draft.kind === "parallel" ||
                        draft.kind === "perpendicular"
                      ? "线线、面面按夹角判断；线面按直线与平面的关系判断。点不支持方向约束。"
                      : "参考实体只有同时被列为目标时才参与联动；无法满足时不提交。"}
          </p>
          {picking && (
            <p className="field-note">
              正在拾取{picking === "a" ? "目标" : "参考"}，点击视图中的实体；Esc
              退出拾取。
            </p>
          )}
          <button className="primary-btn full" onClick={save}>
            应用三维约束
          </button>
          <div className="spatial-picks">
            <button
              onClick={() => {
                setDraft(null);
                setPicking(null);
                setError("");
              }}
            >
              取消
            </button>
            <button
              className="danger"
              onClick={() => {
                const p = structuredClone(project);
                p.spatialConstraints = (p.spatialConstraints || []).filter(
                  (c) => c.id !== draft.id,
                );
                submit(p, () => setDraft(null));
              }}
            >
              删除约束
            </button>
          </div>
        </fieldset>
      )}
      {busy && <p role="status">正在求解，视图仍可调整…</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </DockPanel>
  );
});
