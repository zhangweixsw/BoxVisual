import {
  serviceUrls,
  serviceModels,
  type ServiceModel,
} from "./aiServiceConfig";
import { useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import type { AiTask, AiResult, LineRole } from "./illustrator";
import {
  applySuggestions,
  parseReview,
  previewImage,
  reviewBody,
  type AiReview,
} from "./aiRecognition";
const cache = new Map<string, AiReview>();
export default function AiRecognition({
  task,
  result,
  roles,
  onApply,
  onLocate,
}: {
  task: AiTask;
  result: AiResult | null;
  roles: Record<string, LineRole>;
  onApply: (v: Record<string, LineRole>) => void;
  onLocate: (id: string) => void;
}) {
  const [endpoint, setEndpoint] = useState(
    () => localStorage.getItem("boxvisual-ai-endpoint") || "",
  );
  const [model, setModel] = useState(
    () => localStorage.getItem("boxvisual-ai-model") || "",
  );
  const [key, setKey] = useState(""),
    [consent, setConsent] = useState(false),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [review, setReview] = useState<AiReview | null>(null),
    [selected, setSelected] = useState(new Set<string>());
  const [models, setModels] = useState<ServiceModel[]>([]),
    [manual, setManual] = useState(false);
  const chosen = models.find((m) => m.id === model);
  const generation = useRef(0);
  const service = async (request: unknown) => {
    if (!isTauri()) throw Error("请在桌面 EXE 中配置和调用 AI 服务");
    return invoke("ai_service", { request });
  };
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setMessage("");
    try {
      await fn();
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy(false);
    }
  };
  const config = () => serviceUrls(endpoint).base;
  return (
    <details className="ai-assistant">
      <summary>AI 辅助标线与服务设置</summary>
      <p>
        填写服务根地址、/v1
        地址或完整聊天地址，程序自动补全请求路径。可使用已保存密钥检测模型，或输入新密钥后检测并加密保存。检测模型不发送刀模。
      </p>
      <label>
        接口地址
        <input
          aria-label="AI 接口地址"
          value={endpoint}
          disabled={busy}
          onChange={(e) => {
            setEndpoint(e.target.value);
            setConsent(false);
            setReview(null);
            setModels([]);
            setModel("");
            setManual(false);
          }}
          placeholder="https://api.deepseek.com"
        />
      </label>
      <button
        disabled={busy || !endpoint.trim()}
        onClick={() =>
          void run(async () => {
            const base = config();
            if (key) {
              await service({ action: "save", endpoint: base, key });
              setKey("");
            }
            const detected = serviceModels(
              await service({ action: "models", endpoint: base }),
            );
            const url = detected.baseUrl || base;
            setEndpoint(url);
            setModels(detected.models);
            setReview(null);
            setSelected(new Set());
            setManual(false);
            const next =
              detected.models.find(
                (m) => m.id === model && m.vision !== false,
              ) ||
              detected.models.find((m) => m.vision === true) ||
              detected.models.find((m) => m.vision !== false);
            setModel(next?.id || "");
            localStorage.setItem("boxvisual-ai-endpoint", url);
            localStorage.setItem("boxvisual-ai-model", next?.id || "");
            setMessage(
              "连接成功，检测到 " +
                detected.models.length +
                " 个模型。模型列表不等同于识别请求已验证。",
            );
          })
        }
      >
        检测可用模型
      </button>
      <label>
        模型选择
        <select
          aria-label="AI 可用模型"
          disabled={busy || !models.length}
          value={model}
          onChange={(e) => {
            setModel(e.target.value);
            localStorage.setItem("boxvisual-ai-model", e.target.value);
            setReview(null);
          }}
        >
          {!models.some((m) => m.id === model) && (
            <option value={model}>{model || "请先检测可用模型"}</option>
          )}
          {models.map((m) => (
            <option key={m.id} value={m.id} disabled={m.vision === false}>
              {m.name === m.id ? m.id : m.name + " · " + m.id} ·{" "}
              {m.vision === true
                ? "支持图片"
                : m.vision === false
                  ? "仅文本，不能用于图片识别"
                  : "图片能力待确认"}
            </option>
          ))}
        </select>
      </label>
      <label>
        <input
          type="checkbox"
          checked={manual}
          disabled={busy}
          onChange={(e) => setManual(e.target.checked)}
        />
        手动输入模型（服务不提供模型列表时使用）
      </label>
      {manual && (
        <label>
          模型名称
          <input
            aria-label="AI 模型名称"
            value={model}
            disabled={busy}
            onChange={(e) => {
              setModel(e.target.value);
              setReview(null);
            }}
          />
        </label>
      )}
      {chosen && (
        <p>
          {chosen.vision === true
            ? "服务声明此模型支持图片输入。"
            : chosen.vision === false
              ? "此模型仅支持文本，请选择其他模型。"
              : "服务未声明图片能力，识别时可能不支持图片输入。"}
        </p>
      )}
      <label>
        API Key
        <input
          aria-label="AI API Key"
          type="password"
          value={key}
          autoComplete="off"
          disabled={busy}
          onChange={(e) => setKey(e.target.value)}
        />
      </label>
      <button
        disabled={busy || !key}
        onClick={() =>
          void run(async () => {
            await service({ action: "save", endpoint: config(), key });
            localStorage.setItem("boxvisual-ai-endpoint", endpoint);
            localStorage.setItem("boxvisual-ai-model", model);
            setKey("");
            setMessage("密钥已用 Windows 当前用户加密保存；不会写入工程。");
          })
        }
      >
        保存密钥
      </button>
      <button
        disabled={busy}
        onClick={() =>
          void run(async () => {
            await service({ action: "delete", endpoint: config() });
            setKey("");
            setMessage("已清除本机保存的密钥。");
          })
        }
      >
        清除密钥
      </button>
      <label>
        <input
          type="checkbox"
          checked={consent}
          disabled={busy}
          onChange={(e) => setConsent(e.target.checked)}
        />
        允许本次向上述服务发送刀模预览、路径坐标和图层信息（不发送印刷图像、工程其他对象）。服务可能计费。
      </label>
      <button
        disabled={
          busy ||
          !consent ||
          !result ||
          !model.trim() ||
          chosen?.vision === false
        }
        onClick={() =>
          void run(async () => {
            const endpoint = config(),
              body = reviewBody(task, await previewImage(task), model),
              id = JSON.stringify([endpoint, model, task]);
            if (chosen?.vision === false)
              throw Error("此模型不支持图片输入，请选择支持图片的模型。");
            const gen = ++generation.current;
            let r = cache.get(id);
            if (!r) {
              r = parseReview(
                await service({ action: "analyze", endpoint, body }),
                task,
              );
              if (cache.size >= 5) cache.delete(cache.keys().next().value!);
              cache.set(id, r);
            }
            if (gen !== generation.current) return;
            setReview(r);
            setSelected(new Set());
            localStorage.setItem("boxvisual-ai-model", model);
            setMessage("识别完成。勾选建议后应用；几何校验仍需通过。");
          })
        }
      >
        {busy ? "正在处理…" : "AI 识别（发送到服务）"}
      </button>
      {busy && (
        <button
          onClick={() => {
            generation.current++;
            setMessage(
              "已停止接收本次识别结果；服务端请求可能仍在处理或计费。",
            );
          }}
        >
          不采用本次结果
        </button>
      )}
      {message && <p role="status">{message}</p>}
      {review && (
        <div>
          <p>{review.summary}</p>
          <button
            onClick={() =>
              setSelected(
                new Set(
                  review.suggestions
                    .filter(
                      (s) =>
                        s.confidence >= 0.85 &&
                        s.role !== "ignore" &&
                        s.role !== "unknown",
                    )
                    .map((s) => s.segmentId),
                ),
              )
            }
          >
            勾选高置信度建议
          </button>
          <button
            onClick={() =>
              setSelected(
                new Set(
                  review.suggestions
                    .filter((s) => s.role !== "ignore" && s.role !== "unknown")
                    .map((s) => s.segmentId),
                ),
              )
            }
          >
            勾选全部结构建议
          </button>
          <p>
            短切口也可能是必要结构。仅勾选高置信度可能漏掉它们；全部结构建议包含低置信度项，请检查黄色提示后再应用。
          </p>
          <button
            disabled={busy || !selected.size || !result}
            onClick={() => {
              if (result) {
                onApply(applySuggestions(review, selected, result, roles));
                const protectedCount = review.suggestions.filter(
                  (s) =>
                    selected.has(s.segmentId) &&
                    s.role === "ignore" &&
                    result.lines.some(
                      (l) => l.segmentId === s.segmentId && l.onBoundary,
                    ),
                ).length;
                setMessage(
                  "已应用所选线型建议；原坐标未修改。" +
                    (protectedCount
                      ? "有 " +
                        protectedCount +
                        " 项忽略外轮廓的建议未应用，请手动核对。"
                      : "可撤回。"),
                );
              }
            }}
          >
            应用已勾选建议（{selected.size}）
          </button>
          <div className="ai-suggestions">
            {review.suggestions.map((s) => (
              <label
                key={s.segmentId}
                style={
                  s.confidence < 0.85 ? { background: "#fff4d8" } : undefined
                }
              >
                <input
                  type="checkbox"
                  checked={selected.has(s.segmentId)}
                  disabled={s.role === "unknown"}
                  onChange={(e) =>
                    setSelected((old) => {
                      const n = new Set(old);
                      e.target.checked
                        ? n.add(s.segmentId)
                        : n.delete(s.segmentId);
                      return n;
                    })
                  }
                />
                <button onClick={() => onLocate(s.segmentId)}>
                  {s.segmentId}
                </button>
                {
                  {
                    cut: "切线",
                    slit: "内部切口",
                    fold: "折痕",
                    ignore: "忽略",
                    unknown: "待确认",
                  }[s.role]
                }{" "}
                · {Math.round(s.confidence * 100)}% · {s.reason}
              </label>
            ))}
          </div>
        </div>
      )}
    </details>
  );
}
