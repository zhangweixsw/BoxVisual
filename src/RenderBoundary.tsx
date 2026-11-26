import { Component, type ReactNode, type ErrorInfo } from "react";
import type { Project } from "./model";
import { saveProject, saveBytes } from "./files";

let lastProject: Project | undefined;
/** Keep committed state separately from transient hole drafts for emergency recovery. */
export function rememberProject(project: Project) {
  lastProject = project;
}
export default class RenderBoundary extends Component<
  { children: ReactNode },
  { error: Error | null; notice: string }
> {
  state = { error: null as Error | null, notice: "" };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    try {
      localStorage.setItem(
        "boxvisual.error.v1",
        JSON.stringify({
          version: "0.9.0",
          time: new Date().toISOString(),
          message: error.message,
          stack: error.stack,
          componentStack: info.componentStack,
        }),
      );
    } catch {}
  }
  save = async () => {
    try {
      if (lastProject) {
        const copy = structuredClone(lastProject);
        copy.name += "_恢复副本";
        if (await saveProject(copy))
          this.setState({ notice: "恢复副本已保存。" });
      } else {
        const raw = localStorage.getItem("boxvisual.recovery.v1");
        if (!raw) throw Error("没有可导出的工程记录");
        await saveBytes(
          "BoxVisual_恢复副本.boxvisual",
          new TextEncoder().encode(raw),
          "application/json",
          "boxvisual",
        );
      }
    } catch (error) {
      this.setState({ notice: "保存未完成：" + String(error) });
    }
  };
  reload = () => {
    try {
      if (lastProject) {
        const old = localStorage.getItem("boxvisual.recovery.v1");
        if (old) localStorage.setItem("boxvisual.recovery.beforeCrash", old);
        localStorage.setItem(
          "boxvisual.recovery.v1",
          JSON.stringify(lastProject),
        );
      }
    } catch {}
    location.reload();
  };
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <main className="crash-screen">
        <section role="alert">
          <div className="crash-icon">◇</div>
          <h1>编辑界面发生异常</h1>
          <p>
            最近的工程状态仍保留。可以先保存恢复副本，再重新载入；不会清空已有工程或恢复记录。
          </p>
          <div className="crash-actions">
            <button className="primary-btn" onClick={this.reload}>
              重新载入
            </button>
            <button className="outline-btn" onClick={this.save}>
              保存恢复副本
            </button>
          </div>
          {this.state.notice && <p>{this.state.notice}</p>}
          <details>
            <summary>错误详情</summary>
            <pre>{this.state.error.message}</pre>
          </details>
        </section>
      </main>
    );
  }
}
