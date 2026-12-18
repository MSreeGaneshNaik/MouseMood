// Score saved live-site agent sessions with a model, exactly as the page would run it.
//   node bench/score.mjs model/mood.min.json [--json out.json]
const RUNS = process.env.RUNS || 'bench/runs';
import fs from 'node:fs';
import { loadModel } from '../src/runtime.ts';
import { MoodCore } from '../src/mood.ts';
import { labelAt, CLASSES } from '../sim/simulate.js';

const UI = { none: null, blocked: 'frustrated', lost: 'lost', confused: 'confused', waiting: 'waiting', frustrated: 'frustrated' };
const modelPath = process.argv[2] || 'model/mood.min.json';
const model = loadModel(fs.readFileSync(modelPath, 'utf8'));
const files = fs.readdirSync(RUNS).filter(f => f.endsWith('.json')).sort();

const blank = () => ({ calmT: 0, calmAlert: 0, alertT: 0, alertOk: 0, eps: 0, hits: 0, lat: [], sessions: 0 });
const moodP = {};
const all = blank(), bySite = {}, byAgent = {}, byClass = {}, mistakes = {};
let skipped = 0;
for (const f of files) {
  const r = JSON.parse(fs.readFileSync(RUNS + '/' + f, 'utf8'));
  if (r.error || r.events.length < 200 || !r.segs.length) { skipped++; continue; }
  if (process.env.SITES && !process.env.SITES.split(',').map(Number).includes(r.si)) continue;
  const site = new URL(r.site).host, buckets = [all, bySite[site] ??= blank(), byAgent[r.agent] ??= blank()];
  buckets.forEach(b => b.sessions++);
  const core = new MoodCore(model);
  const ev = r.events, segs = r.segs;
  const seen = new Set();
  let j = 0;
  for (let t = ev[0].t + 1000; t <= ev[ev.length - 1].t; t += 66) {
    while (j < ev.length && ev[j].t <= t) core.push(ev[j++]);
    const o = core.tick(t), y = labelAt(segs, t);
    if (y < 0) continue;
    const want = UI[CLASSES[y]];
    for (const b of buckets) {
      if (y === 0) { b.calmT++; if (o.alert) b.calmAlert++; }
      if (o.alert) { b.alertT++; if (o.mood === want) b.alertOk++; }
    }
    if (o.alert) { const q = moodP[o.mood] ??= [0, 0]; q[1]++; if (o.mood === want) q[0]++; }
    if (o.alert && o.mood !== want) { const k = `${want ?? "calm"} read as ${o.mood} [${o.source === "rule" ? "rule: " + o.reason.replace(/[0-9]+/g, "N") : "trees"}] ${r.agent}`; mistakes[k] = (mistakes[k] || 0) + 1; }
    if (y > 0 && o.alert && o.mood === want) {
      const s = segs.find(g => t >= g.t0 && t < g.t1);
      if (s && !seen.has(s) && t - s.t0 <= 10000) { seen.add(s); for (const b of buckets) b.lat.push((t - s.t0) / 1000); }
    }
  }
  for (const s of segs) {
    const bc = byClass[s.cls] ??= blank(); bc.eps++; if (seen.has(s)) bc.hits++;
    for (const b of buckets) { b.eps++; if (seen.has(s)) b.hits++; }
  }
}
const fmt = b => ({
  sessions: b.sessions, episodes: b.eps,
  alert_precision: b.alertT ? +(b.alertOk / b.alertT).toFixed(4) : null,
  calm_time_flagged: b.calmT ? +(b.calmAlert / b.calmT).toFixed(4) : null,
  episodes_caught_10s: b.eps ? +(b.hits / b.eps).toFixed(4) : null,
  median_latency_s: b.lat.length ? +b.lat.sort((a, c) => a - c)[Math.floor(b.lat.length / 2)].toFixed(2) : null,
});
const out = {
  model: modelPath, overall: fmt(all), skipped_sessions: skipped,
  by_agent: Object.fromEntries(Object.entries(byAgent).map(([k, v]) => [k, fmt(v)])),
  by_site: Object.fromEntries(Object.entries(bySite).map(([k, v]) => [k, fmt(v)])),
  recall_by_episode: Object.fromEntries(Object.entries(byClass).map(([k, v]) => [k, +(v.hits / v.eps).toFixed(3) + ` (${v.hits}/${v.eps})`])),
  precision_by_mood: Object.fromEntries(Object.entries(moodP).map(([k, v]) => [k, +(v[0] / v[1]).toFixed(3)])),
  top_mistakes_ticks: Object.entries(mistakes).sort((a, b) => b[1] - a[1]).slice(0, 6),
};
const ji = process.argv.indexOf('--json');
if (ji > 0) fs.writeFileSync(process.argv[ji + 1], JSON.stringify(out, null, 1));
console.log(JSON.stringify({ overall: out.overall, skipped: skipped, by_agent: out.by_agent, recall_by_episode: out.recall_by_episode, top_mistakes: out.top_mistakes_ticks }, null, 1));
