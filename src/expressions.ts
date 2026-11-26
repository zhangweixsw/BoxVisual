import type { ExpressionNode as AST, Parameter } from "./cadTypes";
export function parseExpression(
  text: string,
  parameters: Parameter[],
  self?: string,
): AST {
  text = text
    .replaceAll("−", "-")
    .replaceAll("×", "*")
    .replaceAll("÷", "/")
    .replaceAll("（", "(")
    .replaceAll("）", ")");
  const assignment = text.includes("=") ? text.split("=") : null;
  if (assignment) {
    if (assignment.length !== 2 || assignment[0].trim() !== self)
      throw Error("等号左侧必须是当前参数名称");
    text = assignment[1];
  }
  if (text.length > 1000) throw Error("公式过长");
  const tokens: string[] = [];
  const re =
    /\s*(?:(\d+(?:\.\d*)?(?:[eE][+-]?\d+)?|\.\d+)|([\p{L}_][\p{L}\p{N}_]*)|([()+\-*/]))/uy;
  let pos = 0;
  while (pos < text.length) {
    if (!text.slice(pos).trim()) break;
    re.lastIndex = pos;
    const m = re.exec(text);
    if (!m) throw Error("公式含不支持的字符");
    tokens.push(m[1] || m[2] || m[3]);
    pos = re.lastIndex;
  }
  let i = 0;
  const expression = (minimum = 0): AST => {
    let left: AST,
      t = tokens[i++];
    if (t === "+" || t === "-")
      left = { kind: "unary", op: t, value: expression(30) };
    else if (t === "(") {
      left = expression();
      if (tokens[i++] !== ")") throw Error("括号未配对");
    } else if (t && /^\d|^\./.test(t)) {
      const value = Number(t);
      if (!Number.isFinite(value)) throw Error("数值无效");
      left = {
        kind: "number",
        value,
        unit: tokens[i] === "mm" ? (i++, "mm") : "scalar",
      };
    } else {
      const p = parameters.find((p) => p.name === t);
      if (!p) throw Error("未知参数：" + (t || "空公式"));
      left = { kind: "ref", id: p.id };
    }
    while (i < tokens.length) {
      const op = tokens[i],
        precedence =
          op === "+" || op === "-" ? 10 : op === "*" || op === "/" ? 20 : 0;
      if (precedence <= minimum) break;
      i++;
      left = {
        kind: "binary",
        op: op as "+" | "-" | "*" | "/",
        left,
        right: expression(precedence),
      };
    }
    return left;
  };
  const ast = expression();
  if (i !== tokens.length) throw Error("公式格式错误");
  return ast;
}
export function formatExpression(ast: AST, parameters: Parameter[]): string {
  if (ast.kind === "number")
    return `${ast.value}${ast.unit === "mm" ? " mm" : ""}`;
  if (ast.kind === "ref")
    return parameters.find((p) => p.id === ast.id)?.name || "缺失引用";
  if (ast.kind === "unary")
    return ast.op + formatExpression(ast.value, parameters);
  return (
    "(" +
    formatExpression(ast.left, parameters) +
    " " +
    ast.op +
    " " +
    formatExpression(ast.right, parameters) +
    ")"
  );
}
export function parameterValues(input: Parameter[]): Parameter[] {
  const params = structuredClone(input);
  const names = new Set<string>();
  for (const p of params) {
    if (
      !/^[\p{L}_][\p{L}\p{N}_]*$/u.test(p.name) ||
      p.name === "mm" ||
      names.has(p.name)
    )
      throw Error("参数名称无效或重复：" + p.name);
    names.add(p.name);
    if (!["mm", "scalar"].includes(p.unit)) throw Error("参数单位无效");
    p.ast ??= parseExpression(p.expression, params, p.name);
  }
  const visited = new Set<string>(),
    visiting: string[] = [];
  const evaluate = (p: Parameter): { value: number; unit: "mm" | "scalar" } => {
    if (visited.has(p.id)) return { value: p.value, unit: p.unit };
    if (visiting.includes(p.id))
      throw Error(
        "循环引用：" +
          [...visiting, p.id]
            .map((id) => params.find((p) => p.id === id)?.name)
            .join(" → "),
      );
    visiting.push(p.id);
    const run = (a: AST): { value: number; unit: "mm" | "scalar" } => {
      if (a.kind === "number") return { value: a.value, unit: a.unit };
      if (a.kind === "ref") {
        const ref = params.find((p) => p.id === a.id);
        if (!ref) throw Error("参数引用已失效");
        return evaluate(ref);
      }
      if (a.kind === "unary") {
        const v = run(a.value);
        return { ...v, value: a.op === "-" ? -v.value : v.value };
      }
      const l = run(a.left),
        r = run(a.right);
      if (a.op === "+" || a.op === "-") {
        if (l.unit !== r.unit) {
          if (a.left.kind === "number" && l.unit === "scalar") l.unit = r.unit;
          else if (a.right.kind === "number" && r.unit === "scalar")
            r.unit = l.unit;
          else throw Error("加减两侧单位必须一致");
        }
        return {
          value: a.op === "+" ? l.value + r.value : l.value - r.value,
          unit: l.unit,
        };
      }
      if (a.op === "*") {
        if (l.unit === "mm" && r.unit === "mm")
          throw Error("长度不能乘以长度；请使用无单位比例");
        return {
          value: l.value * r.value,
          unit: l.unit === "mm" || r.unit === "mm" ? "mm" : "scalar",
        };
      }
      if (Math.abs(r.value) < 1e-12) throw Error("公式不能除以零");
      if (l.unit === "scalar" && r.unit === "mm") throw Error("单位不匹配");
      return {
        value: l.value / r.value,
        unit: l.unit === r.unit ? "scalar" : l.unit,
      };
    };
    const value = run(p.ast!);
    if (value.unit !== p.unit) {
      const hasRef = (a: AST): boolean =>
        a.kind === "ref" ||
        (a.kind === "binary" && (hasRef(a.left) || hasRef(a.right))) ||
        (a.kind === "unary" && hasRef(a.value));
      if (value.unit === "scalar" && p.unit === "mm" && !hasRef(p.ast!))
        value.unit = "mm";
      else throw Error(`${p.name} 的单位不匹配`);
    }
    if (
      !Number.isFinite(value.value) ||
      Math.abs(value.value) > 1e7 ||
      (p.binding && value.value < 0.1)
    )
      throw Error(`${p.name} 的尺寸需为有效正值`);
    p.value = value.value;
    visited.add(p.id);
    visiting.pop();
    return { value: p.value, unit: p.unit };
  };
  params.forEach(evaluate);
  return params;
}

/** A value parameter can still drive geometry indirectly through other formulas. */
export function hasDrivingDependents(
  id: string,
  parameters: Parameter[],
): boolean {
  const byId = new Map(parameters.map((p) => [p.id, p]));
  const depends = (p: Parameter, seen: Set<string>): boolean => {
    if (seen.has(p.id)) return false;
    seen.add(p.id);
    const visit = (a: AST | undefined): boolean =>
      !!a &&
      (a.kind === "ref"
        ? a.id === id || (!!byId.get(a.id) && depends(byId.get(a.id)!, seen))
        : a.kind === "unary"
          ? visit(a.value)
          : a.kind === "binary" && (visit(a.left) || visit(a.right)));
    return visit(p.ast);
  };
  return parameters.some(
    (p) => p.id !== id && p.binding && depends(p, new Set()),
  );
}
