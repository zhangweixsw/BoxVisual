import ManualDielineEditor from "./ManualDielineEditor";
import { loadDraft, type ManualDraft } from "./manualDieline";
import { useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { illustratorOutput, type AiTask, validateAiTask } from "./illustrator";
import type { Project, Sheet } from "./model";
export default function IllustratorPanel({
  project,
  blocked,
  onImport,
  notify,
}: {
  project: Project;
  blocked: boolean;
  onImport: (s: Sheet[]) => boolean;
  notify: (s: string) => void;
}) {
  const [task, setTask] = useState<AiTask | null>(null);
  const [draft, setDraft] = useState<ManualDraft | undefined>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const current = useRef({ task, blocked, busy });
  current.current = { task, blocked, busy };
  const receive = (value: unknown) => {
    try {
      const v = value as AiTask & { format?: string; manualDraft?: unknown };
      const d =
        v.format === "boxvisual-dieline"
          ? loadDraft(v)
          : v.manualDraft
            ? loadDraft(v.manualDraft)
            : undefined;
      const t = d ? d.original : v;
      validateAiTask(t);
      setDraft(d);
      setTask(t);
      setError("");
      if (!d && t.segmentRoles)
        notify("旧标线来源未确认，将按本地几何规则重新识别，可手动修正。");
    } catch (e) {
      setError(String(e));
      notify(String(e));
    }
  };
  useEffect(() => {
    if (!isTauri()) return;
    void invoke("bridge_initialize").catch((e) => setError(String(e)));
    let stopped = false,
      running = false;
    const timer = setInterval(async () => {
      if (
        stopped ||
        running ||
        current.current.task ||
        current.current.blocked ||
        current.current.busy
      )
        return;
      running = true;
      try {
        const next = await invoke<AiTask | null>("bridge_next");
        if (next && !stopped) receive(next);
      } catch (e) {
        if (!stopped) setError(String(e));
      } finally {
        running = false;
      }
    }, 1500);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, []);
  const action = async (fn: () => Promise<unknown>, message: string) => {
    if (blocked) {
      notify("请先应用或取消孔位编辑");
      return;
    }
    setBusy(true);
    try {
      const v = await fn();
      notify(message + (typeof v === "string" && v ? "：" + v : ""));
    } catch (e) {
      notify(String(e));
    } finally {
      setBusy(false);
    }
  };
  const close = async (status: string) => {
    if (task && isTauri()) await invoke("bridge_ack", { id: task.id, status });
    setTask(null);
    setDraft(undefined);
    setError("");
  };
  return (
    <>
      <details className="ai-menu">
        <summary>Illustrator 联动</summary>
        <div>
          <button
            disabled={busy || blocked}
            onClick={() =>
              isTauri()
                ? void action(
                    () => invoke("bridge_pull"),
                    "已读取 Illustrator，正在接收刀模",
                  )
                : input.current?.click()
            }
          >
            从 Illustrator 读取
          </button>
          <button
            disabled={busy || blocked}
            onClick={() =>
              void action(
                () =>
                  isTauri()
                    ? invoke("bridge_send", {
                        data: illustratorOutput(project),
                      })
                    : Promise.reject("请在 EXE 中发送到 Illustrator"),
                "已发送到 Illustrator 新图层",
              )
            }
          >
            发送到 Illustrator
          </button>
          <button
            disabled={busy}
            onClick={() =>
              void action(
                () =>
                  isTauri()
                    ? invoke("bridge_setup")
                    : Promise.reject("请在 EXE 中配置联动"),
                "联动已配置，脚本目录",
              )
            }
          >
            配置联动脚本
          </button>
          <button disabled={blocked} onClick={() => input.current?.click()}>
            导入联动数据文件
          </button>
          {error && !task && <p role="alert">{error}</p>}
        </div>
      </details>
      <input
        ref={input}
        type="file"
        accept=".json,.bvai,.bvdraft"
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (f) {
            if (f.size > 20e6) {
              notify("文件超过20MB");
              return;
            }
            try {
              receive(JSON.parse(await f.text()));
            } catch (err) {
              notify(String(err));
            }
          }
          e.target.value = "";
        }}
      />
      {task && (
        <ManualDielineEditor
          key={task.id}
          task={task}
          draft={draft}
          notify={notify}
          onClose={() =>
            void close("cancelled").catch((e) => notify(String(e)))
          }
          onImport={(result) => {
            if (!blocked && onImport(result.sheets))
              void close("imported").catch((e) => notify(String(e)));
          }}
        />
      )}
    </>
  );
}
