export function qrSolve(matrix: number[][], rhs: number[]): number[] {
  const a = matrix.map((r) => [...r]),
    b = [...rhs],
    m = a.length,
    n = a[0]?.length || 0;
  for (let k = 0; k < n; k++) {
    let norm = Math.hypot(...a.slice(k).map((r) => r[k]));
    if (norm < 1e-14) continue;
    const alpha = a[k][k] >= 0 ? -norm : norm,
      v = a.slice(k).map((r) => r[k]);
    v[0] -= alpha;
    const den = v.reduce((s, x) => s + x * x, 0);
    if (den < 1e-24) continue;
    for (let j = k; j < n; j++) {
      const t = (2 * v.reduce((s, x, i) => s + x * a[k + i][j], 0)) / den;
      v.forEach((x, i) => (a[k + i][j] -= t * x));
    }
    const t = (2 * v.reduce((s, x, i) => s + x * b[k + i], 0)) / den;
    v.forEach((x, i) => (b[k + i] -= t * x));
  }
  const x = Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    if (Math.abs(a[i][i]) < 1e-12) continue;
    x[i] =
      (b[i] - a[i].slice(i + 1).reduce((s, v, j) => s + v * x[i + j + 1], 0)) /
      a[i][i];
  }
  return x;
}
