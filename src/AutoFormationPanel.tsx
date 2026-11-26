import { useMemo, useRef, useState, useEffect } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import type { Sheet } from "./model";
import { bounds } from "./model";
import {
  formationImage,
  formationBody,
  parseFormation,
  formationSignature,
  formationSheet,
  type FormationCandidate,
} from "./autoFormation";
import {
  formationOptions,
  defaultFormationTarget,
  defaultFormationSettings,
  candidateBasis,
  type FormationTarget,
  type FormationSettings,
  type FormationReport,
} from "./formationEngine";
import { formationTopology } from "./autoFormation";
import { area } from "./geometry";
import { polygonPath } from "./export";
import { serviceUrls } from "./aiServiceConfig";
import FormationPreview from "./FormationPreview";
const geometryKey = (s: Sheet) =>
  JSON.stringify([s.polygon, s.cuts, s.creases.map((c) => [c.id, c.a, c.b])]);
const statuses = {
  satisfied: "满足已定义约束",
  pending: "候选待确认",
  failed: "检查失败",
};
type Item = { candidate: FormationCandidate; report: FormationReport | null };
export default function AutoFormationPanel({
  sheets,
  selectedId,
  selectedFace,
  blocked,
  onApply,
}: {
  sheets: Sheet[];
  selectedId: string;
  selectedFace?: number | null;
  blocked: boolean;
  onApply: (s: Sheet, basis: string) => boolean;
}) {
  const [open, setOpen] = useState(false),
    [snapshot, setSnapshot] = useState<Sheet | null>(null),
    [target, setTarget] = useState<FormationTarget>(defaultFormationTarget()),
    [settings, setSettings] = useState<FormationSettings>(
      defaultFormationSettings,
    ),
    [items, setItems] = useState<Item[]>([]),
    [index, setIndex] = useState(0),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [progress, setProgress] = useState(1),
    [playing, setPlaying] = useState(false),
    [consent, setConsent] = useState(false),
    [acceptPending, setAcceptPending] = useState(false),
    [picker, setPicker] = useState<
      "base" | "edgeA" | "edgeB" | "faceA" | "faceB"
    >("base"),
    [edgeA, setEdgeA] = useState(""),
    [edgeB, setEdgeB] = useState(""),
    [faceA, setFaceA] = useState(""),
    [faceB, setFaceB] = useState("");
  const [aiEndpoint, setAiEndpoint] = useState(
      () => localStorage.getItem("boxvisual-ai-endpoint") || "",
    ),
    [aiModel, setAiModel] = useState(
      () => localStorage.getItem("boxvisual-ai-model") || "",
    ),
    [apiKey, setApiKey] = useState("");
  const worker = useRef<Worker | null>(null),
    revision = useRef(0);
  const item = items[index],
    candidate = item?.candidate,
    report = item?.report,
    basis = snapshot ? formationSignature(snapshot) : "";
  const options = useMemo(() => {
    if (!snapshot) return null;
    try {
      return formationOptions(snapshot);
    } catch {
      return null;
    }
  }, [snapshot]);
  const live = sheets.find((s) => s.id === snapshot?.id),
    stale = !!snapshot && (!live || formationSignature(live) !== basis),
    reportCurrent =
      !stale &&
      !!candidate &&
      !!report &&
      report.basis === basis &&
      report.candidateBasis === candidateBasis(candidate, target, settings);
  const pose = useMemo(() => {
    if (!snapshot || !candidate) return null;
    try {
      return formationSheet(snapshot, candidate, progress);
    } catch {
      return null;
    }
  }, [snapshot, candidate, progress]);
  const finalPose = useMemo(() => {
    if (!snapshot || !candidate) return null;
    try {
      return formationSheet(snapshot, candidate);
    } catch {
      return null;
    }
  }, [snapshot, candidate]);
  const stop = () => {
    revision.current++;
    worker.current?.terminate();
    worker.current = null;
    setBusy(false);
    setPlaying(false);
  };
  useEffect(
    () => () => {
      revision.current++;
      worker.current?.terminate();
    },
    [],
  );
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const start = performance.now(),
      duration = Math.max(5000, (candidate?.sequence.length || 1) * 600);
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / duration);
      setProgress(p);
      if (p < 1) frame = requestAnimationFrame(tick);
      else setPlaying(false);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, candidate]);
  const invalidate = () => {
    stop();
    setAcceptPending(false);
    setItems((old) => old.map((i) => ({ ...i, report: null })));
  };
  const changeTarget = (next: FormationTarget) => {
    invalidate();
    setTarget(next);
    if (next.base !== target.base)
      setItems((old) =>
        old.map((i) => ({
          ...i,
          candidate: { ...i.candidate, base: next.base },
          report: null,
        })),
      );
  };
  const choose = (s: Sheet) => {
    stop();
    const clone = structuredClone(s);
    setSnapshot(clone);
    setItems([]);
    setIndex(0);
    setMessage("");
    setConsent(false);
    setAcceptPending(false);
    setProgress(1);
    setPicker("base");
    try {
      const top = formationTopology(clone),
        largest = top.pieces
          .map((p) => Math.abs(area(p[0])))
          .indexOf(Math.max(...top.pieces.map((p) => Math.abs(area(p[0]))))),
        base =
          selectedFace !== null &&
          selectedFace !== undefined &&
          s.id === selectedId
            ? selectedFace
            : largest,
        stored = clone.formation;
      if (stored?.geometryKey === geometryKey(clone)) {
        setTarget(structuredClone(stored.target));
        setSettings(structuredClone(stored.settings));
      } else {
        setTarget(defaultFormationTarget("p" + (base + 1)));
        setSettings({ ...defaultFormationSettings });
      }
    } catch (e) {
      setTarget(defaultFormationTarget());
      setSettings({ ...defaultFormationSettings });
      setMessage(String(e));
    }
  };
  const run = (
    mode: "generate" | "check" | "solve" | "batch" | "repair",
    c?: FormationCandidate,
    batch?: FormationCandidate[],
  ) => {
    if (!snapshot) return;
    stop();
    const r = revision.current;
    setBusy(true);
    setMessage(
      mode === "generate"
        ? "正在本地推算并检查最多四个候选…"
        : "正在检查闭环、目标条件及折叠过程…",
    );
    setAcceptPending(false);
    setItems((old) => old.map((i) => ({ ...i, report: null })));
    const w = new Worker(new URL("./formation.worker.ts", import.meta.url), {
      type: "module",
    });
    worker.current = w;
    w.onmessage = (e) => {
      if (e.data.revision !== revision.current) return;
      setBusy(false);
      worker.current = null;
      w.terminate();
      if (e.data.error) {
        setMessage(e.data.error);
        return;
      }
      if (e.data.results) {
        setItems(e.data.results);
        setIndex(0);
      } else
        setItems((old) =>
          old.map((i, j) =>
            j === index
              ? { candidate: e.data.candidate, report: e.data.report }
              : i,
          ),
        );
      setProgress(1);
      setMessage("计算完成。报告只对应当前目标、角度和折叠顺序。");
    };
    w.onerror = () => {
      if (r !== revision.current) return;
      setBusy(false);
      setMessage("计算失败，可减少纸面数量或取消后重试");
      w.terminate();
    };
    w.postMessage({
      revision: r,
      mode,
      sheet: snapshot,
      target,
      settings,
      candidate: c,
      candidates: batch,
    });
  };
  const changeCandidate = (c: FormationCandidate) => {
    invalidate();
    setItems((old) =>
      old.map((i, j) => (j === index ? { candidate: c, report: null } : i)),
    );
    setProgress(1);
  };
  const ai = async () => {
    if (!snapshot || !consent) return;
    stop();
    const r = revision.current;
    setBusy(true);
    setMessage("正在请求 AI 建议，返回后仍须本地检查");
    try {
      if (!isTauri()) throw Error("AI 建议需要在桌面版配置服务后使用");
      const endpoint = aiEndpoint,
        model = aiModel;
      if (!endpoint || !model) throw Error("请先配置 AI 服务和模型");
      const body = formationBody(
        snapshot,
        await formationImage(snapshot),
        model,
      );
      const content = body.messages[1].content;
      if (Array.isArray(content))
        content.push({
          type: "text",
          text: JSON.stringify({
            target,
            settings,
            note: "固定面和目标锁角由用户指定，不能覆盖；仅给候选，不代表验证通过。",
          }),
        });
      const response = await invoke("ai_service", {
        request: {
          action: "analyze",
          endpoint: serviceUrls(endpoint).base,
          body,
        },
      });
      if (r !== revision.current) return;
      const parsed = parseFormation(response, snapshot);
      run(
        "batch",
        undefined,
        parsed.candidates.map((c) => ({ ...c, base: target.base })),
      );
    } catch (e) {
      if (r === revision.current) {
        setBusy(false);
        setMessage(String(e));
      }
    }
  };
  const close = () => {
    stop();
    setOpen(false);
  };
  const bb = snapshot
    ? bounds(snapshot.polygon)
    : { x: 0, y: 0, w: 100, h: 100 };
  const pad = Math.max(bb.w, bb.h) * 0.04;
  return (
    <>
      <button
        className="quiet-btn"
        disabled={blocked || !sheets.some((s) => s.creases.length)}
        onClick={() => {
          const s =
            sheets.find((s) => s.id === selectedId && s.creases.length) ||
            sheets.find((s) => s.creases.length);
          if (s) {
            choose(s);
            setOpen(true);
          }
        }}
      >
        自动成型
      </button>
      {open && snapshot && (
        <div className="ai-backdrop">
          <section
            className="ai-dialog formation-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="自动成型与几何检查"
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Escape") close();
            }}
          >
            <header>
              <h2>自动成型与几何检查</h2>
              <button onClick={close}>关闭预览</button>
            </header>
            <div className="formation-setup">
              <label>
                分析对象
                <select
                  aria-label="成型分析对象"
                  value={snapshot.id}
                  onChange={(e) => {
                    const s = sheets.find((s) => s.id === e.target.value);
                    if (s) choose(s);
                  }}
                >
                  {sheets
                    .filter((s) => s.creases.length)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                目标盒型
                <select
                  aria-label="成型目标盒型"
                  value={target.kind}
                  onChange={(e) =>
                    changeTarget({
                      ...target,
                      kind: e.target.value as FormationTarget["kind"],
                    })
                  }
                >
                  <option value="box">长方体闭合盒</option>
                  <option value="tray">敞口托盘</option>
                  <option value="other">其他 / 任意盒型候选</option>
                </select>
              </label>
              <label>
                固定面
                <select
                  aria-label="成型固定面"
                  value={target.base}
                  onChange={(e) =>
                    changeTarget({ ...target, base: e.target.value })
                  }
                >
                  {options?.faces.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </label>
              {["宽 X", "高 Y", "深 Z"].map((label, i) => (
                <label key={i}>
                  {label} mm（可留空）
                  <input
                    aria-label={"目标" + label}
                    type="number"
                    min="0.001"
                    value={target.dimensions[i] ?? ""}
                    onChange={(e) => {
                      const dims = [
                        ...target.dimensions,
                      ] as FormationTarget["dimensions"];
                      dims[i] =
                        e.target.value === "" ? null : Number(e.target.value);
                      changeTarget({ ...target, dimensions: dims });
                    }}
                  />
                </label>
              ))}
              <label>
                位置容差 mm
                <input
                  aria-label="成型位置容差"
                  type="number"
                  min="0.001"
                  max="10"
                  step="0.01"
                  value={settings.positionTolerance}
                  onChange={(e) => {
                    invalidate();
                    setSettings({
                      ...settings,
                      positionTolerance: Number(e.target.value),
                    });
                  }}
                />
              </label>
              <label>
                角度容差 °
                <input
                  aria-label="成型角度容差"
                  type="number"
                  min="0.001"
                  max="10"
                  step="0.01"
                  value={settings.angleTolerance}
                  onChange={(e) => {
                    invalidate();
                    setSettings({
                      ...settings,
                      angleTolerance: Number(e.target.value),
                    });
                  }}
                />
              </label>
            </div>
            <label className="check-row">
              <input
                type="checkbox"
                aria-label="零厚度允许共面贴合"
                checked={!!settings.allowCoplanarContact}
                onChange={(e) => {
                  invalidate();
                  setSettings({
                    ...settings,
                    allowCoplanarContact: e.target.checked,
                  });
                }}
              />
              零厚度：允许共面贴合（仍检查真正穿透）
            </label>
            <p>适用于粘口、插舌和盖板的贴合预览，不会增加厚度或改变刀模。</p>
            <details>
              <summary>配对边、允许接触面与自定义目标</summary>
              <p>
                在图中点选固定面。也可用下拉框或拾取按钮配对直边；允许接触仅豁免指定两面的共面接触，不豁免相互穿插。
              </p>
              <div className="formation-pairs">
                <select
                  aria-label="配对边 A"
                  value={edgeA}
                  onChange={(e) => setEdgeA(e.target.value)}
                >
                  <option value="">选择边 A</option>
                  {options?.edges.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </select>
                <button onClick={() => setPicker("edgeA")}>拾取边 A</button>
                <select
                  aria-label="配对边 B"
                  value={edgeB}
                  onChange={(e) => setEdgeB(e.target.value)}
                >
                  <option value="">选择边 B</option>
                  {options?.edges.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </select>
                <button onClick={() => setPicker("edgeB")}>拾取边 B</button>
                <button
                  disabled={!edgeA || !edgeB || edgeA === edgeB}
                  onClick={() =>
                    changeTarget({
                      ...target,
                      edgePairs: [...target.edgePairs, { a: edgeA, b: edgeB }],
                    })
                  }
                >
                  添加闭合边配对
                </button>
                {target.edgePairs.map((p, i) => (
                  <button
                    key={i}
                    onClick={() =>
                      changeTarget({
                        ...target,
                        edgePairs: target.edgePairs.filter((_, j) => j !== i),
                      })
                    }
                  >
                    {p.a} ↔ {p.b} ×
                  </button>
                ))}
                <select
                  aria-label="接触面 A"
                  value={faceA}
                  onChange={(e) => setFaceA(e.target.value)}
                >
                  <option value="">接触面 A</option>
                  {options?.faces.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
                <button onClick={() => setPicker("faceA")}>拾取面 A</button>
                <select
                  aria-label="接触面 B"
                  value={faceB}
                  onChange={(e) => setFaceB(e.target.value)}
                >
                  <option value="">接触面 B</option>
                  {options?.faces.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
                <button onClick={() => setPicker("faceB")}>拾取面 B</button>
                <button
                  disabled={!faceA || !faceB || faceA === faceB}
                  onClick={() =>
                    changeTarget({
                      ...target,
                      contacts: [...target.contacts, { a: faceA, b: faceB }],
                    })
                  }
                >
                  添加允许接触面
                </button>
                {target.contacts.map((p, i) => (
                  <button
                    key={i}
                    onClick={() =>
                      changeTarget({
                        ...target,
                        contacts: target.contacts.filter((_, j) => j !== i),
                      })
                    }
                  >
                    {p.a} 接触 {p.b} ×
                  </button>
                ))}
                {target.kind === "other" && (
                  <label>
                    <input
                      type="checkbox"
                      checked={!!target.complete}
                      onChange={(e) =>
                        changeTarget({ ...target, complete: e.target.checked })
                      }
                    />
                    我已完整定义此候选的目标条件；否则保持“候选待确认”
                  </label>
                )}
              </div>
            </details>
            {options && (
              <details open>
                <summary>
                  纸面 / 边拾取图 · 当前：
                  {picker === "base" ? "固定面" : picker}
                </summary>
                <svg
                  className="formation-picker"
                  aria-label="成型固定面与配对边拾取图"
                  viewBox={`${bb.x - pad} ${bb.y - pad} ${bb.w + 2 * pad} ${bb.h + 2 * pad}`}
                >
                  {formationTopology(snapshot).pieces.map((p, i) => (
                    <g
                      key={i}
                      onClick={() => {
                        const id = "p" + (i + 1);
                        if (picker === "faceA") setFaceA(id);
                        else if (picker === "faceB") setFaceB(id);
                        else changeTarget({ ...target, base: id });
                      }}
                    >
                      <path
                        d={polygonPath(p)}
                        fill={
                          target.base === "p" + (i + 1) ? "#ade4d9" : "#f7f2e7"
                        }
                        fillRule="evenodd"
                        stroke="#6a7889"
                        strokeWidth="0.3"
                      />
                      <text
                        x={options.faces[i].point[0]}
                        y={options.faces[i].point[1]}
                        fontSize={Math.max(bb.w, bb.h) / 40}
                        textAnchor="middle"
                      >
                        p{i + 1}
                      </text>
                    </g>
                  ))}
                  {options.edges.map((e) => (
                    <line
                      key={e.id}
                      x1={e.a[0]}
                      y1={e.a[1]}
                      x2={e.b[0]}
                      y2={e.b[1]}
                      stroke={
                        e.id === edgeA || e.id === edgeB
                          ? "#e47e15"
                          : "transparent"
                      }
                      strokeWidth={Math.max(bb.w, bb.h) / 120}
                      onClick={(event) => {
                        if (picker === "edgeA" || picker === "edgeB") {
                          event.stopPropagation();
                          picker === "edgeA" ? setEdgeA(e.id) : setEdgeB(e.id);
                        }
                      }}
                    >
                      <title>{e.name}</title>
                    </line>
                  ))}
                </svg>
              </details>
            )}
            <div className="formation-actions">
              <button
                className="formation-primary"
                disabled={busy || !options || stale}
                onClick={() => run("generate")}
              >
                本地生成成型候选
              </button>
              {busy && (
                <button
                  onClick={() => {
                    stop();
                    setMessage("已取消计算，工程未改变");
                  }}
                >
                  取消计算
                </button>
              )}
            </div>
            <p role="status">{message}</p>
            {stale && (
              <p role="alert">
                工程在分析后已改变，请重新选择对象后再分析；当前候选不能应用。
              </p>
            )}
            <details>
              <summary>可选 AI 建议</summary>
              <div className="formation-setup">
                <label>
                  接口地址
                  <input
                    aria-label="成型 AI 接口地址"
                    value={aiEndpoint}
                    onChange={(e) => {
                      stop();
                      setConsent(false);
                      setAiEndpoint(e.target.value);
                    }}
                  />
                </label>
                <label>
                  模型
                  <input
                    aria-label="成型 AI 模型"
                    value={aiModel}
                    onChange={(e) => {
                      stop();
                      setConsent(false);
                      setAiModel(e.target.value);
                    }}
                  />
                </label>
                <label>
                  密钥（本机加密保存）
                  <input
                    aria-label="成型 AI 密钥"
                    type="password"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                  />
                </label>
                <button
                  disabled={busy || !aiEndpoint || !aiModel}
                  onClick={() =>
                    void (async () => {
                      try {
                        const endpoint = serviceUrls(aiEndpoint).base;
                        if (apiKey) {
                          if (!isTauri()) throw Error("密钥保存需要桌面版");
                          await invoke("ai_service", {
                            request: { action: "save", endpoint, key: apiKey },
                          });
                          setApiKey("");
                        }
                        localStorage.setItem("boxvisual-ai-endpoint", endpoint);
                        localStorage.setItem("boxvisual-ai-model", aiModel);
                        setAiEndpoint(endpoint);
                        setMessage("AI 设置已保存，默认仍不联网。");
                      } catch (e) {
                        setMessage(String(e));
                      }
                    })()
                  }
                >
                  保存 AI 设置
                </button>
              </div>
              <p>
                默认不联网。AI 只提供角度和顺序建议，返回后经过同一本地检查。
              </p>
              <label>
                <input
                  type="checkbox"
                  checked={consent}
                  disabled={busy}
                  onChange={(e) => setConsent(e.target.checked)}
                />
                允许向已配置服务发送当前刀模的面、折线和切口信息，可能计费
              </label>
              <button
                disabled={busy || !consent || !options || !!apiKey}
                onClick={() => void ai()}
              >
                请求 AI 成型建议并检查
              </button>
            </details>
            {candidate && (
              <>
                <div className="formation-tabs">
                  {items.map((i, j) => (
                    <button
                      key={j}
                      className={j === index ? "active" : ""}
                      onClick={() => {
                        stop();
                        setIndex(j);
                        setProgress(1);
                        setAcceptPending(false);
                      }}
                    >
                      {i.candidate.name} ·{" "}
                      {i.report ? statuses[i.report.status] : "待检查"}
                    </button>
                  ))}
                </div>
                <div className="formation-grid">
                  <div>
                    {pose && finalPose && (
                      <FormationPreview sheet={pose} finalSheet={finalPose} />
                    )}
                    <label>
                      成型进度
                      <input
                        aria-label="成型预览进度"
                        type="range"
                        min="0"
                        max="100"
                        value={progress * 100}
                        onChange={(e) => {
                          setPlaying(false);
                          setProgress(+e.target.value / 100);
                        }}
                      />
                      {Math.round(progress * 100)}%
                    </label>
                    <button
                      onClick={() => {
                        setProgress(0);
                        setPlaying(true);
                      }}
                    >
                      播放折叠顺序
                    </button>
                    <p>
                      刚性纸面几何检查；不模拟真实材料、纸厚、粘接固化或插口锁合。
                    </p>
                  </div>
                  <div className="formation-details">
                    <h3>{candidate.name}</h3>
                    <p>{candidate.summary}</p>
                    <p>修改角度或顺序后必须重新检查。锁定值会用于重新求解。</p>
                    {candidate.sequence.map((id, order) => {
                      const h = candidate.hinges.find((h) => h.id === id)!,
                        source = snapshot.creases[+id.slice(1) - 1],
                        locked =
                          !!snapshot.folding?.lockedCreases.includes(
                            source.id,
                          ) || target.angles[id] !== undefined;
                      return (
                        <div className="formation-angle-row" key={id}>
                          <label>
                            {order + 1}. {id}
                            <input
                              aria-label={"成型折角 " + id}
                              type="number"
                              min="-180"
                              max="180"
                              value={h.angle}
                              disabled={locked}
                              onChange={(e) => {
                                const angle = +e.target.value;
                                if (
                                  Number.isFinite(angle) &&
                                  Math.abs(angle) <= 180
                                )
                                  changeCandidate({
                                    ...candidate,
                                    hinges: candidate.hinges.map((v) =>
                                      v.id === id ? { ...v, angle } : v,
                                    ),
                                  });
                              }}
                            />
                            °
                          </label>
                          <label>
                            <input
                              aria-label={"锁角 " + id}
                              type="checkbox"
                              checked={locked}
                              disabled={snapshot.folding?.lockedCreases.includes(
                                source.id,
                              )}
                              onChange={(e) => {
                                const angles = { ...target.angles };
                                if (e.target.checked) angles[id] = h.angle;
                                else delete angles[id];
                                changeTarget({ ...target, angles });
                              }}
                            />
                            锁角
                          </label>
                          <button
                            disabled={order === 0}
                            onClick={() => {
                              const seq = [...candidate.sequence];
                              [seq[order - 1], seq[order]] = [
                                seq[order],
                                seq[order - 1],
                              ];
                              changeCandidate({ ...candidate, sequence: seq });
                            }}
                          >
                            上移
                          </button>
                          <button
                            disabled={order === candidate.sequence.length - 1}
                            onClick={() => {
                              const seq = [...candidate.sequence];
                              [seq[order + 1], seq[order]] = [
                                seq[order],
                                seq[order + 1],
                              ];
                              changeCandidate({ ...candidate, sequence: seq });
                            }}
                          >
                            下移
                          </button>
                          <small>{h.reason}</small>
                        </div>
                      );
                    })}
                    <button
                      disabled={busy || stale}
                      onClick={() => run("solve", candidate)}
                    >
                      按锁角重新求解并检查
                    </button>
                    <button
                      disabled={busy || stale}
                      onClick={() => run("repair", candidate)}
                    >
                      自动修复当前候选
                    </button>
                    <button
                      disabled={busy || stale}
                      onClick={() => run("check", candidate)}
                    >
                      检查当前候选
                    </button>
                    {reportCurrent && report && (
                      <div className={"formation-report " + report.status}>
                        <h3>{statuses[report.status]}</h3>
                        <p>
                          最大位置残差 {report.maxPosition.toFixed(4)} mm ·
                          最大角度残差 {report.maxAngle.toFixed(4)}°
                        </p>
                        <p>
                          {report.worstConnection} ·{" "}
                          {report.dimensions
                            .map((n) => n.toFixed(2))
                            .join(" × ")}{" "}
                          mm
                        </p>
                        <p>
                          过程：
                          {report.process.status === "passed"
                            ? "通过"
                            : report.process.status === "unknown"
                              ? "无法确认"
                              : report.process.status === "not_checked"
                                ? "未执行（终态未通过）"
                                : "失败"}{" "}
                          · {report.process.evaluations} 次计算 ·{" "}
                          {report.process.certified} 个区间已证明 ·{" "}
                          {report.process.unresolved} 个区间未确认
                        </p>
                        {report.messages.map((m, i) => (
                          <p key={i}>{m}</p>
                        ))}
                        {report.collisions.slice(0, 30).map((c, i) => (
                          <button
                            key={i}
                            onClick={() => {
                              setPlaying(false);
                              setProgress(c.progress);
                            }}
                          >
                            定位 {c.a} / {c.b} · {(c.progress * 100).toFixed(1)}
                            %
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
                <footer>
                  <div>
                    {reportCurrent && report?.status === "pending" && (
                      <label>
                        <input
                          type="checkbox"
                          checked={acceptPending}
                          onChange={(e) => setAcceptPending(e.target.checked)}
                        />
                        接受尚未完整验证的候选，应用后继续手动修正
                      </label>
                    )}
                    <span>
                      “满足已定义约束”不代表盒型唯一正确或生产验收通过。
                    </span>
                  </div>
                  <button
                    disabled={
                      busy ||
                      stale ||
                      !reportCurrent ||
                      report?.status === "failed" ||
                      (report?.status === "pending" && !acceptPending)
                    }
                    onClick={() => {
                      if (!snapshot || !candidate || !report || !reportCurrent)
                        return;
                      const out = formationSheet(snapshot, candidate);
                      out.folding = {
                        lockedCreases: [
                          ...new Set([
                            ...(snapshot.folding?.lockedCreases || []),
                            ...Object.keys(target.angles).map(
                              (id) => snapshot.creases[+id.slice(1) - 1].id,
                            ),
                          ]),
                        ],
                      };
                      out.formation = {
                        geometryKey: geometryKey(out),
                        target: structuredClone(target),
                        settings: { ...settings },
                        report: { ...report, basis: formationSignature(out) },
                        candidate: structuredClone(candidate),
                      };
                      if (onApply(out, basis)) close();
                      else setMessage("工程已变化或约束冲突，未应用。");
                    }}
                  >
                    应用最终姿态到工程
                  </button>
                </footer>
              </>
            )}
          </section>
        </div>
      )}
    </>
  );
}
