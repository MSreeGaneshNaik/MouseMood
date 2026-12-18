// Tiny runtime for our own "mm-gbdt-1" tree format. No dependencies.
//
// Model JSON:
// { format: 'mm-gbdt-1', classes: [...], features: [...], base: [per-class init score],
//   trees: [{ c: classIndex, f: [...], t: [...], l: [...], r: [...], v: [...] }],
//   temp: number, thresholds: { className: prob } }
// Node i: if x[f[i]] <= t[i] go to l[i] else r[i]. A child < 0 is leaf ~child, value v[~child].

export function loadModel(json) {
  const m = typeof json === 'string' ? JSON.parse(json) : json;
  if (m.format === 'mm-gbdt-2') {
    // compact form: [nInternal, nLeaves, (feature, thresholdIndex, left, right) x nInternal, leaf*1000 x nLeaves] per tree
    const a = m.trees, trees = [];
    for (let i = 0, k = 0; i < a.length; k++) {
      const ni = a[i++], nl = a[i++], f = [], t = [], l = [], r = [], v = [];
      for (let j = 0; j < ni; j++) { f.push(a[i]); t.push(m.tabs[a[i]][a[i + 1]]); l.push(a[i + 2]); r.push(a[i + 3]); i += 4; }
      for (let j = 0; j < nl; j++) v.push(a[i++] / 1000);
      trees.push({ c: k % m.k, f, t, l, r, v });
    }
    m.trees = trees; m.base = m.base || new Array(m.k).fill(0); m.format = 'mm-gbdt-1';
  }
  if (m.format !== 'mm-gbdt-1') throw new Error('unknown model format ' + m.format);
  m.trees = m.trees.map(tr => ({ c: tr.c, f: Int32Array.from(tr.f), t: Float64Array.from(tr.t), l: Int32Array.from(tr.l), r: Int32Array.from(tr.r), v: Float64Array.from(tr.v) }));
  return m;
}

export function rawScores(m, x) {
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

export function predict(m, x) {
  const s = rawScores(m, x), T = m.temp || 1;
  let mx = -Infinity; for (const v of s) mx = Math.max(mx, v / T);
  let sum = 0; const p = new Float64Array(s.length);
  for (let i = 0; i < s.length; i++) { p[i] = Math.exp(s[i] / T - mx); sum += p[i]; }
  for (let i = 0; i < s.length; i++) p[i] /= sum;
  return p;
}
