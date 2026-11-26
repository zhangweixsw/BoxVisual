import { forwardRef, useImperativeHandle, useState, useEffect } from "react";
import type { Project, Selection, Sheet } from "./model";
import { uid } from "./model";
import { edgeList, vertices } from "./editor";
import { faceEntities, edgeLabel, edgeEntity } from "./cad";
import type { Pick } from "./Scene";
import {
  anchorGeometry,
  constraintGeometry,
  applyPlacementConstraints,
  type PlacementAnchor,
  type PlacementConstraint,
} from "./placement";
import DockPanel from "./DockPanel";
export interface PlacementHandle {
  start: () => void;
  pick: (hit: Pick) => boolean;
  isPicking: () => boolean;
  cancel: () => void;
}
function options(s: Sheet) {
  const opts: { value: string; label: string; ref: PlacementAnchor }[] = [
    {
      value: "center",
      label: "图形中心",
      ref: { sheetId: s.id, kind: "center" },
    },
  ];
  const es = [...new Map(edgeList(s).map((e) => [e.ref.id, e])).values()];
  for (const e of es) {
    if (!e.ref.id) continue;
    let curved = false;
    try {
      curved = !!edgeEntity(s, e.ref).curved;
    } catch {
      continue;
    }
    if (!curved)
      opts.push({
        value: "edge:" + e.ref.id,
        label: edgeLabel(s, e.ref.id) + " · 直边",
        ref: { sheetId: s.id, kind: "edge", entityId: e.ref.id },
      });
  }
  for (const [i, v] of vertices(s).entries())
    if (v.ref.id)
      opts.push({
        value: "vertex:" + v.ref.id,
        label: "点 P" + (i + 1),
        ref: { sheetId: s.id, kind: "vertex", entityId: v.ref.id },
      });
  for (const f of faceEntities(s))
    for (const [loc, label] of [
      ["center", "中心"],
      ["left", "左边界"],
      ["right", "右边界"],
      ["top", "上边界"],
      ["bottom", "下边界"],
    ] as const)
      opts.push({
        value: "face:" + f.id + ":" + loc,
        label: `面 F${f.index + 1} · ${label}`,
        ref: { sheetId: s.id, kind: "face", entityId: f.id, location: loc },
      });
  return opts;
}
const equal = (a: PlacementAnchor, b: PlacementAnchor) =>
  a.sheetId === b.sheetId &&
  a.kind === b.kind &&
  a.entityId === b.entityId &&
  (a.location || "center") === (b.location || "center");
export default forwardRef<
  PlacementHandle,
  {
    project: Project;
    selected: Sheet;
    selection: Selection;
    blocked: boolean;
    onCommit: (fn: (p: Project) => void) => boolean;
    onMode: (mode: "object" | "point" | "edge" | "face") => void;
  }
>(function PlacementPanel(
  { project, selected, selection, blocked, onCommit, onMode },
  ref,
) {
  const [editing, setEditing] = useState<PlacementConstraint | null>(null),
    [picking, setPicking] = useState<"target" | "reference" | false>(false),
    [error, setError] = useState(""),
    [side, setSide] = useState<"current" | "positive" | "negative">("current");
  const suggested = (): PlacementAnchor =>
    selection.edges[0]?.id
      ? { sheetId: selected.id, kind: "edge", entityId: selection.edges[0].id }
      : selection.points[0]?.id
        ? {
            sheetId: selected.id,
            kind: "vertex",
            entityId: selection.points[0].id,
          }
        : selection.faceId
          ? {
              sheetId: selected.id,
              kind: "face",
              entityId: selection.faceId,
              location: "center",
            }
          : { sheetId: selected.id, kind: "center" };
  const create = () => {
    window.dispatchEvent(
      new CustomEvent("boxvisual:open-panel", { detail: "placement" }),
    );
    const target = suggested(),
      reference = project.sheets.find((s) => s.id !== selected.id);
    if (!reference) {
      setError("请先在展开图绘制或添加另一个独立图形");
      return;
    }
    setEditing({
      id: uid(),
      name: "位置 " + ((project.placementConstraints?.length || 0) + 1),
      target,
      reference: { sheetId: reference.id, kind: "center" },
      mode: "x",
      distance: 5,
      enabled: true,
    });
    setError("");
    setPicking(false);
    setSide("current");
  };
  useImperativeHandle(ref, () => ({
    start: create,
    isPicking: () => !!picking,
    pick: (hit) => {
      if (!picking || !editing) return false;
      const target: PlacementAnchor = hit.edge?.id
        ? { sheetId: hit.id, kind: "edge", entityId: hit.edge.id }
        : hit.vertex?.id
          ? { sheetId: hit.id, kind: "vertex", entityId: hit.vertex.id }
          : hit.faceId
            ? {
                sheetId: hit.id,
                kind: "face",
                entityId: hit.faceId,
                location: "center",
              }
            : { sheetId: hit.id, kind: "center" };
      setEditing({ ...editing, [picking]: target });
      setPicking(false);
      setError("");
      return true;
    },
    cancel: () => setPicking(false),
  }));
  useEffect(() => {
    if (blocked) setPicking(false);
  }, [blocked]);
  const anchorEditor = (which: "target" | "reference") => {
    if (!editing) return null;
    const a = editing[which],
      sheet = project.sheets.find((s) => s.id === a.sheetId),
      opts = sheet ? options(sheet) : [];
    return (
      <div className="placement-anchor">
        <h3>
          {which === "target"
            ? "移动的图形（只改变位置）"
            : "参考图形（保持原位）"}
        </h3>
        <select
          aria-label={which === "target" ? "移动图形" : "参考图形"}
          value={a.sheetId}
          onChange={(e) =>
            setEditing({
              ...editing,
              [which]: { sheetId: e.target.value, kind: "center" },
            })
          }
        >
          {project.sheets.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <select
          aria-label={which === "target" ? "目标定位元素" : "参考定位元素"}
          value={opts.find((o) => equal(o.ref, a))?.value || ""}
          onChange={(e) => {
            const v = opts.find((o) => o.value === e.target.value);
            if (v) setEditing({ ...editing, [which]: v.ref });
          }}
        >
          {!opts.some((o) => equal(o.ref, a)) && (
            <option value="">引用已失效，请重新选择</option>
          )}
          {opts.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <div className="placement-pick">
          <button
            onClick={() => {
              setPicking(which);
              onMode("edge");
            }}
          >
            拾取边
          </button>
          <button
            onClick={() => {
              setPicking(which);
              onMode("point");
            }}
          >
            拾取点
          </button>
          <button
            onClick={() => {
              setPicking(which);
              onMode("face");
            }}
          >
            拾取面
          </button>
        </div>
      </div>
    );
  };
  const apply = () => {
    if (!editing) return;
    try {
      const c = structuredClone(editing);
      if (c.target.sheetId === c.reference.sheetId)
        throw Error("请选择两个不同的独立图形");
      if (c.mode === "normal" || (c.mode === "center" && c.alsoGap)) {
        const g = constraintGeometry(project, c),
          d =
            (g.target.point[0] - g.reference.point[0]) * g.normal[0] +
            (g.target.point[1] - g.reference.point[1]) * g.normal[1],
          sign =
            side === "positive" ? 1 : side === "negative" ? -1 : d < 0 ? -1 : 1;
        c.distance = Math.abs(c.distance) * sign;
      }
      anchorGeometry(project, c.target);
      anchorGeometry(project, c.reference);
      const change = (p: Project) => {
        p.placementConstraints ??= [];
        const i = p.placementConstraints.findIndex((v) => v.id === c.id);
        if (i < 0) p.placementConstraints.push(c);
        else p.placementConstraints[i] = c;
      };
      const preview = structuredClone(project);
      change(preview);
      applyPlacementConstraints(preview);
      const ok = onCommit(change);
      if (ok) {
        setEditing(null);
        setPicking(false);
        setError("");
      } else setError("未能锁定，详见界面提示；原模型保持不变");
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <DockPanel
      id="placement"
      title="距离与居中锁定"
      className="property-section placement-panel"
    >
      <div className="section-title">
        <h2>距离与居中锁定</h2>
        <span className="tag">仅平移</span>
      </div>
      <p className="field-note">
        距离按展开图毫米坐标计算。独立图形保持尺寸、形状和角度，只整体移动；可指定边距或沿边居中。
      </p>
      <fieldset disabled={blocked}>
        <button className="outline-btn full" onClick={create}>
          新建位置锁定
        </button>
        {(project.placementConstraints || []).map((c) => (
          <div className="placement-row" key={c.id}>
            <input
              type="checkbox"
              aria-label={"启用位置锁定 " + c.name}
              checked={c.enabled}
              onChange={(e) =>
                onCommit((p) => {
                  p.placementConstraints!.find((v) => v.id === c.id)!.enabled =
                    e.target.checked;
                })
              }
            />
            <button
              onClick={() => {
                setEditing(structuredClone(c));
                setSide(c.distance < 0 ? "negative" : "positive");
                setError("");
              }}
            >
              <b>{c.name}</b>
              <small>
                {c.mode === "center"
                  ? "沿边居中"
                  : c.mode === "coincident"
                    ? "中心对齐"
                    : Math.abs(c.distance).toFixed(3) + " mm"}{" "}
                · {c.enabled ? "已锁定" : "已暂停"}
              </small>
            </button>
            <button
              className="link-btn"
              onClick={() => {
                if (
                  onCommit((p) => {
                    p.placementConstraints = p.placementConstraints!.filter(
                      (v) => v.id !== c.id,
                    );
                  })
                )
                  if (editing?.id === c.id) setEditing(null);
              }}
            >
              解除
            </button>
          </div>
        ))}
        {editing && (
          <div className="placement-editor">
            <label>
              锁定名称
              <input
                aria-label="位置锁定名称"
                value={editing.name}
                maxLength={100}
                onChange={(e) =>
                  setEditing({ ...editing, name: e.target.value })
                }
              />
            </label>
            {anchorEditor("target")}
            {anchorEditor("reference")}
            <label>
              定位方式
              <select
                aria-label="定位方式"
                value={editing.mode}
                onChange={(e) =>
                  setEditing({
                    ...editing,
                    mode: e.target.value as PlacementConstraint["mode"],
                  })
                }
              >
                <option value="x">水平距离 X</option>
                <option value="y">垂直距离 Y</option>
                <option value="normal">到参考直边的垂直距离</option>
                <option value="center">沿参考直边居中</option>
                <option value="coincident">定位点／中心重合</option>
              </select>
            </label>
            {editing.mode === "center" && (
              <label className="inline-check">
                <input
                  aria-label="居中同时锁定边距"
                  type="checkbox"
                  checked={!!editing.alsoGap}
                  onChange={(e) =>
                    setEditing({ ...editing, alsoGap: e.target.checked })
                  }
                />
                同时锁定到参考边的距离
              </label>
            )}
            {editing.mode !== "coincident" &&
              (editing.mode !== "center" || editing.alsoGap) && (
                <label>
                  距离 · mm
                  <input
                    aria-label="锁定距离"
                    type="number"
                    step="0.1"
                    value={
                      editing.mode === "normal" || editing.mode === "center"
                        ? Math.abs(editing.distance)
                        : editing.distance
                    }
                    onChange={(e) => {
                      if (Number.isFinite(e.target.valueAsNumber))
                        setEditing({
                          ...editing,
                          distance: e.target.valueAsNumber,
                        });
                    }}
                  />
                </label>
              )}
            {(editing.mode === "normal" ||
              (editing.mode === "center" && editing.alsoGap)) && (
              <label>
                位置侧别
                <select
                  aria-label="位置侧别"
                  value={side}
                  onChange={(e) => setSide(e.target.value as typeof side)}
                >
                  <option value="current">保持目前所在一侧</option>
                  <option value="positive">参考边正侧</option>
                  <option value="negative">参考边负侧</option>
                </select>
              </label>
            )}
            {picking && (
              <p className="pick-notice">
                正在拾取{picking === "target" ? "目标" : "参考"}
                元素，点击任一视图中的边、点或面。
                <button className="link-btn" onClick={() => setPicking(false)}>
                  取消拾取
                </button>
              </p>
            )}
            <p className="field-note">
              “沿边居中”只移动沿边方向；勾选边距可同时确定另一方向。水平／垂直距离可填负值。边到边的垂直距离要求两边平行。
            </p>
            <button className="primary-btn full" onClick={apply}>
              应用并锁定位置
            </button>
            <button
              className="link-btn"
              onClick={() => {
                setEditing(null);
                setPicking(false);
              }}
            >
              取消
            </button>
          </div>
        )}
      </fieldset>
      {blocked && (
        <p className="field-note">请先应用或取消孔位编辑，再定位独立图形。</p>
      )}
      {error && (
        <p className="validation-error" role="alert">
          {error}
        </p>
      )}
    </DockPanel>
  );
});
