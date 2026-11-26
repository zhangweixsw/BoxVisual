import DockPanel from "./DockPanel";
import { useState, useEffect } from "react";
import type { HoleBatchFeature, HolePattern, HoleItem } from "./cadTypes";
import type { Sheet, Project, V2 } from "./model";
import { uid, bounds } from "./model";
import {
  resolveBatch,
  batchErrors,
  resizePattern,
  detachHoles,
  actualGaps,
} from "./holeBatch";
import { faceById } from "./cad";
import { resizeHoleProfile } from "./holeSketch";

export interface HoleOverlay {
  nodes?: { point: V2; in?: V2; out?: V2 }[];
  id: string;
  shape: Sheet;
  center: V2;
  number: number;
  selected: boolean;
  enabled: boolean;
  error?: string;
}
export default function HoleBatchPanel({
  batch,
  base,
  project,
  selected,
  onSelect,
  onChange,
  onApply,
  onCancel,
  onTool,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  busy,
  error,
  onParameter,
}: {
  batch: HoleBatchFeature;
  base: Sheet;
  project: Project;
  selected: string[];
  onSelect: (ids: string[]) => void;
  onChange: (b: HoleBatchFeature) => void;
  onApply: () => void;
  onCancel: () => void;
  onTool: (tool: any) => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  busy: boolean;
  error: string;
  onParameter: (
    holeId: string,
    property: "width" | "height" | "radius",
  ) => void;
}) {
  const [layout, setLayout] = useState({
      kind: "horizontal" as HolePattern["kind"],
      count: 3,
      rows: 2,
      columns: 3,
      spacing: "gap" as "gap" | "center",
      gapX: 5,
      gapY: 5,
    }),
    [alignTarget, setAlignTarget] = useState("selection"),
    [message, setMessage] = useState("");
  const holes = resolveBatch(base, batch, true),
    errors = batchErrors(base, batch),
    active = holes.find((h) => h.item.id === selected[0]),
    pattern = batch.patterns.find((p) =>
      p.members.some((id) => selected.includes(id)),
    );
  useEffect(() => {
    if (pattern) setLayout({ ...pattern });
  }, [pattern?.id]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input,textarea,select")) return;
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        e.stopPropagation();
        remove();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") {
        e.preventDefault();
        e.stopPropagation();
        duplicate();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
        e.preventDefault();
        e.stopPropagation();
        onSelect(batch.holes.map((h) => h.id));
      }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [batch, selected]);
  const updateLayout = (next: typeof layout) => {
    setLayout(next);
    if (pattern) {
      try {
        onChange(resizePattern(batch, { ...pattern, ...next }, project));
        setMessage("");
      } catch (e) {
        setMessage(String(e));
      }
    }
  };
  const change = (fn: (b: HoleBatchFeature) => void) => {
    try {
      const b = structuredClone(batch);
      fn(b);
      onChange(b);
      setMessage("");
    } catch (e) {
      setMessage(String(e));
    }
  };
  const mutate = (fn: (h: HoleItem) => void) =>
    change((b) => {
      for (const id of selected) {
        const h = b.holes.find((h) => h.id === id)!;
        if (!h) continue;
        const r = holes.find((h) => h.item.id === id)!;
        h.profile = structuredClone(r.profile);
        h.rotation = r.rotation;
        fn(h);
        for (const p of project.parameters || []) {
          const bind = p.binding;
          if (
            bind?.featureId === b.id &&
            (bind.holeId || b.holes[0]?.id) === h.id &&
            bind.property &&
            Math.abs(h.profile[bind.property] - r.profile[bind.property]) >
              0.00001
          )
            throw Error(
              "孔尺寸由参数 " + p.name + " 控制，请修改表达式或解除绑定",
            );
        }
        if (b.patterns.some((p) => p.sourceId !== id && p.members.includes(id)))
          h.independent = true;
      }
    });
  const position = (id: string, c: V2, b: HoleBatchFeature) => {
    const h = b.holes.find((h) => h.id === id)!,
      r = holes.find((h) => h.item.id === id)!,
      p = b.patterns.find((p) => p.members.includes(id));
    if (p && p.sourceId !== id) {
      const box = bounds(faceById(base, b.faceId).polygon),
        source = b.holes.find((h) => h.id === p.sourceId)!,
        oldSource = batch.holes.find((h) => h.id === p.sourceId)!;
      h.offset = [
        (h.offset?.[0] || 0) +
          c[0] -
          r.center[0] -
          (source.uv[0] - oldSource.uv[0]) * box.w,
        (h.offset?.[1] || 0) +
          c[1] -
          r.center[1] -
          (source.uv[1] - oldSource.uv[1]) * box.h,
      ];
    } else {
      const box = bounds(faceById(base, b.faceId).polygon);
      h.uv = [(c[0] - box.x) / box.w, (c[1] - box.y) / box.h];
    }
  };
  const field = (
    label: string,
    value: number,
    fn: (n: number) => void,
    min?: number,
  ) => (
    <label className="hole-field">
      {label}
      <input
        aria-label={label}
        type="number"
        step="0.1"
        min={min}
        value={Number(value.toFixed(4))}
        disabled={busy}
        onChange={(e) => {
          if (e.target.value !== "" && Number.isFinite(e.target.valueAsNumber))
            fn(e.target.valueAsNumber);
        }}
      />
    </label>
  );
  const remove = () => {
    try {
      const ids = selected;
      const used = project.parameters?.filter((p) =>
        ids.some(
          (id) =>
            p.binding?.holeId === id ||
            p.binding?.featureId === id ||
            p.binding?.edgeId?.startsWith(id + ":"),
        ),
      );
      if (used?.length)
        throw Error(
          "孔被参数 " +
            used.map((p) => p.name).join("、") +
            " 引用，请先解除引用",
        );
      const b = detachHoles(base, batch, ids);
      b.holes = b.holes.filter((h) => !ids.includes(h.id));
      onChange(b);
      onSelect([]);
    } catch (e) {
      setMessage(String(e));
    }
  };
  const duplicate = () => {
    let ids: string[] = [];
    change((b) => {
      for (const r of holes.filter((h) => selected.includes(h.item.id))) {
        const box = bounds(faceById(base, b.faceId).polygon),
          h = {
            ...structuredClone(r.item),
            id: uid(),
            profile: structuredClone(r.profile),
            rotation: r.rotation,
            uv: [
              (r.center[0] + 5 - box.x) / box.w,
              (r.center[1] + 5 - box.y) / box.h,
            ] as V2,
          };
        delete h.offset;
        delete h.independent;
        b.holes.push(h);
        ids.push(h.id);
      }
    });
    onSelect(ids);
  };
  const align = (kind: string) =>
    change((b) => {
      const chosen = holes.filter((h) => selected.includes(h.item.id));
      if (!chosen.length) return;
      const boxes = chosen.map((h) => bounds(h.shape.polygon)),
        target =
          alignTarget === "face"
            ? bounds(faceById(base, b.faceId).polygon)
            : bounds(chosen.flatMap((h) => h.shape.polygon));
      for (let i = 0; i < chosen.length; i++) {
        const r = chosen[i],
          bb = boxes[i],
          c = [...r.center] as V2;
        if (kind === "left") c[0] += target.x - bb.x;
        if (kind === "right") c[0] += target.x + target.w - bb.x - bb.w;
        if (kind === "top") c[1] += target.y - bb.y;
        if (kind === "bottom") c[1] += target.y + target.h - bb.y - bb.h;
        if (kind === "cx") c[0] += target.x + target.w / 2 - bb.x - bb.w / 2;
        if (kind === "cy") c[1] += target.y + target.h / 2 - bb.y - bb.h / 2;
        position(r.item.id, c, b);
      }
    });
  return (
    <DockPanel
      id="HoleBatchPanel-1"
      title="孔位编辑"
      className="property-section hole-batch-panel"
    >
      <fieldset disabled={busy}>
        <div className="section-title">
          <h2>孔位编辑 · {batch.holes.length} 个孔</h2>
          <button className="link-btn" disabled={busy} onClick={onCancel}>
            取消编辑
          </button>
        </div>
        <p className="field-note">
          连续绘图加入列表，尚未切除材料。选择孔位后可拖动；Shift
          多选，空白处拖框。
          图形可超出纸张外边缘，只扣除与纸面重叠的部分。
        </p>
        <div className="hole-actions">
          <button onClick={() => onTool("select")}>选择孔位</button>
          <button disabled={!canUndo || busy} onClick={onUndo}>
            草图撤销
          </button>
          <button disabled={!canRedo || busy} onClick={onRedo}>
            草图重做
          </button>
        </div>
        <div className="hole-list">
          {holes.map((h) => (
            <button
              key={h.item.id}
              data-hole-id={h.item.id}
              className={
                (selected.includes(h.item.id) ? "active " : "") +
                (errors[h.item.id] ? "invalid" : "")
              }
              onClick={(e) =>
                onSelect(
                  e.shiftKey
                    ? selected.includes(h.item.id)
                      ? selected.filter((id) => id !== h.item.id)
                      : [...selected, h.item.id]
                    : [h.item.id],
                )
              }
            >
              <strong>孔 {h.number}</strong>
              <span>
                {
                  {
                    circle: "圆形",
                    ellipse: "椭圆",
                    rectangle: "矩形",
                    rounded: "圆角矩形",
                    pen: "钢笔",
                  }[h.profile.kind]
                }{" "}
                · {h.profile.width.toFixed(1)} mm
              </span>
              <small>
                {!h.item.enabled
                  ? "已停用"
                  : h.item.independent
                    ? "独立调整"
                    : batch.patterns.some((p) => p.members.includes(h.item.id))
                      ? "排列成员"
                      : "独立孔"}
                {errors[h.item.id] ? " · " + errors[h.item.id] : ""}
              </small>
            </button>
          ))}
        </div>
        <div className="hole-actions">
          <button onClick={() => onSelect(batch.holes.map((h) => h.id))}>
            全选
          </button>
          <button disabled={!selected.length || busy} onClick={duplicate}>
            复制孔
          </button>
          <button disabled={!selected.length || busy} onClick={remove}>
            删除孔
          </button>
        </div>
        {active && (
          <DockPanel
            id="HoleBatchPanel-2"
            title="孔尺寸与位置"
            className="hole-settings"
          >
            <h3>
              孔 {active.number}
              {selected.length > 1 ? " · 多选 " + selected.length + " 个" : ""}
            </h3>
            <label className="hole-check">
              <input
                type="checkbox"
                aria-label="启用选中孔"
                checked={active.item.enabled}
                onChange={(e) =>
                  change((b) =>
                    b.holes
                      .filter((h) => selected.includes(h.id))
                      .forEach((h) => (h.enabled = e.target.checked)),
                  )
                }
              />
              启用选中孔
            </label>
            <label>
              孔形状
              <select
                aria-label="孔形状"
                value={active.profile.kind}
                onChange={(e) =>
                  mutate((h) => {
                    const kind = e.target.value as HoleItem["profile"]["kind"];
                    h.profile.kind = kind;
                    if (kind === "rounded")
                      h.profile.radius = Math.min(
                        h.profile.radius,
                        h.profile.width / 2,
                        h.profile.height / 2,
                      );
                    if (kind === "circle") h.profile.height = h.profile.width;
                    if (kind === "pen" && !h.profile.nodes) {
                      const w = h.profile.width / 2,
                        v = h.profile.height / 2;
                      h.profile.nodes = [
                        { point: [-w, -v] },
                        { point: [w, -v] },
                        { point: [w, v] },
                        { point: [-w, v] },
                      ];
                    }
                  })
                }
              >
                {Object.entries({
                  circle: "圆形",
                  ellipse: "椭圆",
                  rectangle: "矩形",
                  rounded: "圆角矩形",
                  pen: "钢笔",
                }).map(([v, n]) => (
                  <option key={v} value={v}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <div className="row-inputs">
              {field(
                active.profile.kind === "circle" ? "孔直径" : "孔宽",
                active.profile.width,
                (n) =>
                  mutate(
                    (h) =>
                      (h.profile = resizeHoleProfile(
                        h.profile,
                        "width",
                        Math.max(0.1, n),
                      )),
                  ),
                0.1,
              )}
              {active.profile.kind !== "circle" &&
                field(
                  "孔高",
                  active.profile.height,
                  (n) =>
                    mutate(
                      (h) =>
                        (h.profile = resizeHoleProfile(
                          h.profile,
                          "height",
                          Math.max(0.1, n),
                        )),
                    ),
                  0.1,
                )}
            </div>
            <div className="hole-actions">
              <button onClick={() => onParameter(active.item.id, "width")}>
                宽度 / 直径公式 ƒ
              </button>
              {active.profile.kind !== "circle" && (
                <button onClick={() => onParameter(active.item.id, "height")}>
                  高度公式 ƒ
                </button>
              )}
            </div>
            {active.profile.kind === "rounded" &&
              field(
                "孔圆角半径",
                active.profile.radius,
                (n) => mutate((h) => (h.profile.radius = Math.max(0, n))),
                0,
              )}
            <div className="row-inputs">
              {field("孔中心 X", active.center[0], (n) =>
                change((b) => {
                  for (const r of holes.filter((h) =>
                    selected.includes(h.item.id),
                  ))
                    position(
                      r.item.id,
                      [r.center[0] + n - active.center[0], r.center[1]],
                      b,
                    );
                }),
              )}
              {field("孔中心 Z", active.center[1], (n) =>
                change((b) => {
                  for (const r of holes.filter((h) =>
                    selected.includes(h.item.id),
                  ))
                    position(
                      r.item.id,
                      [r.center[0], r.center[1] + n - active.center[1]],
                      b,
                    );
                }),
              )}
            </div>
            {field("孔旋转角度", active.rotation, (n) =>
              mutate((h) => (h.rotation = n)),
            )}
            {active.profile.kind === "pen" && (
              <details>
                <summary>钢笔节点与控制柄</summary>
                <p className="field-note">
                  坐标相对孔中心；在两视图拖动节点和控制柄也可编辑。
                </p>
                {active.profile.nodes?.map((node, i) => (
                  <div key={i} className="pen-node">
                    <b>节点 {i + 1}</b>
                    {(["point", "in", "out"] as const).map((side) => (
                      <div key={side}>
                        <span>
                          {side === "point"
                            ? "锚点"
                            : side === "in"
                              ? "入控制柄"
                              : "出控制柄"}
                        </span>
                        {([0, 1] as const).map((axis) =>
                          field(
                            `节点${i + 1}${side}${axis ? "Z" : "X"}`,
                            (node[side] || node.point)[axis],
                            (n) =>
                              mutate((h) => {
                                const nd = h.profile.nodes![i];
                                nd[side] = [...(nd[side] || nd.point)] as V2;
                                nd[side]![axis] = n;
                              }),
                          ),
                        )}
                      </div>
                    ))}
                    <button
                      onClick={() =>
                        mutate((h) => {
                          if (h.profile.nodes!.length <= 3)
                            throw Error("闭合孔至少 3 个节点");
                          h.profile.nodes!.splice(i, 1);
                        })
                      }
                    >
                      删除节点
                    </button>
                    <button
                      onClick={() =>
                        mutate((h) => {
                          const a = h.profile.nodes![i].point,
                            z =
                              h.profile.nodes![
                                (i + 1) % h.profile.nodes!.length
                              ].point;
                          h.profile.nodes!.splice(i + 1, 0, {
                            point: [(a[0] + z[0]) / 2, (a[1] + z[1]) / 2],
                          });
                        })
                      }
                    >
                      后方插入节点
                    </button>
                  </div>
                ))}
              </details>
            )}
          </DockPanel>
        )}
        <DockPanel id="hole-layout" title="排列与对齐">
          <details open>
            <summary>排列与对齐</summary>
            <label>
              排列类型
              <select
                aria-label="排列类型"
                value={layout.kind}
                onChange={(e) =>
                  updateLayout({
                    ...layout,
                    kind: e.target.value as HolePattern["kind"],
                  })
                }
              >
                <option value="horizontal">水平排列</option>
                <option value="vertical">垂直排列</option>
                <option value="grid">矩形网格</option>
              </select>
            </label>
            <div className="row-inputs">
              {layout.kind === "grid" ? (
                <>
                  {field(
                    "排列行数",
                    layout.rows,
                    (n) =>
                      updateLayout({
                        ...layout,
                        rows: Math.max(1, Math.round(n)),
                      }),
                    1,
                  )}
                  {field(
                    "排列列数",
                    layout.columns,
                    (n) =>
                      updateLayout({
                        ...layout,
                        columns: Math.max(1, Math.round(n)),
                      }),
                    1,
                  )}
                </>
              ) : (
                field(
                  "排列数量",
                  layout.count,
                  (n) =>
                    updateLayout({
                      ...layout,
                      count: Math.max(1, Math.round(n)),
                    }),
                  1,
                )
              )}
            </div>
            <label>
              间距方式
              <select
                aria-label="间距方式"
                value={layout.spacing}
                onChange={(e) =>
                  updateLayout({
                    ...layout,
                    spacing: e.target.value as "gap" | "center",
                  })
                }
              >
                <option value="gap">孔边净距</option>
                <option value="center">中心距</option>
              </select>
            </label>
            <div className="row-inputs">
              {field(
                "水平间距",
                layout.gapX,
                (n) => updateLayout({ ...layout, gapX: n }),
                0.001,
              )}
              {field(
                "垂直间距",
                layout.gapY,
                (n) => updateLayout({ ...layout, gapY: n }),
                0.001,
              )}
            </div>
            <div className="hole-actions">
              <button
                disabled={!active || busy}
                onClick={() => {
                  try {
                    const p: HolePattern = {
                      ...layout,
                      id: uid(),
                      sourceId: active!.item.id,
                      members: [],
                    };
                    if (pattern)
                      throw Error(
                        "选中孔属于已有排列，请编辑该排列或先转为独立孔",
                      );
                    onChange(resizePattern(batch, p, project));
                    setMessage("");
                  } catch (e) {
                    setMessage(String(e));
                  }
                }}
              >
                创建排列
              </button>
              {pattern && (
                <>
                  <button onClick={() => setLayout({ ...pattern })}>
                    读取当前排列
                  </button>
                  <button
                    onClick={() => {
                      try {
                        onChange(
                          resizePattern(
                            batch,
                            { ...pattern, ...layout },
                            project,
                          ),
                        );
                        setMessage("");
                      } catch (e) {
                        setMessage(String(e));
                      }
                    }}
                  >
                    更新排列
                  </button>
                </>
              )}
            </div>
            {pattern && (
              <>
                <p className="field-note">
                  {pattern.kind === "grid"
                    ? "网格保持行列，单孔例外可能改变局部净距。"
                    : "排列持续联动，首孔为基准。"}
                </p>
                <div className="hole-actions">
                  <button
                    onClick={() => onChange(detachHoles(base, batch, selected))}
                  >
                    转为独立孔
                  </button>
                  <button
                    onClick={() =>
                      change((b) => {
                        for (const h of b.holes.filter((h) =>
                          selected.includes(h.id),
                        )) {
                          delete h.independent;
                          h.offset = [0, 0];
                        }
                      })
                    }
                  >
                    恢复继承与位置
                  </button>
                </div>
                <div className="gap-list">
                  {actualGaps(holes, pattern)
                    .slice(0, 40)
                    .map((g, i) => (
                      <span
                        key={i}
                        className={
                          Math.abs(
                            g.gap -
                              (g.axis === 0 ? pattern.gapX : pattern.gapY),
                          ) > 0.001 && pattern.spacing === "gap"
                            ? "changed"
                            : ""
                        }
                      >
                        孔 {holes.find((h) => h.item.id === g.a)!.number} →{" "}
                        {holes.find((h) => h.item.id === g.b)!.number}{" "}
                        {g.axis ? "纵" : "横"}净距 {g.gap.toFixed(3)} mm
                      </span>
                    ))}
                </div>
              </>
            )}
            <label>
              对齐参照
              <select
                aria-label="对齐参照"
                value={alignTarget}
                onChange={(e) => setAlignTarget(e.target.value)}
              >
                <option value="selection">选中孔包围框</option>
                <option value="face">目标面包围框</option>
              </select>
            </label>
            <div className="hole-actions">
              {Object.entries({
                left: "左对齐",
                right: "右对齐",
                top: "上对齐",
                bottom: "下对齐",
                cx: "水平居中",
                cy: "垂直居中",
              }).map(([v, n]) => (
                <button
                  key={v}
                  disabled={!selected.length || busy}
                  onClick={() => align(v)}
                >
                  {n}
                </button>
              ))}
            </div>
          </details>
        </DockPanel>
        {(message || error) && (
          <p className="validation-error" role="alert">
            {message || error}
          </p>
        )}
        {Object.keys(errors).length > 0 && (
          <p className="validation-error">
            请修复标红孔后再应用；可以调整或停用问题孔。
          </p>
        )}
        <button
          className="primary-btn full"
          disabled={busy || !!Object.keys(errors).length}
          onClick={onApply}
        >
          {busy ? "正在重建孔组…" : "应用切孔"}
        </button>
        <button className="outline-btn full" disabled={busy} onClick={onCancel}>
          取消编辑，恢复原模型
        </button>
      </fieldset>
    </DockPanel>
  );
}
