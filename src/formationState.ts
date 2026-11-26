/** Validate saved UI inputs before any Worker request or component renders them. */
export function validateFormationSession(raw: unknown) {
  if (raw === undefined) return;
  const x = raw as any,
    finite = (n: any) => typeof n === "number" && Number.isFinite(n),
    text = (s: any) => typeof s === "string" && s.length < 2000000,
    face = (s: any) => typeof s === "string" && /^p[1-9]\d*$/.test(s),
    edge = (s: any) => typeof s === "string" && /^e[1-9]\d*$/.test(s),
    bad = () => {
      throw Error("保存的成型目标或报告数据无效");
    };
  if (
    !x ||
    !text(x.geometryKey) ||
    !x.target ||
    !x.settings ||
    !x.report ||
    !x.candidate
  )
    bad();
  const t = x.target,
    s = x.settings,
    r = x.report,
    c = x.candidate;
  if (
    !["box", "tray", "other"].includes(t.kind) ||
    !face(t.base) ||
    !Array.isArray(t.dimensions) ||
    t.dimensions.length !== 3 ||
    t.dimensions.some(
      (n: any) => n !== null && (!finite(n) || n <= 0 || n > 1e6),
    ) ||
    !Array.isArray(t.edgePairs) ||
    t.edgePairs.length > 128 ||
    t.edgePairs.some(
      (p: any) => !p || !edge(p.a) || !edge(p.b) || p.a === p.b,
    ) ||
    !Array.isArray(t.contacts) ||
    t.contacts.length > 128 ||
    t.contacts.some(
      (p: any) => !p || !face(p.a) || !face(p.b) || p.a === p.b,
    ) ||
    !t.angles ||
    typeof t.angles !== "object" ||
    Array.isArray(t.angles) ||
    Object.keys(t.angles).length > 64 ||
    Object.entries(t.angles).some(
      ([k, n]) =>
        !/^h[1-9]\d*$/.test(k) || !finite(n) || Math.abs(n as number) > 180,
    ) ||
    (t.complete !== undefined && typeof t.complete !== "boolean")
  )
    bad();
  if (
    !finite(s.positionTolerance) ||
    s.positionTolerance < 0.001 ||
    s.positionTolerance > 10 ||
    !finite(s.angleTolerance) ||
    s.angleTolerance < 0.001 ||
    s.angleTolerance > 10 ||
    !Number.isInteger(s.maxDepth) ||
    s.maxDepth < 1 ||
    s.maxDepth > 14 ||
    !Number.isInteger(s.maxEvaluations) ||
    s.maxEvaluations < 1 ||
    s.maxEvaluations > 5000 ||
    (s.allowCoplanarContact !== undefined &&
      typeof s.allowCoplanarContact !== "boolean")
  )
    bad();
  if (
    !text(r.basis) ||
    !text(r.candidateBasis) ||
    !["satisfied", "pending", "failed"].includes(r.status) ||
    !finite(r.maxPosition) ||
    r.maxPosition < 0 ||
    !finite(r.maxAngle) ||
    r.maxAngle < 0 ||
    !text(r.worstConnection) ||
    !Array.isArray(r.dimensions) ||
    r.dimensions.length !== 3 ||
    r.dimensions.some((n: any) => !finite(n)) ||
    !Array.isArray(r.messages) ||
    r.messages.length > 500 ||
    r.messages.some((m: any) => !text(m)) ||
    !Array.isArray(r.collisions) ||
    r.collisions.length > 20000 ||
    r.collisions.some(
      (c: any) =>
        !c ||
        !face(c.a) ||
        !face(c.b) ||
        !finite(c.progress) ||
        c.progress < 0 ||
        c.progress > 1,
    ) ||
    !r.process ||
    !["passed", "unknown", "failed", "not_checked"].includes(
      r.process.status,
    ) ||
    ["evaluations", "certified", "unresolved"].some(
      (k) => !Number.isInteger(r.process[k]) || r.process[k] < 0,
    ) ||
    !finite(r.iterations) ||
    r.iterations < 0
  )
    bad();
  if (
    !face(c.base) ||
    !text(c.name) ||
    !Array.isArray(c.hinges) ||
    c.hinges.length > 64 ||
    c.hinges.some(
      (h: any) =>
        !h ||
        typeof h.id !== "string" ||
        !/^h[1-9]\d*$/.test(h.id) ||
        !finite(h.angle) ||
        Math.abs(h.angle) > 180 ||
        !text(h.reason),
    ) ||
    !Array.isArray(c.sequence) ||
    c.sequence.length > 64 ||
    c.sequence.some(
      (id: any) => typeof id !== "string" || !/^h[1-9]\d*$/.test(id),
    )
  )
    bad();
}
