// End-to-end score of the whole thing as the page would run it: sensor events ->
// features -> fast rules + trees -> smoother -> alert. On simulated people never
// used in training.   node sim/eval.js model/mood.json [sessions] [--no-app]
import fs from 'node:fs';
import { generateSession, labelAt, CLASSES } from './simulate.js';
import { loadModel } from '../src/runtime.js';
import { MoodCore } from '../src/mood.js';

const UI = { none: null, blocked: 'frustrated', lost: 'lost', confused: 'confused', waiting: 'waiting', frustrated: 'frustrated' };
const model = loadModel(fs.readFileSync(process.argv[2] || 'model/mood.json', 'utf8'));
const N = +process.argv[3] || 100, noApp = process.argv.includes('--no-app');

let calmT = 0, calmAlert = 0, alertT = 0, alertOk = 0, eps = 0, hits = 0; const lat = [];
const per = {};
for (let k = 0; k < N; k++) {
  const s = generateSession(200001 + k);
  let ev = s.ev;
  if (noApp) ev = ev.filter(e => e.type !== 'app' || e.s === 'nav');
  const core = new MoodCore(model);
  const seen = new Map();
  let j = 0; const end = ev[ev.length - 1].t;
  for (let t = 1000; t <= end; t += 66) {
    while (j < ev.length && ev[j].t <= t) core.push(ev[j++]);
    const o = core.tick(t), y = labelAt(s.segs, t);
    if (y < 0) continue;
    const want = UI[CLASSES[y]];
    if (y === 0) { calmT++; if (o.alert) calmAlert++; }
    if (o.alert) { alertT++; if (o.mood === want) alertOk++; else { const key = `${want}->${o.mood}`; per[key] = (per[key] || 0) + 1; } }
    if (y > 0 && o.alert && o.mood === want) {
      const seg = s.segs.find(g => t >= g.t0 && t < g.t1);
      if (seg && !seen.has(seg) && t - seg.t0 <= 10000) { seen.set(seg, 1); lat.push((t - seg.t0) / 1000); }
    }
  }
  eps += s.segs.length; hits += seen.size;
}
lat.sort((a, b) => a - b);
console.log(JSON.stringify({
  mode: noApp ? 'no app signals' : 'with app signals where the app sends them',
  sessions: N, episodes: eps,
  alert_precision: +(alertOk / alertT).toFixed(4),
  calm_time_flagged: +(calmAlert / calmT).toFixed(4),
  episodes_caught_10s: +(hits / eps).toFixed(4),
  median_latency_s: lat[Math.floor(lat.length / 2)],
  top_mistakes: Object.entries(per).sort((a, b) => b[1] - a[1]).slice(0, 5),
}, null, 1));
