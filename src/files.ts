import { initProject, hydrateProject } from "./cad";
import { isTauri, invoke } from "@tauri-apps/api/core";
import { save, open } from "@tauri-apps/plugin-dialog";
import { writeFile, readTextFile } from "@tauri-apps/plugin-fs";
import { validateProject, type Project } from "./model";
export const safeName = (s: string) =>
  s.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").slice(0, 80) || "BoxVisual";
export async function saveBytes(
  name: string,
  data: Uint8Array,
  mime: string,
  ext: string,
): Promise<boolean> {
  if (isTauri()) {
    const path = await save({
      defaultPath: safeName(name),
      filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
    });
    if (!path) return false;
    await writeFile(path, data);
    return true;
  }
  const blob = new Blob([new Uint8Array(data)], { type: mime }),
    url = URL.createObjectURL(blob),
    a = document.createElement("a");
  a.href = url;
  a.download = safeName(name);
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
  return true;
}
export function projectBytes(p: Project) {
  return new TextEncoder().encode(
    JSON.stringify(
      {
        ...initProject(structuredClone(p)),
        sheets: initProject(structuredClone(p)).sheets.map(
          ({ topology, ...s }) => s,
        ),
        updated: new Date().toISOString(),
      },
      null,
      2,
    ),
  );
}
export async function saveProject(p: Project) {
  if (isTauri()) {
    const chosen = await save({
      defaultPath: `${safeName(p.name)}.boxvisual`,
      filters: [{ name: "BoxVisual 工程", extensions: ["boxvisual"] }],
    });
    if (!chosen) return false;
    const path = chosen.endsWith(".boxvisual") ? chosen : `${chosen}.boxvisual`;
    await invoke("save_project_atomic", {
      path,
      contents: new TextDecoder().decode(projectBytes(p)),
    });
    return true;
  }
  return saveBytes(
    `${p.name}.boxvisual`,
    projectBytes(p),
    "application/json",
    "boxvisual",
  );
}
export async function openProject(): Promise<Project | null> {
  if (isTauri()) {
    const path = await open({
      multiple: false,
      filters: [{ name: "BoxVisual 工程", extensions: ["boxvisual"] }],
    });
    if (!path) return null;
    return hydrateProject(
      validateProject(JSON.parse(await readTextFile(path))),
    );
  }
  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".boxvisual";
    input.oncancel = () => resolve(null);
    input.onchange = async () => {
      try {
        const f = input.files?.[0];
        if (!f) return resolve(null);
        if (f.size > 20_000_000) throw Error("工程文件不能超过 20 MB");
        resolve(hydrateProject(validateProject(JSON.parse(await f.text()))));
      } catch (e) {
        reject(e);
      }
    };
    input.click();
  });
}
