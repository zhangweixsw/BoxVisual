import { invoke } from "@tauri-apps/api/core";
import { useRef, useState } from "react";

interface UpdateInfo {
  version: string;
  size: number;
  sha256: string;
}

export default function OnlineUpdate({ hasUnsavedWork }: { hasUnsavedWork: () => boolean }) {
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const running = useRef(false);

  async function run(install: boolean) {
    if (running.current) return;
    if (install && ready && hasUnsavedWork()) {
      setStatus("请先保存当前工程，再返回指南安装更新。");
      return;
    }
    running.current = true;
    setBusy(true);
    setStatus(install ? "正在下载并验证安装包…" : "正在检查更新…");
    try {
      if (install && update) {
        if (ready) {
          await invoke("install_update", { version: update.version });
          setStatus("安装程序已启动。");
        } else {
          await invoke("prepare_update", { version: update.version, sha256: update.sha256 });
          setReady(true);
          setStatus("下载和校验完成。");
        }
      } else {
        setReady(false);
        const available = await invoke<UpdateInfo | null>("check_update");
        setUpdate(available);
        setStatus(available ? "" : "当前已是最新版本。");
      }
    } catch {
      setReady(false);
      setStatus("更新未完成。请重试，或从 MooTop 下载最新安装包。");
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return (
    <section aria-label="在线升级">
      <p>
        <button type="button" disabled={busy} onClick={() => void run(false)}>检查更新</button>
        {" · "}
        <a href="https://mootop.top/software/boxvisual/" target="_blank" rel="noreferrer">mootop.top</a>
      </p>
      {update && (
        <p>
          发现新版本 v{update.version} · Windows x64 · {(update.size / 1024 / 1024).toFixed(1)} MB。
          安装会关闭 BoxVisual，请先保存工程。{" "}
          <button type="button" disabled={busy} onClick={() => void run(true)}>{ready ? "安装更新" : "下载更新"}</button>
        </p>
      )}
      {status && <p role="status">{status}</p>}
    </section>
  );
}
