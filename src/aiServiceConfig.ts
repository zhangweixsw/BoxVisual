export interface ServiceUrls {
  base: string;
  chat: string;
  models: string;
}
export function serviceUrls(value: string): ServiceUrls {
  const u = new URL(value.trim());
  if (
    (u.protocol !== "https:" &&
      !(
        u.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)
      )) ||
    u.username ||
    u.password ||
    u.search ||
    u.hash
  )
    throw Error("请输入 HTTPS 服务地址；地址不可包含密钥或查询参数。");
  let path = u.pathname
    .replace(/\/+$/, "")
    .replace(/\/(chat\/completions|models)$/, "");
  const base = u.origin + path;
  return { base, chat: base + "/chat/completions", models: base + "/models" };
}
export interface ServiceModel {
  id: string;
  name: string;
  vision: boolean | null;
}
export function serviceModels(raw: unknown): {
  baseUrl?: string;
  models: ServiceModel[];
} {
  const v = raw as { data?: unknown; baseUrl?: unknown };
  if (!v || !Array.isArray(v.data) || v.data.length > 2000)
    throw Error("服务没有返回有效模型列表，可切换手动输入。");
  const seen = new Set<string>(),
    models: ServiceModel[] = [];
  for (const entry of v.data) {
    const m = entry as {
      id?: unknown;
      name?: unknown;
      input_modalities?: unknown;
      architecture?: { input_modalities?: unknown };
      capabilities?: { vision?: unknown };
    };
    if (
      !m ||
      typeof m.id !== "string" ||
      !m.id ||
      m.id.length > 200 ||
      seen.has(m.id)
    )
      continue;
    seen.add(m.id);
    const modalities = m.input_modalities ?? m.architecture?.input_modalities;
    let vision: boolean | null = null;
    if (
      Array.isArray(modalities) &&
      modalities.length &&
      modalities.every((s) => typeof s === "string")
    )
      vision = modalities.includes("image");
    else if (typeof m.capabilities?.vision === "boolean")
      vision = m.capabilities.vision;
    models.push({
      id: m.id,
      name: typeof m.name === "string" ? m.name.slice(0, 200) : m.id,
      vision,
    });
  }
  if (!models.length) throw Error("当前密钥没有可用模型，或模型列表为空。");
  return {
    baseUrl:
      typeof v.baseUrl === "string" ? serviceUrls(v.baseUrl).base : undefined,
    models: models.sort(
      (a, b) =>
        Number(b.vision === true) - Number(a.vision === true) ||
        a.id.localeCompare(b.id),
    ),
  };
}
