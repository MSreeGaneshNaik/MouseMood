// Tiny runtime for our own tree formats. No dependencies.
//
// mm-gbdt-1: { format, classes, features, base, trees: [{ c, f, t, l, r, v }], temp, thresholds }
//   Node i: if x[f[i]] <= t[i] go to l[i] else r[i]. A child < 0 is leaf ~child, value v[~child].
// mm-gbdt-2 (what ships): per-feature threshold tables `tabs`, leaves as int x1000, and all trees in one
//   flat int array: [nInternal, nLeaves, (feature, thresholdIndex, left, right) x nInternal, leaf x nLeaves] per tree.
import type { Model, Tree } from './types.ts';

interface RawTree { c: number; f: ArrayLike<number>; t: ArrayLike<number>; l: ArrayLike<number>; r: ArrayLike<number>; v: ArrayLike<number> }

export function loadModel(json: string | Record<string, any>): Model {
  const src = typeof json === 'string' ? JSON.parse(json) : json;
  let trees: RawTree[] = src.trees;
  if (src.format === 'mm-gbdt-2') {
    const a: number[] = src.trees; trees = [];
    for (let i = 0, k = 0; i < a.length; k++) {
      const ni = a[i++], nl = a[i++], f = [], t = [], l = [], r = [], v = [];
      for (let j = 0; j < ni; j++) { f.push(a[i]); t.push(src.tabs[a[i]][a[i + 1]]); l.push(a[i + 2]); r.push(a[i + 3]); i += 4; }
      for (let j = 0; j < nl; j++) v.push(a[i++] / 1000);
      trees.push({ c: k % src.k, f, t, l, r, v });
    }
  } else if (src.format !== 'mm-gbdt-1') throw new Error('unknown model format ' + src.format);
  // a fresh object: the caller's JSON is never changed, so loading twice is safe
  return {
    format: 'mm-gbdt-1', classes: src.classes, features: src.features, temp: src.temp, thresholds: src.thresholds,
    base: src.base || new Array(src.k ?? src.classes.length).fill(0),
    trees: trees.map((tr): Tree => ({ c: tr.c, f: Int32Array.from(tr.f), t: Float64Array.from(tr.t), l: Int32Array.from(tr.l), r: Int32Array.from(tr.r), v: Float64Array.from(tr.v) })),
  };
}

export function rawScores(m: Model, x: ArrayLike<number>): Float64Array {
  const s = Float64Array.from(m.base);
  for (const tr of m.trees) {
    if (tr.f.length === 0) { s[tr.c] += tr.v[0]; continue; }
    let n = 0;
    for (;;) {
      const nx = x[tr.f[n]] <= tr.t[n] ? tr.l[n] : tr.r[n];
      if (nx < 0) { s[tr.c] += tr.v[~nx]; break; }
      n = nx;
    }
  }
  return s;
}

export function predict(m: Model, x: ArrayLike<number>): Float64Array {
  const s = rawScores(m, x), T = m.temp || 1;
  let mx = -Infinity; for (const v of s) mx = Math.max(mx, v / T);
  let sum = 0; const p = new Float64Array(s.length);
  for (let i = 0; i < s.length; i++) { p[i] = Math.exp(s[i] / T - mx); sum += p[i]; }
  for (let i = 0; i < s.length; i++) p[i] /= sum;
  return p;
}
